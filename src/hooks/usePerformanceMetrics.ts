import { useState, useEffect, useCallback, useMemo } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/hooks/useAuth';

interface InstrumentMetrics {
  totalSignals: number;
  resolvedTrades: number;
  won: number;
  lost: number;
  breakeven: number;
  pending: number;
  cancelled: number;
  winRate: number;
  avgR: number;
  totalR: number;
  rMeasuredTrades: number;
  performanceWarning: boolean;
}

export interface PerformanceMetrics {
  totalTrades: number;
  winRate: number;
  profitFactor: number;
  averageR: number;
  maxDrawdownR: number;
  totalRMultiple: number;
  pendingTrades: number;
  cancelledTrades: number;
  breakevenTrades: number;
  rMeasuredTrades: number;
  rMissingTrades: number;
  archiveAvailable: boolean;
  byInstrument: Record<string, InstrumentMetrics>;
  equityCurve: { date: string; cumulativeR: number }[];
  recentSignals: any[];
}

const PAGE_SIZE = 1000;

const fetchAllSignals = async (table: string, userId: string) => {
  const rows: any[] = [];
  let offset = 0;

  while (true) {
    const { data, error } = await (supabase.from(table as any) as any)
      .select('*')
      .eq('user_id', userId)
      .eq('shadow', false)
      .order('generated_at', { ascending: true })
      .range(offset, offset + PAGE_SIZE - 1);

    if (error) throw error;

    const page = data || [];
    rows.push(...page);

    if (page.length < PAGE_SIZE) break;
    offset += PAGE_SIZE;
  }

  return rows;
};

const getValidR = (signal: any): number | null => {
  if (signal.r_multiple === null || signal.r_multiple === undefined) return null;

  const value = Number(signal.r_multiple);
  return Number.isFinite(value) ? value : null;
};

const isResolved = (signal: any) =>
  signal.outcome === 'won' ||
  signal.outcome === 'lost' ||
  signal.outcome === 'breakeven';

export const usePerformanceMetrics = () => {
  const { user } = useAuth();
  const [signals, setSignals] = useState<any[]>([]);
  const [archiveAvailable, setArchiveAvailable] = useState(true);
  const [loading, setLoading] = useState(true);

  const fetchSignals = useCallback(async () => {
    if (!user) {
      setSignals([]);
      setArchiveAvailable(true);
      setLoading(false);
      return;
    }

    setLoading(true);

    try {
      const activeSignals = await fetchAllSignals('generated_signals', user.id);

      let archivedSignals: any[] = [];
      let archiveReadable = true;

      try {
        archivedSignals = await fetchAllSignals('generated_signals_archive', user.id);
      } catch (archiveError) {
        archiveReadable = false;
        console.warn(
          'Archived performance records are unavailable. Check the archive SELECT policy.',
          archiveError
        );
      }

      const uniqueSignals = new Map<string, any>();

      [...activeSignals, ...archivedSignals].forEach(signal => {
        uniqueSignals.set(signal.id, signal);
      });

      setSignals(Array.from(uniqueSignals.values()));
      setArchiveAvailable(archiveReadable);
    } catch (error) {
      console.error('Error fetching performance data:', error);
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    fetchSignals();
  }, [fetchSignals]);

  const metrics: PerformanceMetrics = useMemo(() => {
    const resolved = signals.filter(isResolved);
    const won = resolved.filter(signal => signal.outcome === 'won');
    const lost = resolved.filter(signal => signal.outcome === 'lost');
    const breakeven = resolved.filter(signal => signal.outcome === 'breakeven');

    const decisiveTrades = won.length + lost.length;
    const winRate = decisiveTrades > 0 ? (won.length / decisiveTrades) * 100 : 0;

    const measuredTrades = resolved
      .map(signal => ({ signal, r: getValidR(signal) }))
      .filter((item): item is { signal: any; r: number } => item.r !== null);

    const totalWinR = measuredTrades.reduce(
      (sum, item) => sum + Math.max(item.r, 0), 0
    );

    const totalLossR = measuredTrades.reduce(
      (sum, item) => sum + Math.abs(Math.min(item.r, 0)), 0
    );

    const totalR = measuredTrades.reduce((sum, item) => sum + item.r, 0);
    const averageR = measuredTrades.length > 0 ? totalR / measuredTrades.length : 0;

    const profitFactor = totalLossR > 0
      ? totalWinR / totalLossR
      : totalWinR > 0 ? Infinity : 0;

    const pendingTrades = signals.filter(
      signal => signal.outcome === 'pending' || signal.outcome == null
    ).length;

    const cancelledTrades = signals.filter(
      signal => signal.outcome === 'cancelled'
    ).length;

    const byInstrument: PerformanceMetrics['byInstrument'] = {};

    signals.forEach(signal => {
      const instrument = signal.instrument || 'Unknown';

      if (!byInstrument[instrument]) {
        byInstrument[instrument] = {
          totalSignals: 0,
          resolvedTrades: 0,
          won: 0,
          lost: 0,
          breakeven: 0,
          pending: 0,
          cancelled: 0,
          winRate: 0,
          avgR: 0,
          totalR: 0,
          rMeasuredTrades: 0,
          performanceWarning: false,
        };
      }

      const item = byInstrument[instrument];
      item.totalSignals++;

      if (signal.outcome === 'won') {
        item.won++;
        item.resolvedTrades++;
      } else if (signal.outcome === 'lost') {
        item.lost++;
        item.resolvedTrades++;
      } else if (signal.outcome === 'breakeven') {
        item.breakeven++;
        item.resolvedTrades++;
      } else if (signal.outcome === 'cancelled') {
        item.cancelled++;
      } else {
        item.pending++;
      }

      if (isResolved(signal)) {
        const r = getValidR(signal);

        if (r !== null) {
          item.totalR += r;
          item.rMeasuredTrades++;
        }
      }
    });

    Object.values(byInstrument).forEach(item => {
      const decisive = item.won + item.lost;

      item.winRate = decisive > 0
        ? (item.won / decisive) * 100
        : 0;

      item.avgR = item.rMeasuredTrades > 0
        ? item.totalR / item.rMeasuredTrades
        : 0;

      item.performanceWarning =
        item.resolvedTrades >= 10 && item.winRate < 50;
    });

    const chronological = [...measuredTrades].sort((a, b) =>
      new Date(a.signal.closed_at || a.signal.generated_at).getTime() -
      new Date(b.signal.closed_at || b.signal.generated_at).getTime()
    );

    let cumulativeR = 0;
    let peakR = 0;
    let maxDrawdownR = 0;

    const equityCurve = chronological.map(({ signal, r }) => {
      cumulativeR += r;
      peakR = Math.max(peakR, cumulativeR);

      const drawdown = peakR - cumulativeR;
      maxDrawdownR = Math.max(maxDrawdownR, drawdown);

      return {
        date: (signal.closed_at || signal.generated_at).split('T')[0],
        cumulativeR: Number(cumulativeR.toFixed(2)),
      };
    });

    const recentSignals = [...signals]
      .sort((a, b) =>
        new Date(b.generated_at).getTime() -
        new Date(a.generated_at).getTime()
      )
      .slice(0, 20);

    return {
      totalTrades: resolved.length,
      winRate: Number(winRate.toFixed(1)),
      profitFactor: profitFactor === Infinity
        ? Infinity
        : Number(profitFactor.toFixed(2)),
      averageR: Number(averageR.toFixed(2)),
      maxDrawdownR: Number(maxDrawdownR.toFixed(2)),
      totalRMultiple: Number(totalR.toFixed(2)),
      pendingTrades,
      cancelledTrades,
      breakevenTrades: breakeven.length,
      rMeasuredTrades: measuredTrades.length,
      rMissingTrades: resolved.length - measuredTrades.length,
      archiveAvailable,
      byInstrument,
      equityCurve,
      recentSignals,
    };
  }, [signals, archiveAvailable]);

  return { metrics, loading, refetch: fetchSignals };
};