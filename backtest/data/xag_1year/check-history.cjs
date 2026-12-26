const fs = require("fs");
const path = require("path");

const dir = "backtest/data/xag_1year";

for (const [file, interval] of [
  ["XAGUSD_H4.csv", 14400],
  ["XAGUSD_H1.csv", 3600]
]) {
  const p = path.join(dir, file);
  if (!fs.existsSync(p)) {
    console.log(`${file}: MISSING`);
    continue;
  }

  const lines = fs.readFileSync(p, "utf8").trim().split(/\r?\n/);
  const rows = lines.slice(1).map(line => {
    const [epoch, datetime] = line.split(",");
    return { epoch: Number(epoch), datetime };
  }).sort((a, b) => a.epoch - b.epoch);

  const duplicates = rows.length -
    new Set(rows.map(r => r.epoch)).size;

  const gaps = [];
  for (let i = 1; i < rows.length; i++) {
    const diff = rows[i].epoch - rows[i - 1].epoch;
    if (diff > interval * 1.5) {
      gaps.push({
        from: rows[i - 1].datetime,
        to: rows[i].datetime,
        hours: (diff / 3600).toFixed(2)
      });
    }
  }

  console.log(`\n${file}`);
  console.log("Candles:", rows.length);
  console.log("First:", rows[0]?.datetime);
  console.log("Last:", rows.at(-1)?.datetime);
  console.log("Duplicate timestamps:", duplicates);
  console.log("First 5 timestamps:", rows.slice(0, 5));
  console.log("Largest gaps:", gaps.slice(0, 10));
}
