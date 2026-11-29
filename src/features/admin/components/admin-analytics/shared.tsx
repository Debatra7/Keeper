import type { ReactNode } from 'react';
import { Badge } from '../../../../shared/components/ui/badge';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '../../../../shared/components/ui/card';
import { cn } from '../../../../shared/components/ui/utils';
import { CHART_COLORS, formatCompact, formatNumber, formatPercent, Sparkline } from './charts';

export function shortDate(iso: string): string {
  const d = new Date(`${iso}T00:00:00Z`);
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

export function formatLastSeen(iso?: string | null): string {
  if (!iso) return '—';
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return '—';
  const diff = Date.now() - t;
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days}d ago`;
  return new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

export function Delta({ current, previous }: { current: number; previous: number }) {
  if (previous === 0) {
    return current > 0 ? (
      <Badge variant="secondary" className="ml-1">
        new
      </Badge>
    ) : null;
  }
  const pct = ((current - previous) / previous) * 100;
  const up = pct >= 0;
  return (
    <span
      className={cn(
        'ml-1 text-[calc(11px_*_var(--font-scale,_1))] font-medium tabular-nums',
        up ? 'text-[var(--success,#16a34a)]' : 'text-[var(--danger)]'
      )}
    >
      {up ? '↑' : '↓'} {Math.abs(pct) >= 10 ? Math.round(Math.abs(pct)) : Math.abs(pct).toFixed(1)}%
    </span>
  );
}

export function splitDelta(values: number[]): { current: number; previous: number } {
  const mid = Math.ceil(values.length / 2);
  const sum = (a: number[]) => a.reduce((s, n) => s + n, 0);
  return { current: sum(values.slice(-mid)), previous: sum(values.slice(0, values.length - mid)) };
}

export function StatCard({
  label,
  value,
  hint,
  spark,
  sparkColor,
  delta,
  icon,
}: {
  label: string;
  value: string;
  hint?: string;
  spark?: number[];
  sparkColor?: string;
  delta?: ReactNode;
  icon?: ReactNode;
}) {
  return (
    <Card className="flex flex-col p-5">
      <div className="flex items-center justify-between gap-2">
        <p className="text-[calc(11px_*_var(--font-scale,_1))] font-semibold uppercase tracking-wide text-[var(--muted)]">
          {label}
        </p>
        {icon}
      </div>
      <p className="mt-3 text-[calc(30px_*_var(--font-scale,_1))] font-bold leading-none tabular-nums">
        {value}
        {delta}
      </p>
      {hint && (
        <p className="mt-2 text-[calc(12px_*_var(--font-scale,_1))] leading-snug text-[var(--muted)]">
          {hint}
        </p>
      )}
      {spark && spark.length > 1 && (
        <div className="mt-4">
          <Sparkline
            values={spark}
            color={sparkColor}
            width={200}
            height={44}
            className="h-11 w-full"
          />
        </div>
      )}
    </Card>
  );
}

export function ChartCard({
  title,
  description,
  actions,
  children,
  className,
}: {
  title: string;
  description?: string;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <Card className={className}>
      <CardHeader className="flex-row items-start justify-between gap-3 space-y-0">
        <div>
          <CardTitle className="text-[calc(14px_*_var(--font-scale,_1))]">{title}</CardTitle>
          {description && <CardDescription>{description}</CardDescription>}
        </div>
        {actions}
      </CardHeader>
      <CardContent>{children}</CardContent>
    </Card>
  );
}

export interface RankRow {
  name: string;
  value: number;
  color?: string;
  secondary?: ReactNode;
}

export function RankBars({
  rows,
  formatValue = formatNumber,
  emptyText = 'No data yet.',
}: {
  rows: RankRow[];
  formatValue?: (n: number) => string;
  emptyText?: string;
}) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  const total = rows.reduce((sum, r) => sum + r.value, 0);
  if (rows.length === 0) {
    return (
      <p className="py-6 text-center text-[calc(12px_*_var(--font-scale,_1))] text-[var(--muted)]">
        {emptyText}
      </p>
    );
  }
  return (
    <ul className="space-y-2.5">
      {rows.map((r, i) => (
        <li key={`${r.name}-${i}`}>
          <div className="mb-1 flex items-baseline justify-between gap-3 text-[calc(12px_*_var(--font-scale,_1))]">
            <span className="flex min-w-0 items-center gap-2">
              <span
                className="h-2 w-2 shrink-0 rounded-full"
                style={{ background: r.color ?? CHART_COLORS[i % CHART_COLORS.length] }}
              />
              <span className="truncate font-medium">{r.name}</span>
            </span>
            <span className="shrink-0 tabular-nums text-[var(--muted)]">
              {formatValue(r.value)}
              <span className="ml-2 text-[var(--muted)]/70">
                {formatPercent(r.value, total, 0)}
              </span>
            </span>
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--surface-soft)]">
            <div
              className="h-full rounded-full transition-[width] duration-500"
              style={{
                width: `${Math.max(2, (r.value / max) * 100)}%`,
                background: r.color ?? CHART_COLORS[i % CHART_COLORS.length],
              }}
            />
          </div>
          {r.secondary && (
            <div className="mt-1 text-[calc(11px_*_var(--font-scale,_1))] text-[var(--muted)]">
              {r.secondary}
            </div>
          )}
        </li>
      ))}
    </ul>
  );
}

export function MetricTable({
  columns,
  rows,
  emptyText = 'No data yet.',
}: {
  columns: { key: string; label: string; align?: 'left' | 'right' }[];
  rows: Record<string, ReactNode>[];
  emptyText?: string;
}) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-[calc(12px_*_var(--font-scale,_1))]">
        <thead>
          <tr className="border-b border-[var(--line)] text-left text-[var(--muted)]">
            {columns.map((c) => (
              <th
                key={c.key}
                className={cn(
                  'pb-2 pr-3 font-medium',
                  c.align === 'right' ? 'text-right' : 'text-left',
                  c.key === columns[0].key && 'pl-1'
                )}
              >
                {c.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 && (
            <tr>
              <td colSpan={columns.length} className="py-6 text-center text-[var(--muted)]">
                {emptyText}
              </td>
            </tr>
          )}
          {rows.map((r, i) => (
            <tr key={i} className="border-b border-[var(--line)]/60 last:border-0">
              {columns.map((c, j) => (
                <td
                  key={c.key}
                  className={cn(
                    'py-2 pr-3 tabular-nums',
                    j === 0 ? 'pl-1 font-medium' : 'text-[var(--muted)]',
                    c.align === 'right' ? 'text-right' : 'text-left'
                  )}
                >
                  {r[c.key]}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export { formatCompact, formatNumber };
