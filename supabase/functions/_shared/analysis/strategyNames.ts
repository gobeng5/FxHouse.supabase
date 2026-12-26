/**
 * Display names for strategies (setup_type) and how each one enters, for Telegram
 * alerts and the app — one table so the engine, the app and every alert agree.
 *
 * Runtime-neutral: no imports (runs in both Vite and Deno).
 */

const NAMES: Record<string, string> = {
  smc_choch_fvg: 'SMC CHoCH + FVG',
  gem_v75_insidebar: 'V75 Inside-Bar Breakout',
  gem_v10_donchian: 'V10 Donchian Breakout',
  gem_v10_star: 'V10 Star Reversal',
  gem_boom1000_donchian: 'BOOM1000 Donchian Breakout',
  gem_xag_donchian: 'Silver Donchian Breakout',
  gem_xag_donchian_structure_confirmation: 'Silver Donchian Structure + Confirmation',
  smc_choch_fvg_us100: 'US100 SMC CHoCH + FVG',
  gem_eurusd_zscore: 'EUR/USD Z-Score Reversion (shadow)',
  gem_usdjpy_zscore: 'USD/JPY Z-Score Reversion',
  gem_gbpusd_zscore: 'GBP/USD Z-Score Reversion (shadow)',
  gem_xau_asia_breakout: 'Gold Asian Breakout (shadow)',
  gem_v75_inside_h1: 'V75 H1 Inside-Bar Breakout (shadow)',
  gem_xau_donchian: 'Gold Donchian Breakout (shadow)',
  gem_gbpjpy_momentum: 'GBP/JPY Momentum',
  gem_boom1000_momentum: 'BOOM1000 Momentum',
  trend_continuation: 'Trend Continuation',
  reversal: 'Reversal',
  breakout: 'Breakout',
  range: 'Range',
};

const ORDER: Record<string, string> = {
  smc_choch_fvg: 'limit order',
  gem_v75_insidebar: 'pending order',
  gem_v10_donchian: 'market order',
  gem_v10_star: 'market order',
  gem_boom1000_donchian: 'market order',
  gem_xag_donchian: 'market order',
  gem_xag_donchian_structure_confirmation: 'market order',
  smc_choch_fvg_us100: 'limit order',
  gem_eurusd_zscore: 'market order',
  gem_usdjpy_zscore: 'market order',
  gem_gbpusd_zscore: 'market order',
  gem_xau_asia_breakout: 'market order',
  gem_v75_inside_h1: 'market order',
  gem_xau_donchian: 'market order',
  gem_gbpjpy_momentum: 'market order',
  gem_boom1000_momentum: 'market order',
};

/** "V75 Inside-Bar Breakout"; unknown types are title-cased from the slug. */
export const strategyName = (setupType: string | null | undefined): string =>
  (setupType && NAMES[setupType]) ??
  String(setupType ?? 'Signal').replace(/^gem_/, '').split('_').map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');

/** "V75 Inside-Bar Breakout (pending order)". */
export const strategyLabel = (setupType: string | null | undefined): string =>
  setupType && ORDER[setupType] ? `${strategyName(setupType)} (${ORDER[setupType]})` : strategyName(setupType);

/** Alert header, e.g. "FxHouse · Day trade". */
export const alertHeader = (tradeType: string | null | undefined): string =>
  `FxHouse · ${tradeType === 'day' ? 'Day trade' : 'Swing trade'}`;
