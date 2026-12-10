import { usePerformanceMetrics } from '@/hooks/usePerformanceMetrics';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import {
  TrendingUp,
  TrendingDown,
  Target,
  BarChart3,
  Activity,
  AlertTriangle,
  Clock,
  Ban,
  MinusCircle,
} from 'lucide-react';
import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  CartesianGrid,
} from 'recharts';

export const PerformanceDashboard = () => {
  const { metrics, loading } = usePerformanceMetrics();

  if (loading) {
    return (
      <div className="animate-pulse space-y-4">
        {[1, 2, 3].map(i => (
          <div key={i} className="h-32 bg-muted rounded-xl" />
        ))}
      </div>
    );
  }

  const statCards = [
    {
      label: 'Win Rate',
      value: `${metrics.winRate.toFixed(1)}%`,
      icon: Target,
      color: metrics.winRate >= 50 ? 'text-bullish' : 'text-bearish',
    },
    {
      label: 'Profit Factor',
      value: metrics.profitFactor === Infinity ? '∞' : metrics.profitFactor.toFixed(2),
      icon: TrendingUp,
      color: metrics.profitFactor >= 1.5 ? 'text-bullish' : 'text-bearish',
    },
    {
      label: 'Average R',
      value: `${metrics.averageR > 0 ? '+' : ''}${metrics.averageR.toFixed(2)}R`,
      icon: BarChart3,
      color: metrics.averageR > 0 ? 'text-bullish' : 'text-bearish',
    },
    {
      label: 'Max Drawdown',
      value: `${metrics.maxDrawdownR.toFixed(2)}R`,
      icon: TrendingDown,
      color: metrics.maxDrawdownR <= 2 ? 'text-bullish' : 'text-warning',
    },
    {
      label: 'Total R',
      value: `${metrics.totalRMultiple > 0 ? '+' : ''}${metrics.totalRMultiple.toFixed(2)}R`,
      icon: Activity,
      color: metrics.totalRMultiple > 0 ? 'text-bullish' : 'text-bearish',
    },
    {
      label: 'Resolved Trades',
      value: `${metrics.totalTrades}`,
      icon: Target,
      color: 'text-primary',
    },
  ];

  return (
    <div className="space-y-6">
      {!metrics.archiveAvailable && (
        <div className="flex items-start gap-2 rounded-lg border border-warning/40 bg-warning/5 p-3 text-sm">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" />
          <div>
            <p className="font-medium">Archived trades are not included.</p>
            <p className="text-muted-foreground">
              The archive table did not allow this account to read its records.
              Apply the archive read-policy migration before relying on lifetime totals.
            </p>
          </div>
        </div>
      )}

      <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
        {statCards.map(stat => (
          <Card key={stat.label} className="glass-card">
            <CardContent className="p-4">
              <div className="mb-1 flex items-center gap-2">
                <stat.icon className={`h-4 w-4 ${stat.color}`} />
                <span className="text-xs text-muted-foreground">{stat.label}</span>
              </div>
              <span className={`font-mono text-xl font-bold ${stat.color}`}>
                {stat.value}
              </span>
            </CardContent>
          </Card>
        ))}
      </div>

      <Card className="glass-card">
        <CardHeader className="pb-2">
          <CardTitle className="text-sm">Trade Status</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="flex items-center gap-2">
              <Clock className="h-4 w-4 text-muted-foreground" />
              <div>
                <p className="text-lg font-semibold font-mono">{metrics.pendingTrades}</p>
                <p className="text-xs text-muted-foreground">Pending</p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <MinusCircle className="h-4 w-4 text-muted-foreground" />
              <div>
                <p className="text-lg font-semibold font-mono">{metrics.breakevenTrades}</p>
                <p className="text-xs text-muted-foreground">Breakeven</p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <Ban className="h-4 w-4 text-muted-foreground" />
              <div>
                <p className="text-lg font-semibold font-mono">{metrics.cancelledTrades}</p>
                <p className="text-xs text-muted-foreground">Cancelled</p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <BarChart3 className="h-4 w-4 text-muted-foreground" />
              <div>
                <p className="text-lg font-semibold font-mono">
                  {metrics.rMeasuredTrades}/{metrics.totalTrades}
                </p>
                <p className="text-xs text-muted-foreground">Trades with R data</p>
              </div>
            </div>
          </div>
          {metrics.rMissingTrades > 0 && (
            <p className="mt-3 text-xs text-muted-foreground">
              {metrics.rMissingTrades} resolved trades have no valid R value.
              They are excluded from R-based calculations.
            </p>
          )}
        </CardContent>
      </Card>

      {metrics.equityCurve.length > 1 && (
        <Card className="glass-card">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm">Cumulative R</CardTitle>
            <p className="text-xs text-muted-foreground">
              Running total of measured R multiples, ordered by closing time.
            </p>
          </CardHeader>
          <CardContent>
            <div className="h-52">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={metrics.equityCurve}>
                  <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                  <XAxis
                    dataKey="date"
                    tick={{ fontSize: 10 }}
                    stroke="hsl(var(--muted-foreground))"
                  />
                  <YAxis
                    tick={{ fontSize: 10 }}
                    stroke="hsl(var(--muted-foreground))"
                    tickFormatter={value => `${value}R`}
                  />
                  <Tooltip
                    formatter={(value: number) => [`${Number(value).toFixed(2)}R`, 'Cumulative R']}
                    contentStyle={{
                      background: 'hsl(var(--card))',
                      border: '1px solid hsl(var(--border))',
                      borderRadius: '8px',
                      fontSize: '12px',
                    }}
                  />
                  <Line
                    type="monotone"
                    dataKey="cumulativeR"
                    stroke="hsl(var(--primary))"
                    strokeWidth={2}
                    dot={false}
                  />
                </LineChart>
              </ResponsiveContainer>
            </div>
          </CardContent>
        </Card>
      )}

      <Card className="glass-card">
        <CardHeader className="pb-2">
          <CardTitle className="text-sm">Performance by Instrument</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="space-y-3">
            {Object.entries(metrics.byInstrument)
              .sort(([, a], [, b]) => b.totalR - a.totalR)
              .map(([instrument, data]) => (
                <div
                  key={instrument}
                  className="space-y-2 border-b border-border/30 py-3 last:border-0"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-sm font-semibold">{instrument}</span>
                      {data.performanceWarning && (
                        <Badge variant="destructive" className="gap-1 text-[10px]">
                          <AlertTriangle className="h-3 w-3" />
                          Performance warning
                        </Badge>
                      )}
                    </div>
                    <span className="text-xs text-muted-foreground">
                      {data.resolvedTrades} resolved / {data.totalSignals} signals
                    </span>
                  </div>

                  <div className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
                    <div>
                      <p className="text-muted-foreground">Results</p>
                      <p className="font-mono">{data.won}W / {data.lost}L / {data.breakeven}BE</p>
                    </div>
                    <div>
                      <p className="text-muted-foreground">Win rate</p>
                      <p className={`font-mono ${data.winRate >= 50 ? 'text-bullish' : 'text-bearish'}`}>
                        {data.winRate.toFixed(1)}%
                      </p>
                    </div>
                    <div>
                      <p className="text-muted-foreground">Total R</p>
                      <p className={`font-mono ${data.totalR > 0 ? 'text-bullish' : 'text-bearish'}`}>
                        {data.totalR > 0 ? '+' : ''}{data.totalR.toFixed(2)}R
                      </p>
                    </div>
                    <div>
                      <p className="text-muted-foreground">Average R</p>
                      <p className={`font-mono ${data.avgR > 0 ? 'text-bullish' : 'text-bearish'}`}>
                        {data.avgR > 0 ? '+' : ''}{data.avgR.toFixed(2)}R
                      </p>
                    </div>
                  </div>

                  <p className="text-[11px] text-muted-foreground">
                    {data.pending} pending, {data.cancelled} cancelled, {data.rMeasuredTrades} with R data
                  </p>
                </div>
              ))}

            {Object.keys(metrics.byInstrument).length === 0 && (
              <p className="py-4 text-center text-sm text-muted-foreground">
                No trade data yet. Signals will appear once the engine generates them.
              </p>
            )}
          </div>
        </CardContent>
      </Card>
    </div>
  );
};