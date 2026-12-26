/**
 * Strategy health and market regime — what Yaw reports each day.
 *
 * Benchmarks are each live strategy's one-year backtest (data.json, costs on,
 * one trade at a time), measured with the same research runners the parity checks
 * use: average R, its standard deviation, the worst losing streak, and the average
 * R by volatility regime at entry (H1 ATR percentile: quiet < 25 <= normal < 75 <= wild).
 *
 * A strategy's live average R is judged against a 95% band around its backtest
 * average: expected ± 2 × sd / √n. The band is wide while trades are few, so a
 * verdict below 30 trades only fires on a result that is bad even for a small sample.
 *
 * Runtime-neutral: no imports (runs in both Vite and Deno).
 */

export interface Benchmark {
  label: string;
  /** Live since (UTC ISO); trades before it ran on older rules. */
  liveSince: string;
  avgR: number;
  sdR: number;
  winRate: number;
  worstLosingStreak: number;
  /** Backtest trades per year, for context. */
  tradesPerYear: number;
  byRegime: Record<Regime, { n: number; avgR: number }>;
}

export type Regime = 'quiet' | 'normal' | 'wild';

export const BENCHMARKS: Record<string, Benchmark> = {
  gem_v75_insidebar: {
    label: 'V75 inside-bar', liveSince: '2026-10-15T21:00:00Z', avgR: 0.476, sdR: 1.431, winRate: 52.1, worstLosingStreak: 5, tradesPerYear: 96,
    byRegime: { quiet: { n: 22, avgR: 0.612 }, normal: { n: 44, avgR: 0.121 }, wild: { n: 30, avgR: 0.898 } },
  },
  gem_v10_star: {
    label: 'V10 Star', liveSince: '2026-10-23T22:00:00Z', avgR: 0.409, sdR: 1.499, winRate: 47.7, worstLosingStreak: 3, tradesPerYear: 44,
    byRegime: { quiet: { n: 8, avgR: -0.625 }, normal: { n: 20, avgR: 1.25 }, wild: { n: 16, avgR: -0.124 } },
  },
  // Silver and US100 ran in shadow mode from 2026-10-26 and went live on 2026-10-31; both count.
  gem_xag_donchian: {
    label: 'Silver Donchian', liveSince: '2026-10-26T12:00:00Z', avgR: 0.587, sdR: 1.899, winRate: 45.3, worstLosingStreak: 3, tradesPerYear: 53,
    byRegime: { quiet: { n: 8, avgR: 0.99 }, normal: { n: 21, avgR: 0.501 }, wild: { n: 24, avgR: 0.528 } },
  },
  smc_choch_fvg_us100: {
    label: 'US100 SMC', liveSince: '2026-10-26T12:00:00Z', avgR: 0.91, sdR: 1.619, winRate: 66.7, worstLosingStreak: 1, tradesPerYear: 12,
    byRegime: { quiet: { n: 5, avgR: 1.194 }, normal: { n: 5, avgR: 0.794 }, wild: { n: 2, avgR: 0.493 } },
  },
  gem_boom1000_donchian: {
    label: 'BOOM1000 Donchian', liveSince: '2026-10-23T22:00:00Z', avgR: 0.559, sdR: 1.934, winRate: 39.6, worstLosingStreak: 5, tradesPerYear: 48,
    byRegime: { quiet: { n: 14, avgR: 0.427 }, normal: { n: 12, avgR: 0.998 }, wild: { n: 22, avgR: 0.403 } },
  },
  smc_choch_fvg: {
    label: 'SMC (6 pairs)', liveSince: '2026-10-11T13:00:00Z', avgR: 0.392, sdR: 1.509, winRate: 49.2, worstLosingStreak: 6, tradesPerYear: 59,
    byRegime: { quiet: { n: 14, avgR: 0.206 }, normal: { n: 35, avgR: 0.441 }, wild: { n: 10, avgR: 0.484 } },
  },
  // Shadow: forward test only, signals to the admin marked "do not trade".
  gem_xau_asia_breakout: {
    label: 'Gold Asian breakout (shadow)', liveSince: '2026-11-01T00:00:00Z', avgR: 0.215, sdR: 1.216, winRate: 49.6, worstLosingStreak: 6, tradesPerYear: 131,
    byRegime: { quiet: { n: 66, avgR: 0.168 }, normal: { n: 47, avgR: 0.221 }, wild: { n: 18, avgR: 0.371 } },
  },
  gem_v75_inside_h1: {
    label: 'V75 H1 inside-bar (shadow)', liveSince: '2026-11-01T00:00:00Z', avgR: 0.114, sdR: 1.187, winRate: 47.4, worstLosingStreak: 8, tradesPerYear: 266,
    byRegime: { quiet: { n: 70, avgR: 0.214 }, normal: { n: 117, avgR: 0.035 }, wild: { n: 79, avgR: 0.144 } },
  },
  // Gold Donchian: shadow since 2026-12-06. Average R, win rate and trades are from the research run;
  // sdR is estimated from the win rate at 3R / -1R and the worst losing streak from the 3R max drawdown.
  // Replace both with the research runner's exact figures when you have them.
  gem_xau_donchian: {
    label: 'Gold Donchian (shadow)', liveSince: '2026-12-06T00:00:00Z', avgR: 0.723, sdR: 2.0, winRate: 47.4, worstLosingStreak: 3, tradesPerYear: 38,
    byRegime: { quiet: { n: 0, avgR: 0 }, normal: { n: 0, avgR: 0 }, wild: { n: 0, avgR: 0 } },
  },
  gem_gbpusd_zscore: {
    label: 'GBP/USD Z-score (shadow)', liveSince: '2026-10-31T00:00:00Z', avgR: 0.081, sdR: 1.03, winRate: 54.9, worstLosingStreak: 4, tradesPerYear: 71,
    byRegime: { quiet: { n: 19, avgR: -0.055 }, normal: { n: 38, avgR: 0.008 }, wild: { n: 14, avgR: 0.463 } },
  },
  gem_usdjpy_zscore: {
    label: 'USD/JPY Z-score', liveSince: '2026-10-27T12:00:00Z', avgR: 0.169, sdR: 0.988, winRate: 60, worstLosingStreak: 7, tradesPerYear: 60,
    byRegime: { quiet: { n: 8, avgR: -0.296 }, normal: { n: 30, avgR: 0.3 }, wild: { n: 22, avgR: 0.159 } },
  },
  gem_eurusd_zscore: {
    label: 'EUR/USD Z-score (shadow)', liveSince: '2026-10-17T08:00:00Z', avgR: 0.126, sdR: 1.335, winRate: 45.7, worstLosingStreak: 3, tradesPerYear: 35,
    byRegime: { quiet: { n: 6, avgR: -0.209 }, normal: { n: 12, avgR: -0.447 }, wild: { n: 17, avgR: 0.649 } },
  },
};

/** Which strategies trade each live instrument, for the regime notes. */
export const STRATEGIES_BY_INSTRUMENT: Record<string, string[]> = {
  V75: ['gem_v75_insidebar'],
  V10: ['gem_v10_star'],
  BOOM1000: ['gem_boom1000_donchian'],
  'EUR/USD': ['smc_choch_fvg'],
  'GBP/USD': ['smc_choch_fvg'], 'USD/JPY': ['smc_choch_fvg', 'gem_usdjpy_zscore'], 'AUD/USD': ['smc_choch_fvg'],
  'GBP/JPY': ['smc_choch_fvg'], 'XAU/USD': ['smc_choch_fvg'],
  'XAG/USD': ['gem_xag_donchian'], US100: ['smc_choch_fvg_us100'],
};

/** Deriv's stated annual volatility for the indices (V10 = 10%, ...). */
export const STATED_VOLATILITY: Record<string, number> = { V10: 0.10, V75: 0.75 };

export const MIN_TRADES_FOR_VERDICT = 30;

export type HealthStatus = 'OK' | 'OK (too early)' | 'WATCH' | 'FAILING' | 'NO TRADES';

export interface Health {
  setupType: string;
  label: string;
  n: number;
  liveAvgR: number | null;
  expected: number;
  lower: number | null;
  upper: number | null;
  status: HealthStatus;
  /** Current run of losses, newest trades last in the input. */
  currentLosingStreak: number;
  worstLosingStreak: number;
  streakBeyondBacktest: boolean;
}

/** `rs`: R of the strategy's closed live trades, oldest first. */
export function healthOf(setupType: string, rs: number[]): Health {
  const b = BENCHMARKS[setupType];
  const n = rs.length;
  let streak = 0;
  for (let k = n - 1; k >= 0 && rs[k] <= 0; k--) streak++;
  const base = { setupType, label: b.label, n, expected: b.avgR, currentLosingStreak: streak, worstLosingStreak: b.worstLosingStreak, streakBeyondBacktest: streak > b.worstLosingStreak };
  if (!n) return { ...base, liveAvgR: null, lower: null, upper: null, status: 'NO TRADES' };
  const avg = rs.reduce((x, y) => x + y, 0) / n;
  const half = (2 * b.sdR) / Math.sqrt(n);
  const lower = b.avgR - half, upper = b.avgR + half;
  const status: HealthStatus = avg < lower ? 'FAILING'
    : n < MIN_TRADES_FOR_VERDICT ? 'OK (too early)'
    : avg < b.avgR ? 'WATCH' : 'OK';
  return { ...base, liveAvgR: avg, lower, upper, status };
}

export const regimeOf = (percentile: number): Regime => (percentile >= 75 ? 'wild' : percentile < 25 ? 'quiet' : 'normal');

/** ATR(14) percentile (0-100) of each H1 bar against its trailing 200 readings, as the engine measures it. */
export function atrPercentiles(h1: { high: number; low: number; close: number }[]): number[] {
  const atr: number[] = new Array(h1.length).fill(NaN);
  const tr: number[] = [0];
  let sum = 0;
  for (let i = 1; i < h1.length; i++) {
    const pc = h1[i - 1].close;
    tr.push(Math.max(h1[i].high - h1[i].low, Math.abs(h1[i].high - pc), Math.abs(h1[i].low - pc)));
    sum += tr[i];
    if (i > 14) sum -= tr[i - 14];
    if (i >= 14) atr[i] = sum / 14;
  }
  return atr.map((a, i) => {
    if (Number.isNaN(a) || i < 214) return NaN;
    const window = atr.slice(i - 200, i);
    return (window.filter(x => x <= a).length / window.length) * 100;
  });
}

/** Annualised realised volatility from H1 log returns. */
export function realisedVolatility(closes: number[]): number | null {
  if (closes.length < 25) return null;
  const r = closes.slice(1).map((c, i) => Math.log(c / closes[i]));
  const m = r.reduce((x, y) => x + y, 0) / r.length;
  const sd = Math.sqrt(r.reduce((x, y) => x + (y - m) ** 2, 0) / (r.length - 1));
  return sd * Math.sqrt(24 * 365);
}
