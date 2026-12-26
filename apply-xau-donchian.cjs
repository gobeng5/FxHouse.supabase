const fs = require('fs');
const A = 'supabase/functions/_shared/analysis/';

const FN = `/**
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

`;

const V75_DOC = `/**
 * SHADOW — V75 H1 inside-bar breakout, day trade`;

const BENCH = `  // Gold Donchian: shadow since 2026-12-06. Average R, win rate and trades are from the research run;
  // sdR is estimated from the win rate at 3R / -1R and the worst losing streak from the 3R max drawdown.
  // Replace both with the research runner's exact figures when you have them.
  gem_xau_donchian: {
    label: 'Gold Donchian (shadow)', liveSince: '2026-12-06T00:00:00Z', avgR: 0.723, sdR: 2.0, winRate: 47.4, worstLosingStreak: 3, tradesPerYear: 38,
    byRegime: { quiet: { n: 0, avgR: 0 }, normal: { n: 0, avgR: 0 }, wild: { n: 0, avgR: 0 } },
  },
`;

const edits = {
  [A + 'selectiveGems.ts']: [
    [`  V75_INSIDE_H1: 'gem_v75_inside_h1',\n} as const;`, `  V75_INSIDE_H1: 'gem_v75_inside_h1',\n  XAU_DONCHIAN: 'gem_xau_donchian',\n} as const;`],
    [V75_DOC, FN + V75_DOC],
  ],
  [A + 'smcChochFvg.ts']: [
    [`GEM_SETUP_TYPES.XAU_ASIA_BREAKOUT, GEM_SETUP_TYPES.V75_INSIDE_H1,\n];`, `GEM_SETUP_TYPES.XAU_ASIA_BREAKOUT, GEM_SETUP_TYPES.V75_INSIDE_H1, GEM_SETUP_TYPES.XAU_DONCHIAN,\n];`],
  ],
  [A + 'holdLimits.ts']: [
    [`  gem_v75_inside_h1: 12,      // shadow; backtest/py/day_study.py\n`, `  gem_v75_inside_h1: 12,      // shadow; backtest/py/day_study.py\n  gem_xau_donchian: 168,      // shadow; backtest/research-agent.ts (H4 rules, 7 days)\n`],
  ],
  [A + 'strategyNames.ts']: [
    [`  gem_v75_inside_h1: 'V75 H1 Inside-Bar Breakout (shadow)',\n`, `  gem_v75_inside_h1: 'V75 H1 Inside-Bar Breakout (shadow)',\n  gem_xau_donchian: 'Gold Donchian Breakout (shadow)',\n`],
    [`  gem_v75_inside_h1: 'market order',\n`, `  gem_v75_inside_h1: 'market order',\n  gem_xau_donchian: 'market order',\n`],
  ],
  [A + 'strategyHealth.ts']: [
    [`  gem_gbpusd_zscore: {\n`, BENCH + `  gem_gbpusd_zscore: {\n`],
  ],
  'supabase/functions/signal-engine/index.ts': [
    [`  evaluateXauAsianBreakout,\n`, `  evaluateXauAsianBreakout,\n  evaluateXauDonchian,\n`],
    [`    evaluate: (_h4, h1, now) => { const g = evaluateV75InsideBarH1(h1, now); return g ? generateSelectiveGemSignal(g, h1, now) : null; },\n  },\n];`,
     `    evaluate: (_h4, h1, now) => { const g = evaluateV75InsideBarH1(h1, now); return g ? generateSelectiveGemSignal(g, h1, now) : null; },\n  },\n  {\n    // Swing trade: H4 Donchian body breakout (body >= 70%), market order, SL 1.5 ATR, TP 3R, out after 168h.\n    instrument: 'XAU/USD',\n    evaluate: (h4, h1, now) => { const g = evaluateXauDonchian(h4, now); return g ? generateSelectiveGemSignal(g, h1, now) : null; },\n  },\n];`],
    [`        .eq('shadow', true)\n        .or(`, `        .eq('shadow', true)\n        .eq('setup_type', signal.setup_type)\n        .or(`],
    [`// Once per trigger candle, and one open shadow trade per instrument.`, `// Once per trigger candle, and one open shadow trade per instrument and strategy.`],
  ],
};

let failed = false;

for (const [file, pairs] of Object.entries(edits)) {
  if (!fs.existsSync(file)) {
    console.log('MISSING FILE (run from repo root): ' + file);
    failed = true;
    continue;
  }

  let s = fs.readFileSync(file, 'utf8');
  const crlf = s.includes('\r\n');
  if (crlf) s = s.replace(/\r\n/g, '\n');

  let changed = 0;

  for (const [from, to] of pairs) {
    const n = s.split(from).length - 1;
    const done = to === '' ? n === 0 : s.includes(to);

    if (n === 0 && done) {
      console.log('  already applied: ' + file);
    } else if (n === 1 && to !== '' && to.includes(from) && done) {
      console.log('  already applied: ' + file);
    } else if (n === 1) {
      s = s.replace(from, () => to);
      changed++;
    } else {
      console.log('  SKIPPED (found ' + n + ' matches) in ' + file + ': ' + from.slice(0, 50).trim());
      failed = true;
    }
  }

  if (changed) {
    fs.writeFileSync(file, crlf ? s.replace(/\n/g, '\r\n') : s);
  }

  console.log((changed ? 'edited ' : 'unchanged ') + file +
    (changed ? ' (' + changed + ' change' + (changed > 1 ? 's' : '') + ')' : ''));
}

console.log(failed ? '\nSome edits were skipped - see above.' : '\nDone. Now review the changes before deployment.');
