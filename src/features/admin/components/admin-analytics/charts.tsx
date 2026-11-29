import { useId, useState, type ReactNode } from 'react';
import { cn } from '../../../../shared/components/ui/utils';
// Lightweight shadcn-style chart primitives (SVG, no chart dependency). All
// charts share one categorical palette that reads well on light and dark.

export const CHART_COLORS = [
  '#4f8cff',
  '#f59e0b',
  '#10b981',
  '#ec4899',
  '#8b5cf6',
  '#f97316',
  '#14b8a6',
  '#e11d48',
  '#84cc16',
  '#0ea5e9',
  '#d946ef',
  '#a3e635',
  '#fb7185',
  '#2dd4bf',
  '#facc15',
];

export interface SeriesPoint {
  label: string;
  [key: string]: string | number;
}

export interface ChartSeries {
  key: string;
  label: string;
  color?: string;
}

interface TooltipState {
  x: number;
  y: number;
  rows: { label: string; value: string; color?: string }[];
}

function useChartTooltip() {
  const [tip, setTip] = useState<TooltipState | null>(null);
  const show = (e: { clientX: number; clientY: number }, rows: TooltipState['rows']) =>
    setTip({ x: e.clientX, y: e.clientY, rows });
  const hide = () => setTip(null);
  return { tip, show, hide };
}

function ChartTooltip({ tip }: { tip: TooltipState | null }) {
  if (!tip) return null;
  const left = Math.min(tip.x + 14, window.innerWidth - 200);
  return (
    <div
      className="pointer-events-none fixed z-50 min-w-32 max-w-56 rounded-lg border border-[var(--line)] bg-[var(--bg)] px-3 py-2 text-[calc(11px_*_var(--font-scale,_1))] shadow-[var(--shadow)]"
      style={{ left, top: tip.y + 12 }}
    >
      {tip.rows.map((r, i) => (
        <div key={i} className="flex items-center justify-between gap-4 py-0.5">
          <span className="flex items-center gap-1.5 text-[var(--muted)]">
            {r.color && <span className="h-2 w-2 rounded-full" style={{ background: r.color }} />}
            {r.label}
          </span>
          <span className="font-semibold tabular-nums">{r.value}</span>
        </div>
      ))}
    </div>
  );
}

export function formatCompact(n: number): string {
  const abs = Math.abs(n);
  if (abs >= 1_000_000) return `${(n / 1_000_000).toFixed(abs >= 10_000_000 ? 0 : 1)}M`;
  if (abs >= 10_000) return `${(n / 1000).toFixed(0)}K`;
  if (abs >= 1000) return `${(n / 1000).toFixed(1).replace(/\.0$/, '')}K`;
  return n.toLocaleString();
}

export function formatNumber(n: number): string {
  return n.toLocaleString();
}

export function formatPercent(part: number, total: number, digits = 1): string {
  if (!total) return '0%';
  const p = (part / total) * 100;
  return `${p >= 10 || Number.isInteger(p) ? p.toFixed(0) : p.toFixed(digits)}%`;
}

function niceMax(v: number): number {
  if (v <= 0) return 1;
  const pow = 10 ** Math.floor(Math.log10(v));
  const m = v / pow;
  const step = m <= 1 ? 1 : m <= 2 ? 2 : m <= 5 ? 5 : 10;
  return step * pow;
}

function niceTicks(max: number, count = 4): number[] {
  const top = niceMax(max);
  return Array.from({ length: count + 1 }, (_, i) => Math.round((top / count) * i));
}

interface AxisChartProps {
  data: SeriesPoint[];
  series: ChartSeries[];
  height?: number;
  formatY?: (n: number) => string;
  formatValue?: (n: number) => string;
  showDots?: boolean;
  area?: boolean;
}

export function LineAreaChart({
  data,
  series,
  height = 220,
  formatY = formatCompact,
  formatValue = formatNumber,
  showDots = false,
  area = true,
}: AxisChartProps) {
  const gradientId = useId();
  const { tip, show, hide } = useChartTooltip();
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const W = 800;
  const H = height;
  const padL = 44;
  const padR = 12;
  const padT = 14;
  const padB = 26;
  const innerW = W - padL - padR;
  const innerH = H - padT - padB;
  const max = Math.max(1, ...data.flatMap((d) => series.map((s) => Number(d[s.key]) || 0)));
  const ticks = niceTicks(max, 4);
  const top = ticks[ticks.length - 1];
  const x = (i: number) =>
    padL + (data.length <= 1 ? innerW / 2 : (i / (data.length - 1)) * innerW);
  const y = (v: number) => padT + innerH - (v / top) * innerH;

  if (data.length === 0) return <EmptyState />;

  const lines = series.map((s) => {
    const pts = data.map((d, i) => [x(i), y(Number(d[s.key]) || 0)] as const);
    const dPath = pts
      .map(([px, py], i) => `${i ? 'L' : 'M'}${px.toFixed(1)},${py.toFixed(1)}`)
      .join(' ');
    const areaPath = `${dPath} L${pts[pts.length - 1][0].toFixed(1)},${(padT + innerH).toFixed(1)} L${pts[0][0].toFixed(1)},${(padT + innerH).toFixed(1)} Z`;
    return { s, dPath, areaPath, pts };
  });

  const labelEvery = Math.max(1, Math.ceil(data.length / 8));
  const indexAt = (clientX: number, rect: DOMRect) => {
    const px = ((clientX - rect.left) / rect.width) * W;
    const idx = Math.round(((px - padL) / innerW) * (data.length - 1));
    return Math.min(data.length - 1, Math.max(0, idx));
  };
  const onMove = (e: React.MouseEvent<SVGSVGElement>) => {
    const i = indexAt(e.clientX, e.currentTarget.getBoundingClientRect());
    setHoverIdx(i);
    show(e.nativeEvent, [
      { label: 'Date', value: String(data[i].label) },
      ...series.map((s) => ({
        label: s.label,
        value: formatValue(Number(data[i][s.key]) || 0),
        color: s.color,
      })),
    ]);
  };
  const onLeave = () => {
    setHoverIdx(null);
    hide();
  };

  return (
    <div className="relative">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="w-full"
        role="img"
        aria-label={series.map((s) => s.label).join(' and ')}
        onMouseMove={onMove}
        onMouseLeave={onLeave}
      >
        <defs>
          {series.map((s, i) => (
            <linearGradient key={s.key} id={`${gradientId}-${i}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={s.color} stopOpacity={0.28} />
              <stop offset="100%" stopColor={s.color} stopOpacity={0.02} />
            </linearGradient>
          ))}
        </defs>
        {ticks.map((t) => (
          <g key={t}>
            <line
              x1={padL}
              x2={W - padR}
              y1={y(t)}
              y2={y(t)}
              stroke={t === 0 ? 'var(--muted)' : 'var(--line)'}
              strokeOpacity={t === 0 ? 0.6 : 1}
              strokeDasharray={t === 0 ? undefined : '3 5'}
              strokeWidth={t === 0 ? 1.25 : 1}
            />
            <text
              x={padL - 8}
              y={y(t) + 3}
              textAnchor="end"
              fontSize={10}
              fill="var(--muted)"
              fontFamily="var(--font-mono, monospace)"
            >
              {formatY(t)}
            </text>
          </g>
        ))}
        {area &&
          lines.map(({ s, areaPath }, i) => (
            <path key={`area-${s.key}`} d={areaPath} fill={`url(#${gradientId}-${i})`} />
          ))}
        {lines.map(({ s, dPath }) => (
          <path
            key={s.key}
            d={dPath}
            fill="none"
            stroke={s.color}
            strokeWidth={2}
            strokeLinejoin="round"
            strokeLinecap="round"
          />
        ))}
        {(showDots || hoverIdx !== null) &&
          lines.flatMap(({ s, pts }) =>
            pts.map(([px, py], i) =>
              showDots || i === hoverIdx ? (
                <circle
                  key={`${s.key}-${i}`}
                  cx={px}
                  cy={py}
                  r={i === hoverIdx ? 4 : 2.5}
                  fill={s.color}
                  stroke="var(--bg)"
                  strokeWidth={1.5}
                />
              ) : null
            )
          )}
        {hoverIdx !== null && (
          <g pointerEvents="none">
            <line
              x1={x(hoverIdx)}
              x2={x(hoverIdx)}
              y1={padT}
              y2={padT + innerH}
              stroke="var(--muted)"
              strokeOpacity={0.5}
              strokeWidth={1}
            />
            {lines.map(({ s, pts }) => {
              const [px, py] = pts[hoverIdx];
              const v = Number(data[hoverIdx][s.key]) || 0;
              const above = py - 22 > padT;
              return (
                <text
                  key={`hv-${s.key}`}
                  x={px}
                  y={above ? py - 8 : py + 14}
                  textAnchor="middle"
                  fontSize={11}
                  fontWeight={600}
                  fill={s.color}
                  fontFamily="var(--font-mono, monospace)"
                >
                  {formatValue(v)}
                </text>
              );
            })}
            <text
              x={x(hoverIdx)}
              y={H - 8}
              textAnchor="middle"
              fontSize={10}
              fontWeight={600}
              fill="var(--foreground)"
            >
              {data[hoverIdx].label}
            </text>
          </g>
        )}
        {data.map((d, i) =>
          i % labelEvery === 0 || i === data.length - 1 ? (
            <text
              key={i}
              x={x(i)}
              y={H - 8}
              textAnchor={i === 0 ? 'start' : i === data.length - 1 ? 'end' : 'middle'}
              fontSize={10}
              fill="var(--muted)"
            >
              {d.label}
            </text>
          ) : null
        )}
      </svg>
      <ChartTooltip tip={tip} />
    </div>
  );
}

export function BarList({
  rows,
  formatValue = formatNumber,
  secondary,
  emptyText = 'No data yet.',
}: {
  rows: { name: string; value: number; color?: string }[];
  formatValue?: (n: number) => string;
  secondary?: (row: { name: string; value: number; color?: string }) => ReactNode;
  emptyText?: string;
}) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  const total = rows.reduce((sum, r) => sum + r.value, 0);
  if (rows.length === 0) return <EmptyState text={emptyText} />;
  return (
    <ul className="space-y-2.5">
      {rows.map((r, i) => (
        <li key={`${r.name}-${i}`} className="group">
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
              <span className="ml-2 text-[var(--muted)]/70">{formatPercent(r.value, total)}</span>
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
          {secondary && (
            <div className="mt-1 text-[calc(11px_*_var(--font-scale,_1))] text-[var(--muted)]">
              {secondary(r)}
            </div>
          )}
        </li>
      ))}
    </ul>
  );
}

export function DonutChart({
  slices,
  size = 168,
  thickness = 18,
  centerLabel,
  centerValue,
}: {
  slices: { name: string; value: number; color?: string }[];
  size?: number;
  thickness?: number;
  centerLabel?: string;
  centerValue?: string;
}) {
  const { tip, show, hide } = useChartTooltip();
  const [hover, setHover] = useState<number | null>(null);
  const total = slices.reduce((s, x) => s + x.value, 0);
  const r = (size - thickness) / 2;
  const c = 2 * Math.PI * r;
  const gap = slices.length > 1 ? Math.min(6, c / slices.length / 4) : 0;
  let offset = 0;
  const arcs = slices.map((s, i) => {
    const frac = total ? s.value / total : 0;
    const len = Math.max(0, frac * c - gap);
    const start = c / 4 - offset;
    offset += frac * c;
    return { ...s, frac, len, start, color: s.color ?? CHART_COLORS[i % CHART_COLORS.length] };
  });

  if (total === 0) return <EmptyState />;

  return (
    <div className="flex flex-col items-center gap-4 sm:flex-row sm:items-center">
      <div className="relative shrink-0" style={{ width: size, height: size }}>
        <svg
          width={size}
          height={size}
          viewBox={`0 0 ${size} ${size}`}
          role="img"
          aria-label="Breakdown"
        >
          {arcs.map((a) => (
            <circle
              key={a.name}
              cx={size / 2}
              cy={size / 2}
              r={r}
              fill="none"
              stroke={a.color}
              strokeWidth={thickness}
              strokeDasharray={`${a.len} ${c - a.len}`}
              strokeDashoffset={-a.start}
              transform={`rotate(-90 ${size / 2} ${size / 2})`}
              className="transition-opacity duration-200"
              opacity={hover !== null && hover !== arcs.indexOf(a) ? 0.3 : 1}
              onMouseEnter={(e) => {
                setHover(arcs.indexOf(a));
                show(e.nativeEvent, [
                  { label: a.name, value: formatNumber(a.value), color: a.color },
                  { label: 'Share', value: formatPercent(a.value, total) },
                ]);
              }}
              onMouseMove={(e) =>
                show(e.nativeEvent, [
                  { label: a.name, value: formatNumber(a.value), color: a.color },
                  { label: 'Share', value: formatPercent(a.value, total) },
                ])
              }
              onMouseLeave={() => {
                setHover(null);
                hide();
              }}
            />
          ))}
        </svg>
        <div className="pointer-events-none absolute inset-0 grid place-items-center text-center">
          {centerValue && <span className="text-lg font-bold tabular-nums">{centerValue}</span>}
          {centerLabel && (
            <span className="absolute bottom-[26%] text-[calc(10px_*_var(--font-scale,_1))] uppercase tracking-wide text-[var(--muted)]">
              {centerLabel}
            </span>
          )}
        </div>
      </div>
      <ul className="w-full flex-1 space-y-1.5">
        {arcs.map((a) => (
          <li
            key={a.name}
            className="flex items-center justify-between gap-3 text-[calc(12px_*_var(--font-scale,_1))]"
          >
            <span className="flex min-w-0 items-center gap-2">
              <span className="h-2.5 w-2.5 shrink-0 rounded-sm" style={{ background: a.color }} />
              <span className="truncate">{a.name}</span>
            </span>
            <span className="shrink-0 tabular-nums text-[var(--muted)]">
              {formatCompact(a.value)} · {formatPercent(a.value, total)}
            </span>
          </li>
        ))}
      </ul>
      <ChartTooltip tip={tip} />
    </div>
  );
}

export function Sparkline({
  values,
  color = 'var(--accent)',
  width = 96,
  height = 28,
  fill = true,
  className,
}: {
  values: number[];
  color?: string;
  width?: number;
  height?: number;
  fill?: boolean;
  className?: string;
}) {
  if (values.length < 2)
    return <div className={className} style={{ minWidth: width, minHeight: height }} />;
  const max = Math.max(1, ...values);
  const step = width / (values.length - 1);
  const pts = values.map((v, i) => [i * step, height - 3 - (v / max) * (height - 6)] as const);
  const line = pts
    .map(([px, py], i) => `${i ? 'L' : 'M'}${px.toFixed(1)},${py.toFixed(1)}`)
    .join(' ');
  const area = `${line} L${width},${height} L0,${height} Z`;
  const id = useId();
  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      preserveAspectRatio="none"
      className={cn('overflow-visible', className)}
    >
      {fill && (
        <>
          <defs>
            <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={color} stopOpacity={0.35} />
              <stop offset="100%" stopColor={color} stopOpacity={0} />
            </linearGradient>
          </defs>
          <path d={area} fill={`url(#${id})`} />
        </>
      )}
      <path
        d={line}
        fill="none"
        stroke={color}
        strokeWidth={1.75}
        strokeLinejoin="round"
        strokeLinecap="round"
      />
      <circle cx={pts[pts.length - 1][0]} cy={pts[pts.length - 1][1]} r={2.5} fill={color} />
    </svg>
  );
}

export function Heatmap({
  rows,
  formatValue = formatNumber,
}: {
  rows: { label: string; values: number[] }[];
  formatValue?: (n: number) => string;
}) {
  const { tip, show, hide } = useChartTooltip();
  const max = Math.max(1, ...rows.flatMap((r) => r.values));
  const cols = rows[0]?.values.length ?? 0;
  if (rows.length === 0 || cols === 0) return <EmptyState />;
  return (
    <div className="overflow-x-auto">
      <div className="min-w-[560px]">
        <div
          className="mb-1 grid gap-1 pl-12"
          style={{ gridTemplateColumns: `repeat(${cols}, minmax(0,1fr))` }}
        >
          {Array.from({ length: cols }, (_, h) => (
            <span
              key={h}
              className="text-center text-[calc(9.5px_*_var(--font-scale,_1))] text-[var(--muted)]"
            >
              {String(h).padStart(2, '0')}
            </span>
          ))}
        </div>
        {rows.map((r) => (
          <div
            key={r.label}
            className="mb-1 grid items-center gap-1 pl-12"
            style={{ gridTemplateColumns: `3rem repeat(${cols}, minmax(0,1fr))` }}
          >
            <span className="-ml-12 w-12 pr-2 text-right text-[calc(10px_*_var(--font-scale,_1))] text-[var(--muted)]">
              {r.label}
            </span>
            {r.values.map((v, h) => {
              const intensity = v / max;
              return (
                <div
                  key={h}
                  className="h-6 rounded-[4px] transition-transform hover:scale-110"
                  style={{
                    background: `color-mix(in srgb, var(--accent) ${Math.round(8 + intensity * 85)}%, transparent)`,
                    outline: intensity > 0.75 ? '1px solid var(--accent)' : undefined,
                  }}
                  onMouseEnter={(e) =>
                    show(e.nativeEvent, [
                      {
                        label: `${r.label} · ${String(h).padStart(2, '0')}:00`,
                        value: formatValue(v),
                      },
                    ])
                  }
                  onMouseMove={(e) =>
                    show(e.nativeEvent, [
                      {
                        label: `${r.label} · ${String(h).padStart(2, '0')}:00`,
                        value: formatValue(v),
                      },
                    ])
                  }
                  onMouseLeave={hide}
                />
              );
            })}
          </div>
        ))}
        <div className="mt-2 flex items-center justify-end gap-1.5 text-[calc(10px_*_var(--font-scale,_1))] text-[var(--muted)]">
          <span>Low</span>
          {[0.1, 0.35, 0.6, 0.85].map((i) => (
            <span
              key={i}
              className="h-3 w-3 rounded-[3px]"
              style={{
                background: `color-mix(in srgb, var(--accent) ${Math.round(8 + i * 85)}%, transparent)`,
              }}
            />
          ))}
          <span>High</span>
        </div>
      </div>
      <ChartTooltip tip={tip} />
    </div>
  );
}

export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
}: {
  options: { value: T; label: string }[];
  value: T;
  onChange: (v: T) => void;
}) {
  return (
    <div className="inline-flex rounded-lg border border-[var(--line)] bg-[var(--surface-soft)] p-0.5">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          onClick={() => onChange(o.value)}
          className={cn(
            'rounded-md px-2.5 py-1 text-[calc(11px_*_var(--font-scale,_1))] font-medium transition-colors',
            o.value === value
              ? 'bg-[var(--bg)] text-[var(--text)] shadow-sm'
              : 'text-[var(--muted)] hover:text-[var(--text)]'
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function EmptyState({ text = 'No data recorded yet.' }: { text?: string }) {
  return (
    <p className="py-8 text-center text-[calc(12px_*_var(--font-scale,_1))] text-[var(--muted)]">
      {text}
    </p>
  );
}

export function Legend({ items }: { items: { label: string; color: string }[] }) {
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-1">
      {items.map((i) => (
        <span
          key={i.label}
          className="flex items-center gap-1.5 text-[calc(11px_*_var(--font-scale,_1))] text-[var(--muted)]"
        >
          <span className="h-2 w-2 rounded-full" style={{ background: i.color }} />
          {i.label}
        </span>
      ))}
    </div>
  );
}
