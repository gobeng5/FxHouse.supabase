const fs = require("fs");
const path = require("path");

const SYMBOL = "frxXAGUSD";
const START = Math.floor(Date.UTC(2025, 11, 26) / 1000);
const END = Math.floor(Date.UTC(2026, 11, 26) / 1000);
const OUTPUT = path.resolve("backtest/data/xag_1year");
const WS_URL = "wss://api.derivws.com/trading/v1/options/ws/public";

const FRAMES = {
  H4: 14400,
  H1: 3600,
  M15: 900
};

const ws = new WebSocket(WS_URL);
let reqId = 0;
const pending = new Map();

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function request(payload, timeout = 40000) {
  return new Promise((resolve, reject) => {
    const id = ++reqId;
    payload.req_id = id;

    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error("Request timed out"));
    }, timeout);

    pending.set(id, {
      resolve: data => {
        clearTimeout(timer);
        resolve(data);
      },
      reject: error => {
        clearTimeout(timer);
        reject(error);
      }
    });

    ws.send(JSON.stringify(payload));
  });
}

ws.addEventListener("message", event => {
  const data = JSON.parse(event.data);
  const id = data.req_id;

  if (id && pending.has(id)) {
    const item = pending.get(id);
    pending.delete(id);

    if (data.error) {
      item.reject(new Error(data.error.message));
    } else {
      item.resolve(data);
    }
  }
});

async function download(frame, granularity) {
  let end = END;
  let previousOldest = Infinity;
  const candlesByEpoch = new Map();
  let page = 0;

  while (end > START) {
    const result = await request({
      ticks_history: SYMBOL,
      style: "candles",
      granularity,
      count: 5000,
      start: START,
      end: String(end)
    });

    const candles = result.candles || [];

    if (!candles.length) break;

    const oldest = Math.min(...candles.map(c => Number(c.epoch)));

    if (!Number.isFinite(oldest) || oldest >= previousOldest) {
      break;
    }

    previousOldest = oldest;

    for (const c of candles) {
      const epoch = Number(c.epoch);

      if (epoch >= START && epoch <= END) {
        candlesByEpoch.set(epoch, {
          epoch,
          datetime_utc: new Date(epoch * 1000).toISOString(),
          open: c.open,
          high: c.high,
          low: c.low,
          close: c.close
        });
      }
    }

    page++;

    console.log(
      `${frame}: page ${page}, ${candlesByEpoch.size} candles, earliest ${new Date(oldest * 1000).toISOString()}`
    );

    if (oldest <= START) break;

    end = oldest - 1;

    // Older history requests have a stricter API rate limit.
    await sleep(end < END - 60 * 86400 ? 2200 : 400);
  }

  const rows = [...candlesByEpoch.values()]
    .sort((a, b) => a.epoch - b.epoch);

  if (!rows.length) {
    throw new Error(`${frame}: no candles returned`);
  }

  const output = [
    "epoch,datetime_utc,open,high,low,close",
    ...rows.map(c =>
      [c.epoch, c.datetime_utc, c.open, c.high, c.low, c.close].join(",")
    )
  ].join("\n") + "\n";

  fs.writeFileSync(
    path.join(OUTPUT, `XAGUSD_${frame}.csv`),
    output
  );

  console.log(
    `SAVED XAGUSD_${frame}.csv: ${rows.length} candles, ${rows[0].datetime_utc} to ${rows.at(-1).datetime_utc}`
  );

  return rows.length;
}

async function main() {
  await new Promise((resolve, reject) => {
    ws.addEventListener("open", resolve, { once: true });
    ws.addEventListener("error", reject, { once: true });
    setTimeout(() => reject(new Error("Connection timeout")), 20000);
  });

  console.log("Connected to Deriv.");

  const active = await request({ active_symbols: "full" });

  const symbolCode = s => s.underlying_symbol || s.symbol || "";
  const symbolName = s =>
    s.underlying_symbol_name || s.display_name || "";

  const matches = (active.active_symbols || []).filter(s =>
    /xag|silver/i.test(`${symbolCode(s)} ${symbolName(s)}`)
  );

  console.log("SILVER SYMBOL MATCHES:");
  console.log(JSON.stringify(matches, null, 2));

  const symbols = new Set(
    (active.active_symbols || []).map(symbolCode)
  );

  if (!symbols.has(SYMBOL)) {
    throw new Error(`${SYMBOL} is not listed in active_symbols`);
  }
  fs.mkdirSync(OUTPUT, { recursive: true });

  const report = [];

  for (const [frame, granularity] of Object.entries(FRAMES)) {
    try {
      const count = await download(frame, granularity);
      report.push(`${frame}: SUCCESS, ${count} candles`);
    } catch (error) {
      report.push(`${frame}: FAILED, ${error.message}`);
      console.error(error);
    }
  }

  fs.writeFileSync(
    path.join(OUTPUT, "download_report.txt"),
    report.join("\n") + "\n"
  );

  console.log("\nDOWNLOAD REPORT");
  console.log(report.join("\n"));

  ws.close();

  if (report.some(line => line.includes("FAILED"))) {
    process.exitCode = 2;
  }
}

main().catch(error => {
  console.error("DOWNLOAD FAILED:", error);
  ws.close();
  process.exitCode = 1;
});
