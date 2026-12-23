import { useCallback, useEffect, useMemo, useState } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Loader2, RefreshCw, FlaskConical, Trophy, XCircle, Clock, Target, BarChart3 } from 'lucide-react';
import { cn } from '@/lib/utils';
import { format } from 'date-fns';

type ShadowTrade = {
  id: string;
  instrument: string;
  direction: string;
  trade_type: string | null;
  confidence: number | null;
  setup_type: string | null;
  entry_price: number | string | null;
  effective_entry: number | string | null;
  stop_loss: number | string | null;
  take_profit_1: number | string | null;
  take_profit_2: number | string | null;
  take_profit_3: number | string | null;
  outcome: string | null;
  actual_exit_price: number | string | null;
  r_multiple: number | string | null;
  duration_minutes: number | null;
  resolution_method: string | null;
  generated_at: string;
  closed_at: string | null;
  notes: string | null;
};

type Performance = {
  trades: number;
  wins: number;
  losses: number;
  winRate: number;
  totalR: number;
  averageR: number;
  profitFactor: number | null;
};

const numeric = (value: number | string | null | undefined) => {
  if (value == null || value === '') return null;
  const result = Number(value);
  return Number.isFinite(result) ? result : null;
};

const calculatePerformance = (trades: ShadowTrade[]): Performance => {
  const resolved = trades.filter(t => t.outcome === 'won' || t.outcome === 'lost');
  const wins = resolved.filter(t => t.outcome === 'won').length;
  const losses = resolved.filter(t => t.outcome === 'lost').length;
  const rValues = resolved.map(t => numeric(t.r_multiple)).filter((v): v is number => v !== null);
  const totalR = rValues.reduce((sum, value) => sum + value, 0);
  const grossProfit = rValues.filter(v => v > 0).reduce((sum, v) => sum + v, 0);
  const grossLoss = Math.abs(rValues.filter(v => v < 0).reduce((sum, v) => sum + v, 0));

  return {
    trades: resolved.length,
    wins,
    losses,
    winRate: wins + losses ? wins / (wins + losses) * 100 : 0,
    totalR,
    averageR: rValues.length ? totalR / rValues.length : 0,
    profitFactor: grossLoss > 0 ? grossProfit / grossLoss : grossProfit > 0 ? Infinity : null,
  };
};

const formatR = (value: number) => `${value >= 0 ? '+' : ''}${value.toFixed(2)}R`;
const formatPrice = (value: number | string | null, instrument: string) => {
  const n = numeric(value);
  if (n === null) return 'N/A';
  const decimals = instrument.includes('JPY') ? 3 :
    instrument.includes('XAU') || instrument.includes('XAG') ? 2 :
    instrument.includes('V75') ? 2 : 5;
  return n.toFixed(decimals);
};

const ShadowTestTracker = ({ userId }: { userId: string }) => {
  const [trades, setTrades] = useState<ShadowTrade[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadTrades = useCallback(async () => {
    setLoading(true);
    setError(null);

    const { data, error: queryError } = await supabase
      .from('generated_signals')
      .select('id,instrument,direction,trade_type,confidence,setup_type,entry_price,effective_entry,stop_loss,take_profit_1,take_profit_2,take_profit_3,outcome,actual_exit_price,r_multiple,duration_minutes,resolution_method,generated_at,closed_at,notes')
      .eq('user_id', userId)
      .eq('shadow', true)
      .order('generated_at', { ascending: false })
      .limit(1000);

    if (queryError) {
      setError(queryError.message);
    } else {
      setTrades((data || []) as ShadowTrade[]);
    }

    setLoading(false);
  }, [userId]);

  useEffect(() => {
    void loadTrades();

    const channel = supabase
      .channel(`shadow-tracker-${userId}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'generated_signals',
          filter: `user_id=eq.${userId}`,
        },
        () => void loadTrades()
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [loadTrades, userId]);

  const summary = useMemo(() => {
    const resolved = trades.filter(t => t.outcome === 'won' || t.outcome === 'lost');
    const performance = calculatePerformance(trades);
    return {
      total: trades.length,
      pending: trades.filter(t => !t.outcome || t.outcome === 'pending').length,
      resolved: resolved.length,
      won: performance.wins,
      lost: performance.losses,
      performance,
    };
  }, [trades]);

  const byInstrument = useMemo(() => {
    const groups = new Map<string, ShadowTrade[]>();
    trades.forEach(trade => {
      const group = groups.get(trade.instrument) || [];
      group.push(trade);
      groups.set(trade.instrument, group);
    });
    return [...groups.entries()]
      .map(([name, items]) => ({ name, ...calculatePerformance(items), total: items.length }))
      .sort((a, b) => b.totalR - a.totalR);
  }, [trades]);

  const byStrategy = useMemo(() => {
    const groups = new Map<string, ShadowTrade[]>();
    trades.forEach(trade => {
      const name = trade.setup_type || 'Unspecified';
      const group = groups.get(name) || [];
      group.push(trade);
      groups.set(name, group);
    });
    return [...groups.entries()]
      .map(([name, items]) => ({ name, ...calculatePerformance(items), total: items.length }))
      .sort((a, b) => b.totalR - a.totalR);
  }, [trades]);

  if (loading && trades.length === 0) {
    return <div className="flex justify-center py-16"><Loader2 className="h-8 w-8 animate-spin text-primary" /></div>;
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold flex items-center gap-2">
            <FlaskConical className="h-5 w-5 text-primary" />
            Shadow Test Tracker
          </h2>
          <p className="text-sm text-muted-foreground">Admin-only strategy testing. Shadow trades do not enter live performance statistics.</p>
        </div>
        <Button variant="outline" size="sm" onClick={() => void loadTrades()} disabled={loading} className="gap-2">
          {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
          Refresh
        </Button>
      </div>

      {error && (
        <Card className="border-destructive/40">
          <CardContent className="py-4 text-sm text-destructive">
            Failed to load shadow trades: {error}
          </CardContent>
        </Card>
      )}

      <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-6 gap-3">
        <Metric title="Total Tests" value={summary.total} icon={<FlaskConical className="h-4 w-4 text-primary" />} />
        <Metric title="Pending" value={summary.pending} icon={<Clock className="h-4 w-4 text-primary" />} />
        <Metric title="Resolved" value={summary.resolved} icon={<Target className="h-4 w-4 text-primary" />} />
        <Metric title="Win Rate" value={`${summary.performance.winRate.toFixed(1)}%`} icon={<Trophy className="h-4 w-4 text-bullish" />} color={summary.performance.winRate >= 50 ? 'text-bullish' : 'text-bearish'} />
        <Metric title="Total R" value={formatR(summary.performance.totalR)} icon={<BarChart3 className="h-4 w-4 text-primary" />} color={summary.performance.totalR >= 0 ? 'text-bullish' : 'text-bearish'} />
        <Metric title="Average R" value={formatR(summary.performance.averageR)} icon={<Target className="h-4 w-4 text-primary" />} color={summary.performance.averageR >= 0 ? 'text-bullish' : 'text-bearish'} />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <PerformanceTable title="Performance by Instrument" rows={byInstrument} />
        <PerformanceTable title="Performance by Strategy" rows={byStrategy} />
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-lg">Shadow Trade Records</CardTitle>
          <p className="text-sm text-muted-foreground">{trades.length} records loaded, newest first.</p>
        </CardHeader>
        <CardContent>
          {trades.length === 0 ? (
            <div className="py-10 text-center text-sm text-muted-foreground">
              No shadow trades found yet. New admin shadow tests will appear here after the engine saves them.
            </div>
          ) : (
            <ScrollArea className="h-[650px] pr-3">
              <div className="space-y-3">
                {trades.map(trade => {
                  const r = numeric(trade.r_multiple);
                  const pending = !trade.outcome || trade.outcome === 'pending';
                  return (
                    <div key={trade.id} className="rounded-lg border bg-card p-4 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold">{trade.instrument}</span>
                          <Badge variant="outline" className={trade.direction === 'bullish' ? 'text-bullish' : 'text-bearish'}>
                            {trade.direction === 'bullish' ? 'BUY' : 'SELL'}
                          </Badge>
                          <Badge variant="secondary">{trade.trade_type || 'N/A'}</Badge>
                          <Badge variant="outline">{trade.setup_type || 'Unspecified strategy'}</Badge>
                        </div>
                        <Badge className={cn(
                          pending && 'bg-primary/15 text-primary',
                          trade.outcome === 'won' && 'bg-bullish/15 text-bullish',
                          trade.outcome === 'lost' && 'bg-bearish/15 text-bearish',
                          trade.outcome === 'breakeven' && 'bg-amber-500/15 text-amber-600'
                        )}>
                          {trade.outcome || 'pending'}
                        </Badge>
                      </div>

                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-sm">
                        <Price label="Entry" value={trade.effective_entry ?? trade.entry_price} instrument={trade.instrument} />
                        <Price label="Stop Loss" value={trade.stop_loss} instrument={trade.instrument} />
                        <Price label="Target 1" value={trade.take_profit_1} instrument={trade.instrument} />
                        <Price label="Target 2" value={trade.take_profit_2} instrument={trade.instrument} />
                        <Price label="Target 3" value={trade.take_profit_3} instrument={trade.instrument} />
                        <Price label="Exit" value={trade.actual_exit_price} instrument={trade.instrument} />
                        <div><p className="text-xs text-muted-foreground">Result in R</p><p className={cn('font-semibold', r === null ? '' : r >= 0 ? 'text-bullish' : 'text-bearish')}>{r === null ? 'N/A' : formatR(r)}</p></div>
                        <div><p className="text-xs text-muted-foreground">Confidence</p><p className="font-medium">{trade.confidence ?? 'N/A'}{trade.confidence == null ? '' : '%'}</p></div>
                      </div>

                      <div className="flex flex-wrap justify-between gap-2 text-xs text-muted-foreground">
                        <span>Generated: {format(new Date(trade.generated_at), 'dd MMM yyyy, HH:mm')} UTC</span>
                        <span>{trade.closed_at ? `Closed: ${format(new Date(trade.closed_at), 'dd MMM yyyy, HH:mm')} UTC` : 'Not closed'}</span>
                        <span>{trade.duration_minutes != null ? `Duration: ${trade.duration_minutes} min` : ''}</span>
                        <span>{trade.resolution_method || ''}</span>
                      </div>
                      {trade.notes && <p className="text-xs text-muted-foreground border-t pt-2">{trade.notes}</p>}
                    </div>
                  );
                })}
              </div>
            </ScrollArea>
          )}
        </CardContent>
      </Card>
    </div>
  );
};

const Metric = ({ title, value, icon, color = 'text-foreground' }: { title: string; value: string | number; icon: React.ReactNode; color?: string }) => (
  <Card>
    <CardContent className="pt-4">
      <div className="flex items-center gap-2 mb-2">
        {icon}
        <span className="text-xs text-muted-foreground">{title}</span>
      </div>
      <p className={cn('text-xl font-bold', color)}>{value}</p>
    </CardContent>
  </Card>
);

const Price = ({ label, value, instrument }: { label: string; value: number | string | null; instrument: string }) => (
  <div>
    <p className="text-xs text-muted-foreground">{label}</p>
    <p className="font-medium">{formatPrice(value, instrument)}</p>
  </div>
);

const PerformanceTable = ({ title, rows }: { title: string; rows: Array<{ name: string; total: number; trades: number; wins: number; losses: number; winRate: number; totalR: number; averageR: number; profitFactor: number | null }> }) => (
  <Card>
    <CardHeader><CardTitle className="text-lg">{title}</CardTitle></CardHeader>
    <CardContent>
      {rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">No shadow test data yet.</p>
      ) : (
        <div className="space-y-3">
          {rows.map(row => (
            <div key={row.name} className="rounded-lg bg-muted/30 p-3 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium text-sm break-all">{row.name}</span>
                <Badge variant="outline">{row.total} tests</Badge>
              </div>
              <div className="grid grid-cols-3 sm:grid-cols-5 gap-2 text-xs">
                <div><p className="text-muted-foreground">Resolved</p><p>{row.trades}</p></div>
                <div><p className="text-muted-foreground">W / L</p><p><span className="text-bullish">{row.wins}</span> / <span className="text-bearish">{row.losses}</span></p></div>
                <div><p className="text-muted-foreground">Win rate</p><p>{row.winRate.toFixed(1)}%</p></div>
                <div><p className="text-muted-foreground">Total R</p><p className={row.totalR >= 0 ? 'text-bullish' : 'text-bearish'}>{formatR(row.totalR)}</p></div>
                <div><p className="text-muted-foreground">Avg R</p><p>{formatR(row.averageR)}</p></div>
              </div>
              <p className="text-xs text-muted-foreground">Profit factor: {row.profitFactor === null ? 'N/A' : row.profitFactor === Infinity ? '∞' : row.profitFactor.toFixed(2)}</p>
            </div>
          ))}
        </div>
      )}
    </CardContent>
  </Card>
);

export default ShadowTestTracker;
