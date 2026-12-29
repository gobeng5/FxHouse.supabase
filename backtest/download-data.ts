/**
 * FxHouse — Deriv Historical Candle Downloader
 *
 * Downloads approximately 12 months of:
 *   M15, H1, H4, D1
 *
 * for all instruments used by the signal engine.
 *
 * Output:
 *   .\backtest\data.json
 *
 * Run with:
 *   bun run .\backtest\download-data.ts
 *
 * Other instruments / file (the live instruments are the default):
 *   bun run .\backtest\download-data.ts .\backtest\data-candidates.json "US100,BTC/USD,XAG/USD,EUR/JPY,EUR/GBP,NZD/JPY"
 */

import { rename, unlink } from 'node:fs/promises';

const MAP: Record<string, string> = {
  'EUR/USD': 'frxEURUSD',
  'GBP/USD': 'frxGBPUSD',
  'USD/JPY': 'frxUSDJPY',
  'AUD/USD': 'frxAUDUSD',
  'GBP/JPY': 'frxGBPJPY',
  'XAU/USD': 'frxXAUUSD',
  'V10': 'R_10',
  'V25': 'R_25',
  'V50': 'R_50',
  'V75': 'R_75',
  'V100': 'R_100',
  'BOOM1000': 'BOOM1000',
};

/** Candidate instruments for research; downloaded only when named on the command line. */
const CANDIDATES: Record<string, string> = {
  'US100': 'OTC_NDX',
  'BTC/USD': 'cryBTCUSD',
  'XAG/USD': 'frxXAGUSD',
  'EUR/JPY': 'frxEURJPY',
  'EUR/GBP': 'frxEURGBP',
  'NZD/JPY': 'frxNZDJPY',
};

const ARG_OUTPUT = process.argv[2];
const ARG_INSTRUMENTS = process.argv[3]?.split(',').map(s => s.trim()).filter(Boolean);
const SELECTED: Record<string, string> = ARG_INSTRUMENTS
  ? Object.fromEntries(ARG_INSTRUMENTS.map(i => {
      const symbol = MAP[i] ?? CANDIDATES[i];
      if (!symbol) throw new Error(`Unknown instrument ${i}`);
      return [i, symbol];
    }))
  : MAP;

type Candle = {
  epoch: number;
  open: number;
  high: number;
  low: number;
  close: number;
};

type Timeframe = {
  granularity: number;
  key: 'm15' | 'h1' | 'h4' | 'd1';
};

const TIMEFRAMES: Timeframe[] = [
  { key: 'm15', granularity: 900 },
  { key: 'h1', granularity: 3600 },
  { key: 'h4', granularity: 14400 },
  { key: 'd1', granularity: 86400 },
];

// Current Deriv public market-data WebSocket.
// Historical market data does not require authentication.
const URL =
  'wss://api.derivws.com/trading/v1/options/ws/public';

const OUTPUT = ARG_OUTPUT ?? './backtest/data.json';
const CHECKPOINT = `${OUTPUT}.partial`;

// 12 months ≈ 365 days.
// We deliberately use a fixed UTC window so the backtest is reproducible.
const START_LIMIT =
  Math.floor(Date.now() / 1000) - 365 * 86400;

let ws: WebSocket | null = null;
let requestId = 0;

const pending = new Map<number, (value: any) => void>();
const MAX_CONNECTION_ATTEMPTS = 6;
const REQUEST_TIMEOUT_MS = 25_000;
const CONNECT_TIMEOUT_MS = 15_000;
const RATE_LIMIT_BASE_DELAY_MS = 10_000;
const RATE_LIMIT_MAX_DELAY_MS = 60_000;
const PAGE_REQUEST_DELAY_MS = 2_500;

const RETRYABLE_CONNECTION_ERRORS = new Set([
  'ServerClosing',
  'Disconnect',
  'ConnectionError',
  'InternalServerError',
]);

// A shared cooldown applies to every subsequent history request.
let rateLimitUntil = 0;
let rateLimitStreak = 0;

async function waitForRateLimitCooldown(): Promise<void> {
  const remaining = rateLimitUntil - Date.now();
  if (remaining > 0) {
    console.log(`  Deriv rate-limit cooldown: ${(remaining / 1000).toFixed(1)}s`);
    await Bun.sleep(remaining);
  }
}

function applyRateLimitCooldown(): number {
  rateLimitStreak += 1;
  const base = Math.min(
    RATE_LIMIT_BASE_DELAY_MS * 2 ** (rateLimitStreak - 1),
    RATE_LIMIT_MAX_DELAY_MS
  );
  const delay = base + Math.floor(Math.random() * 1_500);
  rateLimitUntil = Math.max(rateLimitUntil, Date.now() + delay);
  return delay;
}

function closeConnection(): void {
  const socket = ws;
  ws = null;

  // Release every request waiting on the connection being closed.
  for (const [id, resolve] of pending) {
    pending.delete(id);
    resolve(null);
  }

  if (socket) {
    try {
      socket.close();
    } catch {
      // The connection is already closed.
    }
  }
}

async function connect(): Promise<void> {
  if (ws?.readyState === WebSocket.OPEN) return;

  // Do not leave a connecting or closing socket in place.
  closeConnection();

  const socket = new WebSocket(URL);
  ws = socket;

  socket.onmessage = (event) => {
    try {
      const message = JSON.parse(event.data as string);
      const id = Number(message.req_id ?? message.echo_req?.req_id);
      const resolver = pending.get(id);

      if (resolver) {
        pending.delete(id);
        resolver(message);
      }
    } catch (error) {
      console.error('Failed to parse WebSocket message:', error);
    }
  };

  socket.onclose = () => {
    if (ws === socket) ws = null;

    // Requests on a closed socket must be retried on a new connection.
    for (const [id, resolve] of pending) {
      pending.delete(id);
      resolve(null);
    }
  };

  socket.onerror = () => {
    // onclose performs pending-request cleanup and clears the active socket.
    try {
      socket.close();
    } catch {
      if (ws === socket) ws = null;
    }
  };

  await new Promise<void>((resolve, reject) => {
    let settled = false;
    const finish = (error?: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      if (error) reject(error);
      else resolve();
    };

    const timeout = setTimeout(() => {
      finish(new Error(`WebSocket connection timeout after ${CONNECT_TIMEOUT_MS}ms`));
      closeConnection();
    }, CONNECT_TIMEOUT_MS);

    socket.onopen = () => finish();
    socket.onerror = () => {
      finish(new Error('WebSocket connection error'));
      try {
        socket.close();
      } catch {
        if (ws === socket) ws = null;
      }
    };
    socket.onclose = () => {
      if (ws === socket) ws = null;
      finish(new Error('WebSocket closed before connection was established'));
      for (const [id, resolvePending] of pending) {
        pending.delete(id);
        resolvePending(null);
      }
    };
  });
}

async function call(payload: Record<string, unknown>): Promise<any> {
  let lastFailure = 'Unknown WebSocket failure';

  for (let attempt = 1; attempt <= MAX_CONNECTION_ATTEMPTS; attempt++) {
    await waitForRateLimitCooldown();

    try {
      if (!ws || ws.readyState !== WebSocket.OPEN) {
        await connect();
      }

      const reqId = ++requestId;
      const result = await new Promise<any>((resolve) => {
        const timeout = setTimeout(() => {
          pending.delete(reqId);
          resolve(null);
        }, REQUEST_TIMEOUT_MS);

        pending.set(reqId, (value) => {
          clearTimeout(timeout);
          resolve(value);
        });

        try {
          if (!ws || ws.readyState !== WebSocket.OPEN) {
            clearTimeout(timeout);
            pending.delete(reqId);
            resolve(null);
            return;
          }
          ws.send(JSON.stringify({ ...payload, req_id: reqId }));
        } catch (error) {
          clearTimeout(timeout);
          pending.delete(reqId);
          lastFailure = error instanceof Error ? error.message : String(error);
          resolve(null);
        }
      });

      if (result && !result.error) {
        // Clear the accumulated rate-limit backoff after a successful request.
        rateLimitStreak = 0;
        return result;
      }

      const errorCode = result?.error?.code;
      if (errorCode === 'RateLimit') {
        lastFailure = `RateLimit: ${result.error.message ?? 'Deriv rate limit reached'}`;
        const delay = applyRateLimitCooldown();
        console.warn(
          `Deriv rate limit reached. Keeping the current connection and cooling down for ${(delay / 1000).toFixed(1)}s.`
        );
        // Rate limiting is an application-level response, not a dead socket.
        // Do not reconnect. The next loop iteration waits for the shared cooldown.
        continue;
      }

      if (errorCode && !RETRYABLE_CONNECTION_ERRORS.has(errorCode)) {
        // Return ordinary API errors to the caller without retrying them.
        return result;
      }

      lastFailure = errorCode
        ? `${errorCode}: ${result.error.message ?? 'Deriv closed the request'}`
        : `No response within ${REQUEST_TIMEOUT_MS}ms`;
      console.warn(
        `Deriv request attempt ${attempt}/${MAX_CONNECTION_ATTEMPTS} failed: ${lastFailure}`
      );
    } catch (error) {
      lastFailure = error instanceof Error ? error.message : String(error);
      console.warn(
        `Deriv connection attempt ${attempt}/${MAX_CONNECTION_ATTEMPTS} failed: ${lastFailure}`
      );
    }

    // Only transport failures and server-closing errors invalidate the socket.
    closeConnection();

    if (attempt < MAX_CONNECTION_ATTEMPTS) {
      const baseDelay = Math.min(1500 * 2 ** (attempt - 1), 20_000);
      const jitter = Math.floor(Math.random() * 750);
      const delay = baseDelay + jitter;
      console.log(`  reconnecting in ${(delay / 1000).toFixed(1)}s...`);
      await Bun.sleep(delay);
    }
  }

  throw new Error(
    `Deriv request failed after ${MAX_CONNECTION_ATTEMPTS} connection attempts: ${lastFailure}`
  );
}

function cleanCandles(candles: Candle[]): Candle[] {
  const byEpoch = new Map<number, Candle>();

  for (const candle of candles) {
    if (
      Number.isFinite(candle.epoch) &&
      Number.isFinite(candle.open) &&
      Number.isFinite(candle.high) &&
      Number.isFinite(candle.low) &&
      Number.isFinite(candle.close) &&
      candle.epoch > 0
    ) {
      byEpoch.set(candle.epoch, candle);
    }
  }

  return [...byEpoch.values()].sort((a, b) => a.epoch - b.epoch);
}

function isSeriesComplete(candles: Candle[]): boolean {
  const COVERAGE_TOLERANCE_SECONDS = 60;

  return (
    candles.length > 0 &&
    candles[0].epoch <= START_LIMIT + COVERAGE_TOLERANCE_SECONDS
  );
}

async function saveCheckpoint(): Promise<void> {
  const temporaryPath = `${CHECKPOINT}.tmp`;
  await Bun.write(temporaryPath, JSON.stringify(data, null, 2));
  await rename(temporaryPath, CHECKPOINT);
}

async function downloadSeries(
  instrument: string,
  symbol: string,
  granularity: number,
  timeframeKey: Timeframe['key'],
  existingCandles: Candle[]
): Promise<Candle[]> {
  let output = cleanCandles(existingCandles);

  if (isSeriesComplete(output)) {
    console.log(
      `\\n${instrument} | ${granularity}s already complete: ${output.length} candles. Skipping.`
    );
    return output;
  }

  // Continue from the oldest saved candle. For a new series, start at latest.
  let end: number | string =
    output.length > 0 ? output[0].epoch - 1 : 'latest';

  let page = 0;

  console.log(
    `\\n${instrument} | ${granularity}s` +
    (output.length > 0
      ? ` | resuming with ${output.length} saved candles`
      : ' | starting fresh')
  );

  while (page < 100) {
    page += 1;
    let response: any = null;

    // Retry empty history pages separately. API errors and connection recovery
    // are handled by call(), so this loop cannot multiply their retry counts.
    for (let emptyRetry = 1; emptyRetry <= 3; emptyRetry++) {
      response = await call({
        ticks_history: symbol,
        style: 'candles',
        granularity,
        count: 1000,
        end,
        adjust_start_time: 1,
        // No subscribe: history needs no live stream, and Deriv refuses a stream
        // (MarketIsClosed) for forex at weekends, which failed the Sunday research run.
      });

      if (response?.error || response?.candles?.length) break;
      console.log(`  page ${page}: empty response, retry ${emptyRetry}/3`);
      if (emptyRetry < 3) await Bun.sleep(3_000 * emptyRetry);
    }

    if (response?.error) {
      throw new Error(
        `${instrument} ${granularity}: ` +
        `${response.error.code} ` +
        `${response.error.message}`
      );
    }

    const candles: Candle[] =
      (response?.candles ?? []).map(
        (c: any) => ({
          epoch: Number(c.epoch),
          open: Number(c.open),
          high: Number(c.high),
          low: Number(c.low),
          close: Number(c.close),
        })
      );

    if (!candles.length) {
      break;
    }

    const previousOldestEpoch = output[0]?.epoch;

    const pageOldestEpoch = Math.min(
      ...candles.map((candle) => candle.epoch)
    );

    if (
      previousOldestEpoch !== undefined &&
      pageOldestEpoch >= previousOldestEpoch
    ) {
      throw new Error(
        `${instrument} ${timeframeKey}: historical pagination made no progress. ` +
        `Previous oldest: ${previousOldestEpoch}, ` +
        `new page oldest: ${pageOldestEpoch}. ` +
        `Checkpoint preserved at ${CHECKPOINT}.`
      );
    }

    output = cleanCandles([...candles, ...output]);

    console.log(
      `  page ${page}: +${candles.length} candles, total ${output.length}`
    );

    // Persist every successful page so an interruption loses at most one
    // in-flight request, not the entire timeframe.
    data[instrument][timeframeKey] = output;
    await saveCheckpoint();
    console.log(`  page checkpoint saved: ${CHECKPOINT}`);

    if (pageOldestEpoch <= START_LIMIT + 60) {
      break;
    }

    end = pageOldestEpoch - 1;

    // Stay comfortably below API rate limits.
    await Bun.sleep(PAGE_REQUEST_DELAY_MS);
  }

  if (!isSeriesComplete(output)) {
    throw new Error(
      `${instrument} ${timeframeKey} is still incomplete. ` +
      `Oldest saved epoch: ${output[0]?.epoch ?? 'none'}, ` +
      `required start epoch: ${START_LIMIT}. ` +
      `Checkpoint preserved at ${CHECKPOINT}.`
    );
  }

  console.log(
    `  TOTAL: ${output.length} candles`
  );

  return output;
}

type InstrumentData = {
  m15: Candle[];
  h1: Candle[];
  h4: Candle[];
  d1: Candle[];
};

const data: Record<
  string,
  InstrumentData
> = {};

// Load the existing checkpoint before downloading. Older checkpoints might
// contain only completed timeframe keys, so normalize each instrument.
if (await Bun.file(CHECKPOINT).exists()) {
  try {
    const saved = JSON.parse(await Bun.file(CHECKPOINT).text()) as
      Record<string, Partial<InstrumentData>>;

    for (const [instrument, savedSeries] of Object.entries(saved)) {
      if (!savedSeries || typeof savedSeries !== 'object') continue;

      data[instrument] = {
        m15: cleanCandles(savedSeries.m15 ?? []),
        h1: cleanCandles(savedSeries.h1 ?? []),
        h4: cleanCandles(savedSeries.h4 ?? []),
        d1: cleanCandles(savedSeries.d1 ?? []),
      };
    }

    console.log(`Loaded existing checkpoint: ${CHECKPOINT}`);
  } catch (error) {
    throw new Error(
      `Cannot read checkpoint ${CHECKPOINT}. ` +
      `The file was left untouched. ${String(error)}`
    );
  }
}

// Ensure every selected instrument has all four timeframe arrays.
for (const instrument of Object.keys(SELECTED)) {
  const existing = data[instrument];
  data[instrument] = {
    m15: existing?.m15 ?? [],
    h1: existing?.h1 ?? [],
    h4: existing?.h4 ?? [],
    d1: existing?.d1 ?? [],
  };
}

console.log(
  '=========================================='
);
console.log(
  ' FxHouse Historical Candle Downloader'
);
console.log(
  '=========================================='
);
console.log(
  `Start epoch: ${START_LIMIT}`
);
console.log(
  `Output: ${OUTPUT}`
);
console.log(
  ''
);

for (const [instrument, symbol] of Object.entries(
  SELECTED
)) {
  console.log(
    `\n==========================================`
  );
  console.log(
    ` ${instrument} (${symbol})`
  );
  console.log(
    `==========================================`
  );

  for (const timeframe of TIMEFRAMES) {
    const existingCandles = data[instrument][timeframe.key];

    if (isSeriesComplete(existingCandles)) {
      console.log(
        `\\n${timeframe.key.toUpperCase()} already complete ` +
        `(${existingCandles.length} candles). Skipping.`
      );
      continue;
    }

    data[instrument][timeframe.key] =
      await downloadSeries(
        instrument,
        symbol,
        timeframe.granularity,
        timeframe.key,
        existingCandles
      );

    await saveCheckpoint();
    console.log(`  timeframe checkpoint saved: ${CHECKPOINT}`);

    // Small pause between timeframes.
    await Bun.sleep(1500);
  }
}

// Validate every instrument.
for (const [instrument, series] of Object.entries(
  data
)) {
  for (const timeframe of TIMEFRAMES) {
    const candles =
      series[timeframe.key];

    if (!candles.length || !isSeriesComplete(candles)) {
      throw new Error(
        `REFUSING TO SAVE: ${instrument} ${timeframe.key} ` +
        `does not cover the requested 365-day window`
      );
    }
  }
}

// Keep the final research data window identical to the original downloader.
// The checkpoint retains the page crossing START_LIMIT for resume detection,
// while the final output excludes candles older than the requested window.
const finalData: Record<string, InstrumentData> = {};
for (const [instrument, series] of Object.entries(data)) {
  finalData[instrument] = {
    m15: series.m15.filter((candle) => candle.epoch >= START_LIMIT),
    h1: series.h1.filter((candle) => candle.epoch >= START_LIMIT),
    h4: series.h4.filter((candle) => candle.epoch >= START_LIMIT),
    d1: series.d1.filter((candle) => candle.epoch >= START_LIMIT),
  };
}

// Write a separate final file, leaving the resumable checkpoint intact until
// the final dataset has been safely promoted.
const finalTemporaryPath = `${OUTPUT}.tmp`;
await Bun.write(finalTemporaryPath, JSON.stringify(finalData, null, 2));
await rename(finalTemporaryPath, OUTPUT);
await unlink(CHECKPOINT).catch(() => {});

// Summary.
console.log(
  '\n=========================================='
);
console.log(
  ' DOWNLOAD COMPLETE'
);
console.log(
  '=========================================='
);

for (const [instrument, series] of Object.entries(
  data
)) {
  console.log(
    `${instrument.padEnd(10)} ` +
    `M15=${series.m15.length} ` +
    `H1=${series.h1.length} ` +
    `H4=${series.h4.length} ` +
    `D1=${series.d1.length}`
  );
}

try {
  ws?.close();
} catch {}

console.log(
  `\nSaved raw candle data to: ${OUTPUT}`
);
