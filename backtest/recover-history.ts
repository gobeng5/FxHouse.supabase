const URL = "wss://api.derivws.com/trading/v1/options/ws/public";

const START = Math.floor(Date.parse("2026-10-07T00:00:00Z") / 1000);
const END = Math.floor(Date.parse("2026-12-12T00:00:00Z") / 1000);

const OUTPUT = "./backtest/recovery-data-extended.json";

const INSTRUMENTS: Record<string, string> = {
  "EUR/USD": "frxEURUSD",
  "GBP/USD": "frxGBPUSD",
  "USD/JPY": "frxUSDJPY",
  "AUD/USD": "frxAUDUSD",
  "GBP/JPY": "frxGBPJPY",
  "XAU/USD": "frxXAUUSD"
};

const TIMEFRAMES = [
  { key: "m15", granularity: 900 },
  { key: "h1", granularity: 3600 },
  { key: "h4", granularity: 14400 }
];

type Candle = {
  epoch: number;
  open: number;
  high: number;
  low: number;
  close: number;
};

let ws: WebSocket | null = null;
let requestId = 0;

const pending = new Map<number, (value: any) => void>();

async function connect(): Promise<void> {
  if (ws && ws.readyState === WebSocket.OPEN) return;

  const socket = new WebSocket(URL);
  ws = socket;

  socket.onmessage = (event) => {
    const message = JSON.parse(event.data as string);
    const id = Number(message.req_id ?? message.echo_req?.req_id);
    const resolver = pending.get(id);

    if (resolver) {
      pending.delete(id);
      resolver(message);
    }
  };

  socket.onclose = () => {
    if (ws === socket) ws = null;
  };

  socket.onerror = () => {
    try { socket.close(); } catch {}
  };

  await new Promise<void>((resolve, reject) => {
    const timeout = setTimeout(() => {
      try { socket.close(); } catch {}
      reject(new Error("Connection timeout"));
    }, 15000);

    socket.onopen = () => {
      clearTimeout(timeout);
      resolve();
    };
  });
}

async function call(payload: Record<string, unknown>): Promise<any> {
  for (let attempt = 1; attempt <= 5; attempt++) {
    try {
      if (!ws || ws.readyState !== WebSocket.OPEN) {
        await connect();
      }

      const id = ++requestId;

      const result = await new Promise<any>((resolve) => {
        const timeout = setTimeout(() => {
          pending.delete(id);
          resolve(null);
        }, 25000);

        pending.set(id, (message) => {
          clearTimeout(timeout);
          resolve(message);
        });

        ws!.send(JSON.stringify({
          ...payload,
          req_id: id
        }));
      });

      if (result) {
        if (result.error) {
          throw new Error(
            `${result.error.code}: ${result.error.message}`
          );
        }

        return result;
      }
    } catch (error) {
      console.log(`Request attempt ${attempt}: ${error}`);
    }

    try { ws?.close(); } catch {}
    ws = null;

    await Bun.sleep(3000 * attempt);
  }

  throw new Error("Request failed after five attempts");
}

async function downloadSeries(
  instrument: string,
  symbol: string,
  granularity: number
): Promise<Candle[]> {
  const collected: Candle[] = [];
  let end: number = END;
  let page = 0;

  console.log(`\n${instrument} | ${granularity}s`);

  while (page < 30) {
    page++;

    const response = await call({
      ticks_history: symbol,
      style: "candles",
      granularity,
      count: 1000,
      end,
      adjust_start_time: 1
    });

    const candles: Candle[] = (response.candles ?? []).map((c: any) => ({
      epoch: Number(c.epoch),
      open: Number(c.open),
      high: Number(c.high),
      low: Number(c.low),
      close: Number(c.close)
    }));

    if (!candles.length) {
      throw new Error(
        `${instrument} ${granularity}: empty response on page ${page}`
      );
    }

    const sorted = candles.sort((a, b) => a.epoch - b.epoch);
    const firstEpoch = sorted[0].epoch;

    collected.push(...sorted);

    console.log(
      `Page ${page}: ${sorted.length} candles, ` +
      `${new Date(firstEpoch * 1000).toISOString()} to ` +
      `${new Date(sorted[sorted.length - 1].epoch * 1000).toISOString()}`
    );

    if (firstEpoch <= START) break;

    if (firstEpoch >= end) {
      throw new Error(
        `${instrument}: pagination did not move backwards`
      );
    }

    end = firstEpoch - 1;

    await Bun.sleep(1200);
  }

  if (page >= 30) {
    throw new Error(`${instrument}: maximum page limit reached`);
  }

  const unique = new Map<number, Candle>();

  for (const candle of collected) {
    if (candle.epoch >= START && candle.epoch < END) {
      unique.set(candle.epoch, candle);
    }
  }

  const result = [...unique.values()].sort((a, b) => a.epoch - b.epoch);

  if (!result.length) {
    throw new Error(`${instrument}: no candles in requested period`);
  }

  console.log(`TOTAL: ${result.length} unique candles`);

  return result;
}

const data: Record<string, any> = {};

console.log("========================================");
console.log(" FxHouse Historical Recovery");
console.log("========================================");
console.log("Start:", new Date(START * 1000).toISOString());
console.log("End:  ", new Date(END * 1000).toISOString());
console.log("Output:", OUTPUT);

try {
  for (const [instrument, symbol] of Object.entries(INSTRUMENTS)) {
    console.log(`\n========== ${instrument} ==========`);
    data[instrument] = {};

    for (const timeframe of TIMEFRAMES) {
      data[instrument][timeframe.key] = await downloadSeries(
        instrument,
        symbol,
        timeframe.granularity
      );

      await Bun.sleep(1500);
    }
  }

  for (const [instrument, series] of Object.entries(data)) {
    for (const timeframe of TIMEFRAMES) {
      if (!series[timeframe.key]?.length) {
        throw new Error(`Validation failed: ${instrument} ${timeframe.key}`);
      }
    }
  }

  await Bun.write(OUTPUT, JSON.stringify(data, null, 2));

  console.log("\n========================================");
  console.log(" RECOVERY DOWNLOAD COMPLETE");
  console.log("========================================");

  for (const [instrument, series] of Object.entries(data)) {
    console.log(
      `${instrument.padEnd(10)} ` +
      `M15=${series.m15.length} ` +
      `H1=${series.h1.length} ` +
      `H4=${series.h4.length}`
    );
  }

  console.log("\nSaved:", OUTPUT);

} catch (error) {
  console.error("\nRECOVERY FAILED:", error);
  process.exitCode = 1;
} finally {
  try { ws?.close(); } catch {}
}
