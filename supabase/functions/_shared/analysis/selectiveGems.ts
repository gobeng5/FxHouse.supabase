/**
 * Selective Gems from v2.1 MTF Strategy Package
 *
 * Implements the three out-of-sample forward-test proven strategies:
 *   1. GBP/JPY Swing (Unfiltered Momentum) — H1 EMA8/21 cross + EMA50 alignment (+14.3R forward, PF 1.34)
 *   2. EUR/USD Swing (MTF Z-Score Mean Reversion) — D1 EMA50/200 bias + H1 Z-score/RSI (+5.0R forward, PF 1.25)
 *   3. BOOM1000 Day (MTF Momentum) — H4 EMA50/200 bias + M15 EMA8/21 cross (+20.6R full year, PF 1.06)
 *   4. V75 Day (H4 inside-bar breakout, retest entry) — backtest/synthetic-pick-study.ts
 *   5. V10 Day (H1 Donchian marubozu breakout) — backtest/synthetic-pick-study.ts
 *
 * Runtime-neutral: relative `.ts` imports only (runs in both Vite and Deno).
 * Closed candles only: each gem drops candles still forming at `nowEpoch`, so
 * a setup never rests on a cross that can repaint before the candle closes.
 */

import type { CandleData, TradingInstrument, TrendDirection } from './core.ts';
import { calculateATR, calculateEMA, calculateRSI, calculateSMA } from './indicators.ts';

export const GEM_SETUP_TYPES = {
  GBPJPY_MOMENTUM: 'gem_gbpjpy_momentum',
  EURUSD_ZSCORE: 'gem_eurusd_zscore',
  EURUSD_ZSCORE_M15_SHADOW: 'gem_eurusd_zscore_m15_shadow',
  BOOM1000_MOMENTUM: 'gem_boom1000_momentum',
  V75_INSIDEBAR: 'gem_v75_insidebar',
  V10_DONCHIAN: 'gem_v10_donchian',
  V10_STAR: 'gem_v10_star',
  BOOM1000_DONCHIAN: 'gem_boom1000_donchian',
  XAG_DONCHIAN: 'gem_xag_donchian',
  XAG_DONCHIAN_STRUCTURE_CONFIRMATION: 'gem_xag_donchian_structure_confirmation',
  USDJPY_ZSCORE: 'gem_usdjpy_zscore',
  GBPUSD_ZSCORE: 'gem_gbpusd_zscore',
  XAU_ASIA_BREAKOUT: 'gem_xau_asia_breakout',
  XAU_ASIA_BREAKOUT_VARIANT_B: 'gem_xau_asia_breakout_variant_b',
  V75_INSIDE_H1: 'gem_v75_inside_h1',
  XAU_DONCHIAN: 'gem_xau_donchian',
} as const;

export interface GemParameter {
  label: string;
  value: string;
  weight: number;
  maxWeight: number;
  contributing: boolean;
}

export interface SelectiveGemSetup {
  instrument: TradingInstrument;
  direction: 'bullish' | 'bearish';
  entry: number;
  stopLoss: number;
  takeProfit: number;
  atr: number;
  confidence: number;
  setupType: string;
  tradeType: 'swing' | 'day';
  reason: string;
  parameters: GemParameter[];
  /** Close of the candle that completed the setup; the engine issues a setup once per trigger. */
  triggerCloseEpoch?: number;
  /** True when the entry is a pending order at `entry` rather than a market order. */
  pendingEntry?: boolean;
}

const M15_SECONDS = 900;
const H1_SECONDS = 3600;
const H4_SECONDS = 14400;
const D1_SECONDS = 86400;

/** Candles that have fully closed by `nowEpoch`. The still-forming candle can repaint, so it never decides a setup. */
const closedOnly = (candles: CandleData[], seconds: number, nowEpoch: number): CandleData[] =>
  candles.filter(c => c.epoch + seconds <= nowEpoch);

/**
 * Calculates rolling Z-score: (close - SMA(period)) / StdDev(period)
 */
function calculateZScore(closes: number[], period = 30): number | null {
  if (closes.length < period) return null;
  const slice = closes.slice(-period);
  const sum = slice.reduce((acc, v) => acc + v, 0);
  const mean = sum / period;
  const sqDiffs = slice.reduce((acc, v) => acc + (v - mean) ** 2, 0);
  const stdDev = Math.sqrt(sqDiffs / period);
  if (stdDev <= 0) return 0;
  const current = closes[closes.length - 1];
  return (current - mean) / stdDev;
}

/**
 * Checks higher-timeframe bias against EMA50 and EMA200.
 * Returns 1 (bullish), -1 (bearish), or 0 (neutral).
 */
function getEmaBias(closes: number[]): 1 | -1 | 0 {
  if (closes.length < 200) return 0;
  const ema50 = calculateEMA(closes, 50);
  const ema200 = calculateEMA(closes, 200);
  if (!ema50.length || !ema200.length) return 0;

  const currentClose = closes[closes.length - 1];
  const e50 = ema50[ema50.length - 1];
  const e200 = ema200[ema200.length - 1];

  if (currentClose > e50 && currentClose > e200) return 1;
  if (currentClose < e50 && currentClose < e200) return -1;
  return 0;
}

/**
 * Gem 1: GBP/JPY Swing (Original Unfiltered Momentum)
 * Timeframe: H1
 * Entry: EMA(8) crosses EMA(21) with close aligned with EMA(50)
 * Risk: SL = 1.2 * ATR(14), TP = 2.0 * ATR(14) (Reward:Risk = 1.67)
 */
export function evaluateGbpJpyMomentum(h1Candles: CandleData[], nowEpoch: number): SelectiveGemSetup | null {
  const oneHourCandles = closedOnly(h1Candles, H1_SECONDS, nowEpoch);
  if (oneHourCandles.length < 60) return null;

  const closes = oneHourCandles.map(c => c.close);
  const ema8 = calculateEMA(closes, 8);
  const ema21 = calculateEMA(closes, 21);
  const ema50 = calculateEMA(closes, 50);

  if (ema8.length < 2 || ema21.length < 2 || !ema50.length) return null;

  const lastIdx = closes.length - 1;
  const e8Curr = ema8[ema8.length - 1];
  const e8Prev = ema8[ema8.length - 2];
  const e21Curr = ema21[ema21.length - 1];
  const e21Prev = ema21[ema21.length - 2];
  const e50Curr = ema50[ema50.length - 1];
  const closeCurr = closes[lastIdx];

  const crossUp = e8Curr > e21Curr && e8Prev <= e21Prev;
  const crossDown = e8Curr < e21Curr && e8Prev >= e21Prev;

  let direction: 'bullish' | 'bearish' | null = null;
  if (crossUp && closeCurr > e50Curr) direction = 'bullish';
  else if (crossDown && closeCurr < e50Curr) direction = 'bearish';

  if (!direction) return null;

  const atr = calculateATR(oneHourCandles, 14);
  if (atr <= 0) return null;

  const stopDist = 1.2 * atr;
  const tpDist = 2.0 * atr;
  const entry = closeCurr;
  const stopLoss = direction === 'bullish' ? entry - stopDist : entry + stopDist;
  const takeProfit = direction === 'bullish' ? entry + tpDist : entry - tpDist;

  return {
    instrument: 'GBP/JPY',
    direction,
    entry,
    stopLoss,
    takeProfit,
    atr,
    confidence: 65,
    setupType: GEM_SETUP_TYPES.GBPJPY_MOMENTUM,
    tradeType: 'swing',
    reason: `GBP/JPY Momentum Swing: 1H EMA8 crossed ${direction === 'bullish' ? 'above' : 'below'} EMA21 with price ${direction === 'bullish' ? 'above' : 'below'} EMA50. Validated forward PF 1.34 (+14.3R).`,
    parameters: [
      { label: 'Timeframe', value: '1H', weight: 1, maxWeight: 1, contributing: true },
      { label: 'Signal', value: `EMA(8)/EMA(21) Cross ${direction === 'bullish' ? 'Up' : 'Down'}`, weight: 1, maxWeight: 1, contributing: true },
      { label: 'Trend Alignment', value: `Close ${direction === 'bullish' ? '>' : '<'} EMA(50)`, weight: 1, maxWeight: 1, contributing: true },
      { label: 'Risk Geometry', value: 'SL 1.2x ATR, TP 2.0x ATR (1.67:1 R:R)', weight: 1, maxWeight: 1, contributing: true },
    ],
  };
}

/**
 * Gem 2: EUR/USD Swing (MTF Z-Score Mean Reversion)
 * Timeframe: H1 (with Daily filter)
 * Daily Filter: Close > EMA50 & EMA200 (bullish) / Close < EMA50 & EMA200 (bearish)
 * Entry: Z-Score(30) < -1.8 AND RSI < 40 (Long) / Z-Score > 1.8 AND RSI > 60 (Short)
 * Risk: SL = 1.0 * ATR(14), TP = 1.6 * ATR(14) (Reward:Risk = 1.60)
 */

/**
 * Research-compatible EUR/USD M15 Z-score calculations.
 * These functions are isolated from the existing shared indicators.
 */

function calculateWilderSeries(values: number[], period: number): number[] {
  const output: number[] = [];
  if (values.length < period) return output;

  let average = values.slice(0, period).reduce((sum, value) => sum + value, 0) / period;
  output[period - 1] = average;

  for (let i = period; i < values.length; i++) {
    average = (average * (period - 1) + values[i]) / period;
    output[i] = average;
  }

  return output;
}

function calculateResearchRSI(closes: number[], period = 14): number | null {
  if (closes.length <= period) return null;

  const changes = closes.slice(1).map((close, i) => close - closes[i]);
  const gains = changes.map(change => Math.max(change, 0));
  const losses = changes.map(change => Math.max(-change, 0));

  let avgGain = gains.slice(0, period).reduce((a, b) => a + b, 0) / period;
  let avgLoss = losses.slice(0, period).reduce((a, b) => a + b, 0) / period;

  for (let i = period; i < gains.length; i++) {
    avgGain = (avgGain * (period - 1) + gains[i]) / period;
    avgLoss = (avgLoss * (period - 1) + losses[i]) / period;
  }

  if (avgLoss === 0) return avgGain === 0 ? 50 : 100;
  const rs = avgGain / avgLoss;
  return 100 - 100 / (1 + rs);
}

function calculateResearchATRSeries(candles: CandleData[], period = 14): number[] {
  if (candles.length <= period) return [];

  const trueRanges = candles.slice(1).map((candle, i) => {
    const previousClose = candles[i].close;
    return Math.max(
      candle.high - candle.low,
      Math.abs(candle.high - previousClose),
      Math.abs(candle.low - previousClose),
    );
  });

  const atrValues = calculateWilderSeries(trueRanges, period);
  const aligned: number[] = [];
  for (let i = 0; i < atrValues.length; i++) {
    aligned[i + period] = atrValues[i];
  }
  return aligned;
}

function calculateResearchAtrPercentile(atrValues: number[], lookback = 100): number | null {
  const currentIndex = atrValues.length - 1;
  const current = atrValues[currentIndex];

  if (!Number.isFinite(current) || currentIndex < lookback - 1) return null;

  const window = atrValues.slice(currentIndex - lookback + 1, currentIndex + 1);
  const less = window.filter(value => value < current).length;
  const equal = window.filter(value => value === current).length;

  // pandas rolling.rank(pct=True) uses average ranks for ties.
  return ((less + (equal + 1) / 2) / lookback) * 100;
}

/**
 * EUR/USD M15 Z-score shadow strategy.
 * Research configuration: Z30 ±2.2, RSI14 35/65, H4 EMA50/200,
 * ATR14 percentile >50 over 100 values, SL 1 ATR, TP 2 ATR.
 */
export function evaluateEurUsdZScoreM15Shadow(
  h4Candles: CandleData[],
  m15Candles: CandleData[],
  nowEpoch: number,
): SelectiveGemSetup | null {
  const fifteen = closedOnly(m15Candles, M15_SECONDS, nowEpoch);
  if (fifteen.length < 130) return null;

  const triggerCandle = fifteen[fifteen.length - 1];
  const triggerCloseEpoch = triggerCandle.epoch + M15_SECONDS;

  // Match the research mapping: use the latest H4 candle completed
  // by the M15 signal candle's closing timestamp.
  const fourHour = closedOnly(h4Candles, H4_SECONDS, triggerCloseEpoch);
  if (fourHour.length < 200) return null;

  const h4Closes = fourHour.map(candle => candle.close);
  const h4Bias = getEmaBias(h4Closes);
  if (h4Bias === 0) return null;

  const closes = fifteen.map(candle => candle.close);
  const z = calculateZScore(closes, 30);
  const rsi = calculateResearchRSI(closes, 14);
  const atrSeries = calculateResearchATRSeries(fifteen, 14);
  const atr = atrSeries[atrSeries.length - 1];
  const atrPercentile = calculateResearchAtrPercentile(atrSeries, 100);

  if (z === null || rsi === null || !Number.isFinite(atr) || atr <= 0 ||
      atrPercentile === null) return null;

  let direction: 'bullish' | 'bearish' | null = null;

  if (z < -2.2 && Math.abs(z) < 3 && rsi < 35 &&
      atrPercentile > 50 && h4Bias === 1) {
    direction = 'bullish';
  } else if (z > 2.2 && Math.abs(z) < 3 && rsi > 65 &&
      atrPercentile > 50 && h4Bias === -1) {
    direction = 'bearish';
  }

  if (!direction) return null;

  const entry = triggerCandle.close;
  const stopLoss = direction === 'bullish' ? entry - atr : entry + atr;
  const takeProfit = direction === 'bullish' ? entry + 2 * atr : entry - 2 * atr;

  return {
    instrument: 'EUR/USD',
    direction,
    entry,
    stopLoss,
    takeProfit,
    atr,
    confidence: 65,
    setupType: GEM_SETUP_TYPES.EURUSD_ZSCORE_M15_SHADOW,
    tradeType: 'day',
    triggerCloseEpoch,
    pendingEntry: false,
    reason: `SHADOW TEST ONLY. EUR/USD M15 Z-score strategy. Z=${z.toFixed(2)}, RSI=${rsi.toFixed(1)}, ATR percentile=${atrPercentile.toFixed(1)}. H4 EMA50/200 trend confirmed. SL 1 ATR, TP 2 ATR. Research verdict: insufficient evidence. Do not trade.`,
    parameters: [
      { label: 'Signal timeframe', value: 'M15', weight: 1, maxWeight: 1, contributing: true },
      { label: 'Higher timeframe trend', value: 'H4 EMA50/200 aligned', weight: 1, maxWeight: 1, contributing: true },
      { label: 'Z-score', value: `Z30 = ${z.toFixed(2)}, threshold ±2.2, absolute value below 3`, weight: 1, maxWeight: 1, contributing: true },
      { label: 'RSI', value: `RSI14 = ${rsi.toFixed(1)}, threshold 35/65`, weight: 1, maxWeight: 1, contributing: true },
      { label: 'ATR activity', value: `ATR14 percentile = ${atrPercentile.toFixed(1)}, rolling 100, above 50`, weight: 1, maxWeight: 1, contributing: true },
      { label: 'Risk geometry', value: 'SL 1 ATR, TP 2 ATR, 2:1 reward/risk', weight: 1, maxWeight: 1, contributing: true },
    ],
  };
}

export function evaluateEurUsdZScore(
  d1Candles: CandleData[],
  h1Candles: CandleData[],
  nowEpoch: number,
): SelectiveGemSetup | null {
  const dailyCandles = closedOnly(d1Candles, D1_SECONDS, nowEpoch);
  const oneHourCandles = closedOnly(h1Candles, H1_SECONDS, nowEpoch);
  if (dailyCandles.length < 200 || oneHourCandles.length < 50) return null;

  const dailyCloses = dailyCandles.map(c => c.close);
  const htfBias = getEmaBias(dailyCloses);
  if (htfBias === 0) return null; // No trade without HTF trend confirmation

  const h1Closes = oneHourCandles.map(c => c.close);
  const z = calculateZScore(h1Closes, 30);
  if (z === null) return null;

  const rsi = calculateRSI(h1Closes, 14);

  let direction: 'bullish' | 'bearish' | null = null;
  if (z < -1.8 && rsi < 40 && htfBias === 1) direction = 'bullish';
  else if (z > 1.8 && rsi > 60 && htfBias === -1) direction = 'bearish';

  if (!direction) return null;

  const atr = calculateATR(oneHourCandles, 14);
  if (atr <= 0) return null;

  const entry = h1Closes[h1Closes.length - 1];
  const stopDist = 1.0 * atr;
  const tpDist = 1.6 * atr;
  const stopLoss = direction === 'bullish' ? entry - stopDist : entry + stopDist;
  const takeProfit = direction === 'bullish' ? entry + tpDist : entry - tpDist;

  return {
    instrument: 'EUR/USD',
    direction,
    entry,
    stopLoss,
    takeProfit,
    atr,
    confidence: 65,
    setupType: GEM_SETUP_TYPES.EURUSD_ZSCORE,
    tradeType: 'swing',
    reason: `SHADOW TEST — EUR/USD MTF Z-Score Swing: Daily EMA50/200 ${direction === 'bullish' ? 'bullish' : 'bearish'} bias with 1H statistical extreme (Z=${z.toFixed(2)}, RSI=${rsi.toFixed(1)}). Validated forward PF 1.25 (+5.0R). Forward test only; do not trade.`,
    parameters: [
      { label: 'Timeframe', value: '1H with Daily Filter', weight: 1, maxWeight: 1, contributing: true },
      { label: 'HTF Trend Bias', value: `Daily Close ${direction === 'bullish' ? '>' : '<'} EMA(50)/EMA(200)`, weight: 1, maxWeight: 1, contributing: true },
      { label: 'Statistical Extremity', value: `Z-Score(30) = ${z.toFixed(2)}`, weight: 1, maxWeight: 1, contributing: true },
      { label: 'RSI Condition', value: `RSI(14) = ${rsi.toFixed(1)}`, weight: 1, maxWeight: 1, contributing: true },
      { label: 'Risk Geometry', value: 'SL 1.0x ATR, TP 1.6x ATR (1.60:1 R:R)', weight: 1, maxWeight: 1, contributing: true },
    ],
  };
}

/**
 * Gem 3: BOOM1000 Day (MTF Momentum)
 * Timeframe: M15 (with H4 filter). Needs real 15M candles — at least 60 closed;
 * pass ~300 so EMA(50) is well seeded and matches the backtest.
 * H4 Filter: Close > EMA50 & EMA200 (bullish) / Close < EMA50 & EMA200 (bearish)
 * Entry: M15 EMA(8) crosses EMA(21) with close aligned with EMA(50) in HTF direction
 * Risk: SL = 1.5 * ATR(14), TP = 3.0 * ATR(14) (Reward:Risk = 2.00)
 */
export function evaluateBoom1000Momentum(
  h4Candles: CandleData[],
  m15Candles: CandleData[],
  nowEpoch: number,
): SelectiveGemSetup | null {
  const fourHourCandles = closedOnly(h4Candles, H4_SECONDS, nowEpoch);
  const fifteenMinCandles = closedOnly(m15Candles, M15_SECONDS, nowEpoch);
  if (fourHourCandles.length < 200 || fifteenMinCandles.length < 60) return null;

  const h4Closes = fourHourCandles.map(c => c.close);
  const htfBias = getEmaBias(h4Closes);
  if (htfBias === 0) return null;

  const m15Closes = fifteenMinCandles.map(c => c.close);
  const ema8 = calculateEMA(m15Closes, 8);
  const ema21 = calculateEMA(m15Closes, 21);
  const ema50 = calculateEMA(m15Closes, 50);

  if (ema8.length < 2 || ema21.length < 2 || !ema50.length) return null;

  const lastIdx = m15Closes.length - 1;
  const e8Curr = ema8[ema8.length - 1];
  const e8Prev = ema8[ema8.length - 2];
  const e21Curr = ema21[ema21.length - 1];
  const e21Prev = ema21[ema21.length - 2];
  const e50Curr = ema50[ema50.length - 1];
  const closeCurr = m15Closes[lastIdx];

  const crossUp = e8Curr > e21Curr && e8Prev <= e21Prev;
  const crossDown = e8Curr < e21Curr && e8Prev >= e21Prev;

  let direction: 'bullish' | 'bearish' | null = null;
  if (crossUp && closeCurr > e50Curr && htfBias === 1) direction = 'bullish';
  else if (crossDown && closeCurr < e50Curr && htfBias === -1) direction = 'bearish';

  if (!direction) return null;

  const atr = calculateATR(fifteenMinCandles, 14);
  if (atr <= 0) return null;

  const entry = closeCurr;
  const stopDist = 1.5 * atr;
  const tpDist = 3.0 * atr;
  const stopLoss = direction === 'bullish' ? entry - stopDist : entry + stopDist;
  const takeProfit = direction === 'bullish' ? entry + tpDist : entry - tpDist;

  return {
    instrument: 'BOOM1000',
    direction,
    entry,
    stopLoss,
    takeProfit,
    atr,
    confidence: 65,
    setupType: GEM_SETUP_TYPES.BOOM1000_MOMENTUM,
    tradeType: 'day',
    reason: `BOOM1000 MTF Momentum: 4H EMA50/200 ${direction === 'bullish' ? 'bullish' : 'bearish'} trend with 15M EMA8/21 cross and EMA50 alignment. Validated full-year +20.6R (PF 1.06).`,
    parameters: [
      { label: 'Timeframe', value: '15M with 4H Filter', weight: 1, maxWeight: 1, contributing: true },
      { label: 'HTF Trend Bias', value: `4H Close ${direction === 'bullish' ? '>' : '<'} EMA(50)/EMA(200)`, weight: 1, maxWeight: 1, contributing: true },
      { label: 'Intraday Trigger', value: `M15 EMA(8)/EMA(21) Cross ${direction === 'bullish' ? 'Up' : 'Down'}`, weight: 1, maxWeight: 1, contributing: true },
      { label: 'Risk Geometry', value: 'SL 1.5x ATR, TP 3.0x ATR (2.00:1 R:R)', weight: 1, maxWeight: 1, contributing: true },
    ],
  };
}

/**
 * Gem 4: V75 Day (H4 inside-bar breakout, retest entry)
 * Setup: the H4 candle that closed at `from` sits inside the one before it (the mother).
 * Breakout: in the 4 hours after `from`, the first closed 15M candle to trade through the
 *   mother's high (long) or low (short). A side already beyond the first 15M open is not
 *   armed, and a 15M candle that takes both sides voids the setup.
 * Signal: issued within the hour after the breakout candle closes (the engine runs hourly),
 *   as a pending order back at the broken level, live 4 hours like any day signal.
 * Risk: SL = 2.0 * ATR(14, H1), TP = 4.0 * ATR (2R).
 * Backtest, one year of Deriv V75 (synthetic-pick-study.ts, "pending at broken level"):
 *   96 trades, 52% wins, +45.7R; none of 200 random-walk years at 75% volatility did as well.
 *   backtest/v75-gem-parity.ts checks that this function reproduces those trades.
 *   It was the best of several hundred rules tried, so treat it as unproven until it holds live.
 */
export function evaluateV75InsideBar(
  h4Candles: CandleData[],
  h1Candles: CandleData[],
  m15Candles: CandleData[],
  nowEpoch: number,
): SelectiveGemSetup | null {
  const h4 = closedOnly(h4Candles, H4_SECONDS, nowEpoch);
  const h1 = closedOnly(h1Candles, H1_SECONDS, nowEpoch);
  const m15 = closedOnly(m15Candles, M15_SECONDS, nowEpoch);
  if (h4.length < 3 || h1.length < 15 || !m15.length) return null;

  // The older inside bar first: its window ended at the last H4 close; the newest may still be open.
  for (const j of [h4.length - 2, h4.length - 1]) {
    const mother = h4[j - 1], inside = h4[j];
    if (!(inside.high <= mother.high && inside.low >= mother.low)) continue;
    const from = inside.epoch + H4_SECONDS;
    const window = m15.filter(c => c.epoch >= from && c.epoch < from + H4_SECONDS);
    if (!window.length || window[0].epoch !== from) continue;

    const buyLive = window[0].open < mother.high, sellLive = window[0].open > mother.low;
    let dir: 1 | -1 | 0 = 0, fillClose = 0;
    for (const c of window) {
      const up = buyLive && c.high >= mother.high, down = sellLive && c.low <= mother.low;
      if (up && down) break;
      if (up || down) { dir = up ? 1 : -1; fillClose = c.epoch + M15_SECONDS; break; }
    }
    // Issue only on the first hourly run after the breakout candle closed.
    if (!dir || fillClose <= nowEpoch - H1_SECONDS) continue;

    const atr = calculateATR(h1, 14);
    if (atr <= 0) return null;
    const direction = dir === 1 ? 'bullish' : 'bearish';
    // Prices in V75 points to 2 decimals, as the alert and the broker show them.
    const round2 = (v: number) => Math.round(v * 100) / 100;
    const entry = round2(dir === 1 ? mother.high : mother.low);
    const stopLoss = round2(entry - dir * 2 * atr);
    const takeProfit = round2(entry + dir * 4 * atr);
    const utc = (e: number) => new Date(e * 1000).toISOString().slice(11, 16);
    const side = dir === 1 ? 'high' : 'low';

    return {
      instrument: 'V75',
      direction,
      entry,
      stopLoss,
      takeProfit,
      atr,
      confidence: 65,
      setupType: GEM_SETUP_TYPES.V75_INSIDEBAR,
      tradeType: 'day',
      triggerCloseEpoch: fillClose,
      pendingEntry: true,
      reason: `V75 Inside-Bar Breakout: the H4 candle closed at ${utc(from)} UTC inside the one before it; 15M broke the mother ${side} ${entry.toFixed(2)} by ${utc(fillClose)} UTC. Pending order back at the broken level for 4h. Backtest +45.7R on 96 trades over one year; not yet proven live.`,
      parameters: [
        { label: 'Setup', value: `H4 inside bar closed ${utc(from)} UTC`, weight: 1, maxWeight: 1, contributing: true },
        { label: 'Mother bar', value: `high ${mother.high.toFixed(2)} / low ${mother.low.toFixed(2)}`, weight: 1, maxWeight: 1, contributing: true },
        { label: 'Breakout', value: `15M through the ${side} by ${utc(fillClose)} UTC`, weight: 1, maxWeight: 1, contributing: true },
        { label: 'Entry', value: `Pending at ${entry.toFixed(2)}, live 4h`, weight: 1, maxWeight: 1, contributing: true },
        { label: 'Risk Geometry', value: 'SL 2.0x ATR, TP 4.0x ATR (2:1 R:R)', weight: 1, maxWeight: 1, contributing: true },
      ],
    };
  }
  return null;
}

/**
 * Gem 5: V10 Day (H1 Donchian marubozu breakout)
 * Setup: the last closed H1 candle has range >= 0.8 * ATR(14, H1) and body >= 70% of range,
 *   and closes beyond the high (long, green candle) or low (short, red candle) of the 20 before it.
 * Signal: issued within the hour after that candle closes (the engine runs hourly), as a market
 *   order at its close.
 * Risk: SL = 1.5 * ATR, TP = 2.5R (3.75 * ATR); the research closed trades still open after 72h.
 * Backtest, one year of Deriv V10 (synthetic-pick-study.ts): 302 trades, +49.2R, t 1.72;
 *   13 of 200 random-walk years at 10% volatility did as well, so the edge is weaker than V75's.
 *   backtest/v10-gem-parity.ts checks that this function reproduces those trades.
 */
export function evaluateV10DonchianMarubozu(h1Candles: CandleData[], nowEpoch: number): SelectiveGemSetup | null {
  const h1 = closedOnly(h1Candles, H1_SECONDS, nowEpoch);
  if (h1.length < 22) return null;
  const i = h1.length - 1;
  const c = h1[i];
  const closeEpoch = c.epoch + H1_SECONDS;
  // Issue only on the first hourly run after the signal candle closed.
  if (closeEpoch <= nowEpoch - H1_SECONDS) return null;

  const atr = calculateATR(h1, 14);
  if (atr <= 0) return null;
  const range = c.high - c.low, body = Math.abs(c.close - c.open);
  if (range < 0.8 * atr || body / range < 0.7) return null;

  let hi = -Infinity, lo = Infinity;
  for (let k = 1; k <= 20; k++) { hi = Math.max(hi, h1[i - k].high); lo = Math.min(lo, h1[i - k].low); }
  const dir: 1 | -1 | 0 = c.close > hi && c.close > c.open ? 1 : c.close < lo && c.close < c.open ? -1 : 0;
  if (!dir) return null;

  const direction = dir === 1 ? 'bullish' : 'bearish';
  const round2 = (v: number) => Math.round(v * 100) / 100;
  const entry = c.close;
  const stopLoss = round2(entry - dir * 1.5 * atr);
  const takeProfit = round2(entry + dir * 3.75 * atr);
  const utc = (e: number) => new Date(e * 1000).toISOString().slice(11, 16);
  const side = dir === 1 ? 'high' : 'low';

  return {
    instrument: 'V10',
    direction,
    entry,
    stopLoss,
    takeProfit,
    atr,
    confidence: 65,
    setupType: GEM_SETUP_TYPES.V10_DONCHIAN,
    tradeType: 'day',
    triggerCloseEpoch: closeEpoch,
    reason: `V10 Donchian Marubozu: the H1 candle closed at ${utc(closeEpoch)} UTC with a ${Math.round((body / range) * 100)}% body beyond the 20-hour ${side} ${(dir === 1 ? hi : lo).toFixed(2)}. Market entry at its close. Backtest +49.2R on 302 trades over one year; not yet proven live.`,
    parameters: [
      { label: 'Signal candle', value: `H1 closed ${utc(closeEpoch)} UTC`, weight: 1, maxWeight: 1, contributing: true },
      { label: 'Marubozu', value: `range ${(range / atr).toFixed(2)}x ATR, body ${Math.round((body / range) * 100)}%`, weight: 1, maxWeight: 1, contributing: true },
      { label: 'Breakout', value: `close beyond the 20-hour ${side} ${(dir === 1 ? hi : lo).toFixed(2)}`, weight: 1, maxWeight: 1, contributing: true },
      { label: 'Risk Geometry', value: 'SL 1.5x ATR, TP 3.75x ATR (2.5:1 R:R)', weight: 1, maxWeight: 1, contributing: true },
    ],
  };
}

/**
 * Gem 6: V10 Swing (H4 morning/evening star reversal) — replaces the V10 Donchian gem.
 * Setup: on the last three closed H4 candles, a big candle (body > 0.6 ATR), a small one
 *   (body < 0.4 ATR), then a big candle the other way (body > 0.6 ATR) closing beyond the
 *   first candle's midpoint. ATR is ATR(14) on H4.
 * Signal: on the first hourly run after the third candle closes, a market order at its close.
 * Risk: stop beyond the pattern's extreme plus 0.1 ATR (at least 1 ATR); TP 2R; out after 168h.
 * Backtest (research-agent.ts, year to 2026-10-23): 44 trades, 52% wins, +0.55R/trade,
 *   max drawdown 3R; no random-walk year did as well. Suggested by Esi; not yet proven live.
 *   backtest/new-gems-parity.ts checks this function against the research rule.
 */
export function evaluateV10StarReversal(h4Candles: CandleData[], nowEpoch: number): SelectiveGemSetup | null {
  const h4 = closedOnly(h4Candles, H4_SECONDS, nowEpoch);
  if (h4.length < 52) return null;
  const i = h4.length - 1;
  const [c1, c2, c3] = [h4[i - 2], h4[i - 1], h4[i]];
  const closeEpoch = c3.epoch + H4_SECONDS;
  // Issue only on the first hourly run after the third candle closed.
  if (closeEpoch <= nowEpoch - H1_SECONDS) return null;

  const atr = calculateATR(h4, 14);
  if (atr <= 0) return null;
  const b1 = Math.abs(c1.close - c1.open), b2 = Math.abs(c2.close - c2.open), b3 = Math.abs(c3.close - c3.open);
  if (!(b1 > 0.6 * atr && b2 < 0.4 * atr && b3 > 0.6 * atr)) return null;

  let dir: 1 | -1 | 0 = 0, stopDist = 0;
  if (c1.close < c1.open && c3.close > c3.open && c3.close > (c1.open + c1.close) / 2) {
    dir = 1; stopDist = Math.max(c3.close - Math.min(c1.low, c2.low, c3.low) + 0.1 * atr, atr);
  } else if (c1.close > c1.open && c3.close < c3.open && c3.close < (c1.open + c1.close) / 2) {
    dir = -1; stopDist = Math.max(Math.max(c1.high, c2.high, c3.high) - c3.close + 0.1 * atr, atr);
  }
  if (!dir) return null;

  const direction = dir === 1 ? 'bullish' : 'bearish';
  const round2 = (v: number) => Math.round(v * 100) / 100;
  const entry = c3.close;
  const utc = (e: number) => new Date(e * 1000).toISOString().slice(5, 16).replace('T', ' ');
  const name = dir === 1 ? 'morning star' : 'evening star';
  return {
    instrument: 'V10',
    direction,
    entry,
    stopLoss: round2(entry - dir * stopDist),
    takeProfit: round2(entry + dir * 2 * stopDist),
    atr,
    confidence: 65,
    setupType: GEM_SETUP_TYPES.V10_STAR,
    tradeType: 'swing',
    triggerCloseEpoch: closeEpoch,
    reason: `V10 Star Reversal: an H4 ${name} completed at ${utc(closeEpoch)} UTC. Market entry at its close. Backtest +0.55R per trade on 44 trades over one year; not yet proven live.`,
    parameters: [
      { label: 'Pattern', value: `H4 ${name}, completed ${utc(closeEpoch)} UTC`, weight: 1, maxWeight: 1, contributing: true },
      { label: 'Candles', value: `bodies ${(b1 / atr).toFixed(2)} / ${(b2 / atr).toFixed(2)} / ${(b3 / atr).toFixed(2)} x ATR`, weight: 1, maxWeight: 1, contributing: true },
      { label: 'Stop', value: `beyond the pattern ${dir === 1 ? 'low' : 'high'} + 0.1 ATR (${(stopDist / atr).toFixed(2)} ATR)`, weight: 1, maxWeight: 1, contributing: true },
      { label: 'Risk Geometry', value: 'TP 2R, out after 7 days', weight: 1, maxWeight: 1, contributing: true },
    ],
  };
}

/**
 * Gem 7: BOOM1000 Swing (H4 Donchian body breakout).
 * Setup: the last closed H4 candle has range >= 1.2 ATR(14, H4) and a body >= 60% of it, and
 *   closes beyond the high (long, green) or low (short, red) of the 40 candles before it.
 * Signal: on the first hourly run after it closes, a market order at its close.
 * Risk: SL 1.5 ATR, TP 3R (4.5 ATR); out after 168h.
 * Backtest (research-agent.ts, year to 2026-10-23): 49 trades, 41% wins, +0.61R/trade,
 *   max drawdown 5R. Suggested by Esi; its settings differed on older data, so treat it as
 *   unproven until it holds live. backtest/new-gems-parity.ts checks it against the research rule.
 */
export function evaluateBoom1000Donchian(h4Candles: CandleData[], nowEpoch: number): SelectiveGemSetup | null {
  const h4 = closedOnly(h4Candles, H4_SECONDS, nowEpoch);
  if (h4.length < 53) return null;
  const i = h4.length - 1;
  const c = h4[i];
  const closeEpoch = c.epoch + H4_SECONDS;
  if (closeEpoch <= nowEpoch - H1_SECONDS) return null;

  const atr = calculateATR(h4, 14);
  if (atr <= 0) return null;
  const range = c.high - c.low, body = Math.abs(c.close - c.open);
  if (range < 1.2 * atr || body / range < 0.6) return null;
  let hi = -Infinity, lo = Infinity;
  for (let k = 1; k <= 40; k++) { hi = Math.max(hi, h4[i - k].high); lo = Math.min(lo, h4[i - k].low); }
  const dir: 1 | -1 | 0 = c.close > hi && c.close > c.open ? 1 : c.close < lo && c.close < c.open ? -1 : 0;
  if (!dir) return null;

  const direction = dir === 1 ? 'bullish' : 'bearish';
  const round2 = (v: number) => Math.round(v * 100) / 100;
  const entry = c.close;
  const utc = (e: number) => new Date(e * 1000).toISOString().slice(5, 16).replace('T', ' ');
  const side = dir === 1 ? 'high' : 'low';
  return {
    instrument: 'BOOM1000',
    direction,
    entry,
    stopLoss: round2(entry - dir * 1.5 * atr),
    takeProfit: round2(entry + dir * 4.5 * atr),
    atr,
    confidence: 65,
    setupType: GEM_SETUP_TYPES.BOOM1000_DONCHIAN,
    tradeType: 'swing',
    triggerCloseEpoch: closeEpoch,
    reason: `BOOM1000 Donchian Breakout: the H4 candle closed at ${utc(closeEpoch)} UTC with a ${Math.round((body / range) * 100)}% body beyond the 40-candle ${side} ${(dir === 1 ? hi : lo).toFixed(2)}. Market entry at its close. Backtest +0.61R per trade on 49 trades over one year; not yet proven live.`,
    parameters: [
      { label: 'Signal candle', value: `H4 closed ${utc(closeEpoch)} UTC`, weight: 1, maxWeight: 1, contributing: true },
      { label: 'Breakout candle', value: `range ${(range / atr).toFixed(2)}x ATR, body ${Math.round((body / range) * 100)}%`, weight: 1, maxWeight: 1, contributing: true },
      { label: 'Breakout', value: `close beyond the 40-candle ${side} ${(dir === 1 ? hi : lo).toFixed(2)}`, weight: 1, maxWeight: 1, contributing: true },
      { label: 'Risk Geometry', value: 'SL 1.5x ATR, TP 4.5x ATR (3:1 R:R), out after 7 days', weight: 1, maxWeight: 1, contributing: true },
    ],
  };
}

/**
 * Silver (XAG/USD) H4 Donchian body breakout. Live since 2026-10-31, after a shadow
 * forward test from 2026-10-26 (it replaced V50/V100 in the instrument list).
 * Setup: the last closed H4 candle has range >= 1.2 ATR(14, H4) and a body >= 60% of it,
 *   and closes beyond the high (long, green) or low (short, red) of the 20 candles before it.
 * Signal: on the first hourly run after it closes, a market order at its close.
 * Risk: SL 1.5 ATR, TP 3R (4.5 ATR); out after 168h.
 * Backtest (candidate-instruments-study.ts, year to 2026-10-23): 53 trades, 45% wins,
 *   +0.59R/trade, max drawdown 4R, luck 0.5% — but fading: thirds +1.34 / +0.24 / +0.06.
 */
export function evaluateXagDonchian(h4Candles: CandleData[], nowEpoch: number): SelectiveGemSetup | null {
  const h4 = closedOnly(h4Candles, H4_SECONDS, nowEpoch);
  if (h4.length < 53) return null;
  const i = h4.length - 1;
  const c = h4[i];
  const closeEpoch = c.epoch + H4_SECONDS;
  if (closeEpoch <= nowEpoch - H1_SECONDS) return null;

  const atr = calculateATR(h4, 14);
  if (atr <= 0) return null;
  const range = c.high - c.low, body = Math.abs(c.close - c.open);
  if (range < 1.2 * atr || body / range < 0.6) return null;
  let hi = -Infinity, lo = Infinity;
  for (let k = 1; k <= 20; k++) { hi = Math.max(hi, h4[i - k].high); lo = Math.min(lo, h4[i - k].low); }
  const dir: 1 | -1 | 0 = c.close > hi && c.close > c.open ? 1 : c.close < lo && c.close < c.open ? -1 : 0;
  if (!dir) return null;

  const round3 = (v: number) => Math.round(v * 1000) / 1000;
  const entry = c.close;
  const utc = (e: number) => new Date(e * 1000).toISOString().slice(5, 16).replace('T', ' ');
  const side = dir === 1 ? 'high' : 'low';
  return {
    instrument: 'XAG/USD' as TradingInstrument,
    direction: dir === 1 ? 'bullish' : 'bearish',
    entry,
    stopLoss: round3(entry - dir * 1.5 * atr),
    takeProfit: round3(entry + dir * 4.5 * atr),
    atr,
    confidence: 65,
    setupType: GEM_SETUP_TYPES.XAG_DONCHIAN,
    tradeType: 'swing',
    triggerCloseEpoch: closeEpoch,
    reason: `Silver Donchian Breakout: the H4 candle closed at ${utc(closeEpoch)} UTC with a ${Math.round((body / range) * 100)}% body beyond the 20-candle ${side} ${(dir === 1 ? hi : lo).toFixed(3)}. Market entry at its close. Backtest +0.59R/trade, but fading over the year (+1.34 / +0.24 / +0.06R by third).`,
    parameters: [
      { label: 'Signal candle', value: `H4 closed ${utc(closeEpoch)} UTC`, weight: 1, maxWeight: 1, contributing: true },
      { label: 'Breakout candle', value: `range ${(range / atr).toFixed(2)}x ATR, body ${Math.round((body / range) * 100)}%`, weight: 1, maxWeight: 1, contributing: true },
      { label: 'Breakout', value: `close beyond the 20-candle ${side} ${(dir === 1 ? hi : lo).toFixed(3)}`, weight: 1, maxWeight: 1, contributing: true },
      { label: 'Risk Geometry', value: 'SL 1.5x ATR, TP 4.5x ATR (3:1 R:R), out after 7 days', weight: 1, maxWeight: 1, contributing: true },
    ],
  };
}


/**
 * XAG/USD H4 Donchian Structure + Confirmation.
 * Separate shadow-only research setup. The live XAG Donchian evaluator is unchanged.
 */
export function evaluateXagDonchianStructureConfirmation(
  h4Candles: CandleData[],
  nowEpoch: number
): SelectiveGemSetup | null {
  const h4 = closedOnly(h4Candles, H4_SECONDS, nowEpoch);
  if (h4.length < 60) return null;

  const confirmationIndex = h4.length - 1;
  const breakoutIndex = confirmationIndex - 1;
  const breakout = h4[breakoutIndex];
  const confirmation = h4[confirmationIndex];

  // Confirmation must be the immediately following H4 candle.
  if (confirmation.epoch !== breakout.epoch + H4_SECONDS) return null;

  const triggerCloseEpoch = confirmation.epoch + H4_SECONDS;

  // Generate only during the first H1 after confirmation closes.
  if (triggerCloseEpoch <= nowEpoch - H1_SECONDS) return null;

  if (breakoutIndex < 22) return null;

  // Original 20-candle Donchian boundary, excluding breakout candle.
  let upper = -Infinity;
  let lower = Infinity;

  for (let k = 1; k <= 20; k++) {
    upper = Math.max(upper, h4[breakoutIndex - k].high);
    lower = Math.min(lower, h4[breakoutIndex - k].low);
  }

  const breakoutAtr = calculateATR(h4.slice(0, breakoutIndex + 1), 14);
  if (breakoutAtr <= 0) return null;

  const breakoutRange = breakout.high - breakout.low;
  if (breakoutRange <= 0) return null;

  const breakoutBody = Math.abs(breakout.close - breakout.open);
  if (breakoutRange < 1.2 * breakoutAtr) return null;
  if (breakoutBody / breakoutRange < 0.6) return null;

  const bullishBreakout =
    breakout.close > upper && breakout.close > breakout.open;
  const bearishBreakout =
    breakout.close < lower && breakout.close < breakout.open;

  if (!bullishBreakout && !bearishBreakout) return null;

  // Structure uses only candles preceding the breakout.
  // Each pivot requires two candles on its left and right.
  const structureCandles = h4.slice(0, breakoutIndex);
  const swingHighs: number[] = [];
  const swingLows: number[] = [];

  for (let i = 2; i < structureCandles.length - 2; i++) {
    const c = structureCandles[i];

    if (
      c.high > structureCandles[i - 1].high &&
      c.high > structureCandles[i - 2].high &&
      c.high > structureCandles[i + 1].high &&
      c.high > structureCandles[i + 2].high
    ) {
      swingHighs.push(c.high);
    }

    if (
      c.low < structureCandles[i - 1].low &&
      c.low < structureCandles[i - 2].low &&
      c.low < structureCandles[i + 1].low &&
      c.low < structureCandles[i + 2].low
    ) {
      swingLows.push(c.low);
    }
  }

  if (swingHighs.length < 2 || swingLows.length < 2) return null;

  const highs = swingHighs.slice(-2);
  const lows = swingLows.slice(-2);

  const bullishStructure = highs[1] > highs[0] && lows[1] > lows[0];
  const bearishStructure = highs[1] < highs[0] && lows[1] < lows[0];

  // Reject mixed or unclear structure.
  if (!bullishStructure && !bearishStructure) return null;

  if (bullishBreakout && !bullishStructure) return null;
  if (bearishBreakout && !bearishStructure) return null;

  // Next H4 candle must continue beyond both breakout close and boundary.
  if (bullishBreakout) {
    if (confirmation.close <= confirmation.open) return null;
    if (confirmation.close <= breakout.close) return null;
    if (confirmation.close <= upper) return null;
  } else {
    if (confirmation.close >= confirmation.open) return null;
    if (confirmation.close >= breakout.close) return null;
    if (confirmation.close >= lower) return null;
  }

  const atr = calculateATR(h4, 14);
  if (atr <= 0) return null;

  const direction: 1 | -1 = bullishBreakout ? 1 : -1;
  const entry = confirmation.close;
  const round3 = (v: number) => Math.round(v * 1000) / 1000;

  return {
    instrument: 'XAG/USD' as TradingInstrument,
    direction: direction === 1 ? 'bullish' : 'bearish',
    entry,
    stopLoss: round3(entry - direction * 1.5 * atr),
    takeProfit: round3(entry + direction * 4.5 * atr),
    atr,
    confidence: 65,
    setupType: GEM_SETUP_TYPES.XAG_DONCHIAN_STRUCTURE_CONFIRMATION,
    tradeType: 'swing',
    triggerCloseEpoch,
    pendingEntry: false,
    reason: `SHADOW TEST ONLY: H4 Donchian breakout with ${
      bullishStructure ? 'bullish HH/HL' : 'bearish LH/LL'
    } structure and next-candle continuation confirmation.`,
    parameters: [
      { label: 'Donchian', value: '20-candle breakout', weight: 1, maxWeight: 1, contributing: true },
      { label: 'Breakout quality', value: 'Range >= 1.2 ATR, body >= 60%', weight: 1, maxWeight: 1, contributing: true },
      { label: 'Market structure', value: bullishStructure ? 'Higher highs and higher lows' : 'Lower highs and lower lows', weight: 1, maxWeight: 1, contributing: true },
      { label: 'Confirmation', value: 'Next H4 candle continues beyond breakout close and boundary', weight: 1, maxWeight: 1, contributing: true },
      { label: 'Risk geometry', value: 'SL 1.5 ATR, TP 4.5 ATR, maximum hold 168h', weight: 1, maxWeight: 1, contributing: true },
    ],
  };
}

/**
 * Gem 8: USD/JPY Swing (H1 Z-score reversion with the H4 trend) — fallback when SMC
 * finds no USD/JPY setup, as the EUR/USD gem is for EUR/USD.
 * Setup: on the last closed H1 candle, the 20-bar Z-score is below -2.5 (long) or above
 *   +2.5 (short), RSI(14) is under 35 / over 65, and the last closed H4 candle is above /
 *   below its EMA50 (buy dips in an H4 uptrend, sell rallies in a downtrend).
 * Signal: on the first hourly run after that H1 candle closes, a market order at its close.
 * Risk: SL 1.0 ATR(14, H1), TP 1.0 ATR; out after 72h.
 * Backtest (zscore-per-pair-design.ts, year to 2026-10-07): 62 trades, 61% wins,
 *   +0.19R/trade, max drawdown 10.8R — but only +0.05R/trade over the six months it was
 *   not chosen on (forex-walk-forward.ts), swinging -0.54 / +0.16 / +0.73 by period.
 */
export function evaluateUsdJpyZScore(h1Candles: CandleData[], h4Candles: CandleData[], nowEpoch: number): SelectiveGemSetup | null {
  const h1 = closedOnly(h1Candles, H1_SECONDS, nowEpoch);
  const h4 = closedOnly(h4Candles, H4_SECONDS, nowEpoch);
  if (h1.length < 50 || h4.length < 60) return null;
  const c = h1[h1.length - 1];
  const closeEpoch = c.epoch + H1_SECONDS;
  if (closeEpoch <= nowEpoch - H1_SECONDS) return null;

  const closes = h1.map(x => x.close);
  const z = calculateZScore(closes, 20);
  if (z === null) return null;
  const rsi = calculateRSI(closes, 14);
  const e50 = calculateEMA(h4.map(x => x.close), 50);
  if (!e50.length) return null;
  const h4Close = h4[h4.length - 1].close, h4Ema = e50[e50.length - 1];
  const trend = h4Close > h4Ema ? 1 : h4Close < h4Ema ? -1 : 0;

  const dir: 1 | -1 | 0 = z < -2.5 && rsi < 35 && trend === 1 ? 1 : z > 2.5 && rsi > 65 && trend === -1 ? -1 : 0;
  if (!dir) return null;
  const atr = calculateATR(h1, 14);
  if (atr <= 0) return null;

  const round3 = (v: number) => Math.round(v * 1000) / 1000;
  const entry = c.close;
  const utc = (e: number) => new Date(e * 1000).toISOString().slice(5, 16).replace('T', ' ');
  return {
    instrument: 'USD/JPY',
    direction: dir === 1 ? 'bullish' : 'bearish',
    entry,
    stopLoss: round3(entry - dir * atr),
    takeProfit: round3(entry + dir * atr),
    atr,
    confidence: 65,
    setupType: GEM_SETUP_TYPES.USDJPY_ZSCORE,
    tradeType: 'swing',
    triggerCloseEpoch: closeEpoch,
    reason: `USD/JPY Z-Score Reversion: the H1 candle closed at ${utc(closeEpoch)} UTC ${dir === 1 ? 'below' : 'above'} its 20-bar mean (Z=${z.toFixed(2)}, RSI ${rsi.toFixed(1)}) with the H4 trend ${dir === 1 ? 'up' : 'down'}. Market entry at its close. Backtest +0.19R/trade, but near zero on unseen months; not yet proven live.`,
    parameters: [
      { label: 'Stretch', value: `Z-score(20) = ${z.toFixed(2)}`, weight: 1, maxWeight: 1, contributing: true },
      { label: 'RSI', value: `RSI(14) = ${rsi.toFixed(1)}`, weight: 1, maxWeight: 1, contributing: true },
      { label: 'H4 trend', value: `H4 close ${dir === 1 ? 'above' : 'below'} EMA(50)`, weight: 1, maxWeight: 1, contributing: true },
      { label: 'Risk Geometry', value: 'SL 1.0x ATR, TP 1.0x ATR (1:1), out after 72h', weight: 1, maxWeight: 1, contributing: true },
    ],
  };
}

/** Wilder smoothing from the first value (pandas ewm(alpha=1/n, adjust=False)), as in the Python test. */
function wilder(values: number[], n: number): number[] {
  const out: number[] = [];
  for (let i = 0; i < values.length; i++) out.push(i === 0 ? values[0] : out[i - 1] + (values[i] - out[i - 1]) / n);
  return out;
}

/**
 * Gem 9 (SHADOW): GBP/USD Swing (H1 z-score mean reversion in a quiet range) — forward-
 * tested in shadow mode as the fallback for hours when SMC finds no GBP/USD setup (admin
 * only, "do not trade"). The FX playbook's AUD/USD z-score rules, target mean + 1 sd.
 * Setup: on the last closed H1 candle the 20-bar z-score (population sd) closes back above
 *   -2 after closing below it on the candle before (long), or back below +2 (short); ADX(14)
 *   is under 20 and the 50 SMA is flat (moved less than 0.5 ATR(14) over 10 candles).
 * Signal: on the first hourly run after that candle closes, a market order at its close.
 * Risk: SL at the stretch extreme or 1.5 ATR, whichever is wider; TP at the 20-bar mean
 *   + 1 sd past it (mean - 1 sd for shorts); out after 10h. The playbook's z-score and ADX
 *   exits are not used (the outcome checker resolves SL / TP / time only).
 * Backtest (backtest/py/fx_playbook.py, fx_zscore_holdout.py, year to 2026-10-07, these
 *   exits): train +0.125R (45 trades), holdout +0.026R (26), thirds +0.07 / +0.02 / +0.16;
 *   27% of coin-flip runs match the holdout, so the edge is not proven.
 */
export function evaluateGbpUsdZScore(h1Candles: CandleData[], nowEpoch: number): SelectiveGemSetup | null {
  const h1 = closedOnly(h1Candles, H1_SECONDS, nowEpoch);
  const n = h1.length;
  if (n < 120) return null;
  const i = n - 1;
  const closeEpoch = h1[i].epoch + H1_SECONDS;
  if (closeEpoch <= nowEpoch - H1_SECONDS) return null;

  const close = h1.map(c => c.close);
  const meanSd = (k: number): [number, number] => {
    const w = close.slice(k - 19, k + 1);
    const m = w.reduce((s, v) => s + v, 0) / 20;
    return [m, Math.sqrt(w.reduce((s, v) => s + (v - m) ** 2, 0) / 20)];
  };
  const z = (k: number): number => {
    if (k < 19) return NaN;
    const [m, sd] = meanSd(k);
    return sd > 0 ? (close[k] - m) / sd : NaN;
  };
  const z0 = z(i), z1 = z(i - 1);
  const dir: 1 | -1 | 0 = z1 < -2 && z0 >= -2 ? 1 : z1 > 2 && z0 <= 2 ? -1 : 0;
  if (!dir) return null;

  const tr = h1.map((c, k) => k === 0 ? c.high - c.low
    : Math.max(c.high - c.low, Math.abs(c.high - h1[k - 1].close), Math.abs(c.low - h1[k - 1].close)));
  const atrS = wilder(tr, 14);
  const atr = atrS[i];
  const up = h1.map((c, k) => (k ? c.high - h1[k - 1].high : 0));
  const dn = h1.map((c, k) => (k ? h1[k - 1].low - c.low : 0));
  const pdmS = wilder(up.map((u, k) => (u > dn[k] && u > 0 ? u : 0)), 14);
  const ndmS = wilder(dn.map((d, k) => (d > up[k] && d > 0 ? d : 0)), 14);
  const dx = atrS.map((a, k) => {
    const p = (100 * pdmS[k]) / a, m = (100 * ndmS[k]) / a;
    return p + m > 0 ? (100 * Math.abs(p - m)) / (p + m) : 0;
  });
  const adx = wilder(dx, 14)[i];
  const sma50 = (k: number) => close.slice(k - 49, k + 1).reduce((s, v) => s + v, 0) / 50;
  const flat = Math.abs(sma50(i) - sma50(i - 10)) < 0.5 * atr;
  if (!(adx < 20) || !flat || !(atr > 0)) return null;

  // The stretch: the run of candles ending here where this or the previous z-score was past 2.
  let ext = dir === 1 ? Infinity : -Infinity;
  for (let k = i; k >= 1; k--) {
    const inRun = dir === 1 ? z(k - 1) < -2 || z(k) < -2 : z(k - 1) > 2 || z(k) > 2;
    if (!inRun) break;
    ext = dir === 1 ? Math.min(ext, h1[k].low) : Math.max(ext, h1[k].high);
  }
  const [mean, sd] = meanSd(i);
  const entry = close[i];
  const stop = dir === 1 ? Math.min(ext, entry - 1.5 * atr) : Math.max(ext, entry + 1.5 * atr);
  const target = mean + dir * sd;
  if (dir * (target - entry) <= 0) return null;

  const round5 = (v: number) => Math.round(v * 100000) / 100000;
  const utc = (e: number) => new Date(e * 1000).toISOString().slice(5, 16).replace('T', ' ');
  return {
    instrument: 'GBP/USD',
    direction: dir === 1 ? 'bullish' : 'bearish',
    entry,
    stopLoss: round5(stop),
    takeProfit: round5(target),
    atr,
    confidence: 65,
    setupType: GEM_SETUP_TYPES.GBPUSD_ZSCORE,
    tradeType: 'swing',
    triggerCloseEpoch: closeEpoch,
    reason: `SHADOW TEST — GBP/USD Z-Score Reversion: the H1 candle closed at ${utc(closeEpoch)} UTC with the 20-bar Z-score back ${dir === 1 ? 'above -2' : 'below +2'} (${z1.toFixed(2)} to ${z0.toFixed(2)}) in a quiet range (ADX ${adx.toFixed(1)}). Market entry at its close; target 1 sd past the mean. Backtest holdout +0.03R/trade. Forward test only; do not trade.`,
    parameters: [
      { label: 'Stretch', value: `Z-score(20) ${z1.toFixed(2)} to ${z0.toFixed(2)}`, weight: 1, maxWeight: 1, contributing: true },
      { label: 'Quiet range', value: `ADX(14) ${adx.toFixed(1)} under 20, 50 SMA flat`, weight: 1, maxWeight: 1, contributing: true },
      { label: 'Stop', value: 'wider of the stretch extreme and 1.5x ATR', weight: 1, maxWeight: 1, contributing: true },
      { label: 'Risk Geometry', value: `TP at the 20-bar mean ${dir === 1 ? '+' : '-'} 1 sd, out after 10h`, weight: 1, maxWeight: 1, contributing: true },
    ],
  };
}

/**
 * SHADOW — Gold (XAU/USD) Asian-range breakout, day trade. Forward-tested in shadow mode
 * (admin only, "do not trade").
 * Setup: the Asian range is today's 00:00-07:00 UTC M15 high/low (at least 20 candles).
 *   The first M15 candle opening 07:00-10:45 UTC that closes beyond it sets the direction.
 * Signal: on the first hourly run after that candle closes, a market order (the engine runs
 *   hourly, so the entry is at most 45 minutes after the breakout — tested that way).
 * Risk: SL at the range midpoint; TP 2R from the entry; out after 10h.
 * Backtest (backtest/py/day_study.py, year to 2026-10-07, hourly entry): 131 trades, 50% wins,
 *   +0.22R/trade, holdout +0.35R (54), luck 1.2% — but chosen after seeing the holdout and
 *   flat in the first third (+0.03R), so unproven.
 */

/**
 * SHADOW: XAU/USD Asian Breakout Variant B.
 * Asian range 00:00-07:00 UTC.
 * Range must be below 3 � H1 ATR sampled at 06:00 UTC.
 * First M15 breakout close between 07:00 and 17:00 UTC.
 * Entry at breakout close, SL at range midpoint, TP 2R, hold 10h.
 */
export function evaluateXauAsianBreakoutVariantB(
  m15Candles: CandleData[],
  h1Candles: CandleData[],
  nowEpoch: number,
): SelectiveGemSetup | null {
  const m15 = closedOnly(m15Candles, M15_SECONDS, nowEpoch);
  const h1 = closedOnly(h1Candles, H1_SECONDS, nowEpoch);

  const dayStart = Math.floor(nowEpoch / D1_SECONDS) * D1_SECONDS;
  const asiaEnd = dayStart + 7 * 3600;

  if (nowEpoch < asiaEnd) return null;

  const asia = m15.filter(c => c.epoch >= dayStart && c.epoch < asiaEnd);
  if (asia.length < 20) return null;

  const hi = Math.max(...asia.map(c => c.high));
  const lo = Math.min(...asia.map(c => c.low));
  const range = hi - lo;
  if (range <= 0) return null;

  const atrIndex = h1.findIndex(c => c.epoch === dayStart + 6 * 3600);
  if (atrIndex < 0) return null;

  const atrSeries = calculateResearchATRSeries(h1, 14);
  const atrAt0600 = atrSeries[atrIndex];

  if (!Number.isFinite(atrAt0600) || atrAt0600 <= 0) return null;
  if (range >= 3 * atrAt0600) return null;

  const breakoutWindow = m15.filter(
    c => c.epoch >= asiaEnd && c.epoch < dayStart + 17 * 3600,
  );

  const breakout = breakoutWindow.find(c => c.close > hi || c.close < lo);
  if (!breakout) return null;

  const triggerCloseEpoch = breakout.epoch + M15_SECONDS;
  if (triggerCloseEpoch <= nowEpoch - H1_SECONDS) return null;

  const direction: 1 | -1 = breakout.close > hi ? 1 : -1;
  const entry = breakout.close;
  const stopLoss = (hi + lo) / 2;
  const risk = Math.abs(entry - stopLoss);

  if (risk <= 0 || direction * (entry - stopLoss) <= 0) return null;

  const round2 = (v: number) => Math.round(v * 100) / 100;
  const utc = (e: number) => new Date(e * 1000).toISOString().slice(11, 16);

  return {
    instrument: 'XAU/USD',
    direction: direction === 1 ? 'bullish' : 'bearish',
    entry,
    stopLoss: round2(stopLoss),
    takeProfit: round2(entry + direction * 2 * risk),
    atr: atrAt0600,
    confidence: 65,
    setupType: GEM_SETUP_TYPES.XAU_ASIA_BREAKOUT_VARIANT_B,
    tradeType: 'day',
    triggerCloseEpoch,
    reason: `SHADOW TEST: XAU Asian Breakout Variant B. M15 breakout at ${utc(triggerCloseEpoch)} UTC. Asian range ${lo.toFixed(2)}-${hi.toFixed(2)}, H1 ATR ${atrAt0600.toFixed(2)}. SL midpoint, TP 2R, maximum hold 10 hours. Do not trade.`,
    parameters: [
      { label: 'Asian range', value: `${lo.toFixed(2)}-${hi.toFixed(2)}`, weight: 1, maxWeight: 1, contributing: true },
      { label: 'Volatility filter', value: `${range.toFixed(2)} < 3 � ${atrAt0600.toFixed(2)}`, weight: 1, maxWeight: 1, contributing: true },
      { label: 'Breakout', value: `${direction === 1 ? 'Bullish' : 'Bearish'} M15 close at ${utc(triggerCloseEpoch)} UTC`, weight: 1, maxWeight: 1, contributing: true },
      { label: 'Risk geometry', value: 'SL midpoint, TP 2R, maximum hold 10h', weight: 1, maxWeight: 1, contributing: true },
    ],
  };
}
export function evaluateXauAsianBreakout(m15Candles: CandleData[], nowEpoch: number): SelectiveGemSetup | null {
  const m15 = closedOnly(m15Candles, M15_SECONDS, nowEpoch);
  if (!m15.length) return null;
  const dayStart = Math.floor(nowEpoch / D1_SECONDS) * D1_SECONDS;
  const today = m15.filter(c => c.epoch >= dayStart);
  const asia = today.filter(c => c.epoch < dayStart + 7 * 3600);
  if (asia.length < 20) return null;
  const hi = Math.max(...asia.map(c => c.high)), lo = Math.min(...asia.map(c => c.low));
  const window = today.filter(c => c.epoch >= dayStart + 7 * 3600 && c.epoch < dayStart + 11 * 3600);
  const brk = window.find(c => c.close > hi || c.close < lo);
  if (!brk) return null;
  const closeEpoch = brk.epoch + M15_SECONDS;
  if (closeEpoch <= nowEpoch - H1_SECONDS) return null;   // only on the first run after it closes
  const dir: 1 | -1 = brk.close > hi ? 1 : -1;

  const entry = m15[m15.length - 1].close;
  const mid = (hi + lo) / 2;
  if (dir * (entry - mid) <= 0) return null;
  const round2 = (v: number) => Math.round(v * 100) / 100;
  const utc = (e: number) => new Date(e * 1000).toISOString().slice(11, 16);
  return {
    instrument: 'XAU/USD',
    direction: dir === 1 ? 'bullish' : 'bearish',
    entry,
    stopLoss: round2(mid),
    takeProfit: round2(entry + dir * 2 * Math.abs(entry - mid)),
    atr: hi - lo,
    confidence: 65,
    setupType: GEM_SETUP_TYPES.XAU_ASIA_BREAKOUT,
    tradeType: 'day',
    triggerCloseEpoch: closeEpoch,
    reason: `SHADOW TEST — Gold Asian Breakout: the M15 candle closed at ${utc(closeEpoch)} UTC ${dir === 1 ? 'above' : 'below'} the 00:00-07:00 UTC range ${lo.toFixed(2)}-${hi.toFixed(2)}. Market entry; stop at the range midpoint ${mid.toFixed(2)}, target 2R, out after 10h. Forward test only; do not trade.`,
    parameters: [
      { label: 'Asian range', value: `${lo.toFixed(2)}-${hi.toFixed(2)} (00:00-07:00 UTC)`, weight: 1, maxWeight: 1, contributing: true },
      { label: 'Breakout', value: `first M15 close ${dir === 1 ? 'above' : 'below'} it, ${utc(closeEpoch)} UTC`, weight: 1, maxWeight: 1, contributing: true },
      { label: 'Risk Geometry', value: 'SL range midpoint, TP 2R, out after 10h', weight: 1, maxWeight: 1, contributing: true },
    ],
  };
}

/**
 * SHADOW — Gold (XAU/USD) H4 Donchian body breakout, swing trade (admin only, "do not trade").
 * Silver's rule with a stricter body filter.
 * Setup: the last closed H4 candle has range >= 1.2 ATR(14, H4) and a body >= 70% of it,
 *   and closes beyond the high (long, green) or low (short, red) of the 20 candles before it.
 * Signal: on the first hourly run after it closes, a market order at its close.
 * Risk: SL 1.5 ATR, TP 3R (4.5 ATR); out after 168h.
 * Backtest (research-agent.ts): 38 trades, 47.4% wins, +0.723R/trade, holdout +0.957R,
 *   max drawdown 3R; 0.5% of random-walk years did as well. A backtest, not proof.
 */
export function evaluateXauDonchian(h4Candles: CandleData[], nowEpoch: number): SelectiveGemSetup | null {
  const h4 = closedOnly(h4Candles, H4_SECONDS, nowEpoch);
  if (h4.length < 53) return null;
  const i = h4.length - 1;
  const c = h4[i];
  const closeEpoch = c.epoch + H4_SECONDS;
  if (closeEpoch <= nowEpoch - H1_SECONDS) return null;

  const atr = calculateATR(h4, 14);
  if (atr <= 0) return null;
  const range = c.high - c.low, body = Math.abs(c.close - c.open);
  if (range < 1.2 * atr || body / range < 0.7) return null;
  let hi = -Infinity, lo = Infinity;
  for (let k = 1; k <= 20; k++) { hi = Math.max(hi, h4[i - k].high); lo = Math.min(lo, h4[i - k].low); }
  const dir: 1 | -1 | 0 = c.close > hi && c.close > c.open ? 1 : c.close < lo && c.close < c.open ? -1 : 0;
  if (!dir) return null;

  const round2 = (v: number) => Math.round(v * 100) / 100;
  const entry = c.close;
  const utc = (e: number) => new Date(e * 1000).toISOString().slice(5, 16).replace('T', ' ');
  const side = dir === 1 ? 'high' : 'low';
  const pct = Math.round((body / range) * 100);
  const level = (dir === 1 ? hi : lo).toFixed(2);
  return {
    instrument: 'XAU/USD' as TradingInstrument,
    direction: dir === 1 ? 'bullish' : 'bearish',
    entry,
    stopLoss: round2(entry - dir * 1.5 * atr),
    takeProfit: round2(entry + dir * 4.5 * atr),
    atr,
    confidence: 65,
    setupType: GEM_SETUP_TYPES.XAU_DONCHIAN,
    tradeType: 'swing',
    triggerCloseEpoch: closeEpoch,
    reason: 'SHADOW TEST — Gold Donchian Breakout: the H4 candle closed at ' + utc(closeEpoch) + ' UTC with a ' + pct + '% body beyond the 20-candle ' + side + ' ' + level + '. Market entry at its close; stop 1.5 ATR, target 3R, out after 7 days. Forward test only; do not trade.',
    parameters: [
      { label: 'Signal candle', value: 'H4 closed ' + utc(closeEpoch) + ' UTC', weight: 1, maxWeight: 1, contributing: true },
      { label: 'Breakout candle', value: 'range ' + (range / atr).toFixed(2) + 'x ATR, body ' + pct + '%', weight: 1, maxWeight: 1, contributing: true },
      { label: 'Breakout', value: 'close beyond the 20-candle ' + side + ' ' + level, weight: 1, maxWeight: 1, contributing: true },
      { label: 'Risk Geometry', value: 'SL 1.5x ATR, TP 4.5x ATR (3:1 R:R), out after 7 days', weight: 1, maxWeight: 1, contributing: true },
    ],
  };
}

/**
 * SHADOW — V75 H1 inside-bar breakout, day trade (admin only, "do not trade").
 * Setup: the previous H1 candle sits inside the one before it (the mother bar); the last
 *   closed H1 candle closes beyond the mother bar's high (long) or low (short).
 * Signal: on the first hourly run after it closes, a market order at its close.
 * Risk: SL at the mother bar's far side; TP 2R; out after 12h.
 * Backtest (backtest/py/day_study.py, year to 2026-10-07): 266 trades, +0.12R/trade, holdout
 *   +0.10R (100), luck 1.3% over the year — chosen after seeing the holdout, so unproven.
 */
export function evaluateV75InsideBarH1(h1Candles: CandleData[], nowEpoch: number): SelectiveGemSetup | null {
  const h1 = closedOnly(h1Candles, H1_SECONDS, nowEpoch);
  if (h1.length < 3) return null;
  const c = h1[h1.length - 1], inner = h1[h1.length - 2], mother = h1[h1.length - 3];
  const closeEpoch = c.epoch + H1_SECONDS;
  if (closeEpoch <= nowEpoch - H1_SECONDS) return null;
  if (!(inner.high <= mother.high && inner.low >= mother.low)) return null;
  const dir: 1 | -1 | 0 = c.close > mother.high ? 1 : c.close < mother.low ? -1 : 0;
  if (!dir) return null;
  const entry = c.close;
  const stop = dir === 1 ? mother.low : mother.high;
  const round2 = (v: number) => Math.round(v * 100) / 100;
  const utc = (e: number) => new Date(e * 1000).toISOString().slice(5, 16).replace('T', ' ');
  return {
    instrument: 'V75',
    direction: dir === 1 ? 'bullish' : 'bearish',
    entry,
    stopLoss: stop,
    takeProfit: round2(entry + dir * 2 * Math.abs(entry - stop)),
    atr: mother.high - mother.low,
    confidence: 65,
    setupType: GEM_SETUP_TYPES.V75_INSIDE_H1,
    tradeType: 'day',
    triggerCloseEpoch: closeEpoch,
    reason: `SHADOW TEST — V75 H1 Inside-Bar Breakout: the H1 candle closed at ${utc(closeEpoch)} UTC ${dir === 1 ? 'above' : 'below'} the mother bar ${mother.low.toFixed(2)}-${mother.high.toFixed(2)}. Market entry; stop at its far side, target 2R, out after 12h. Forward test only; do not trade.`,
    parameters: [
      { label: 'Inside bar', value: `H1 candle inside the mother bar ${mother.low.toFixed(2)}-${mother.high.toFixed(2)}`, weight: 1, maxWeight: 1, contributing: true },
      { label: 'Breakout', value: `H1 close ${dir === 1 ? 'above' : 'below'} the mother bar, ${utc(closeEpoch)} UTC`, weight: 1, maxWeight: 1, contributing: true },
      { label: 'Risk Geometry', value: 'SL mother bar far side, TP 2R, out after 12h', weight: 1, maxWeight: 1, contributing: true },
    ],
  };
}
