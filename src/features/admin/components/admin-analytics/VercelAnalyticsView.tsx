import { useMemo, useState } from 'react';
import { Globe2, MonitorSmartphone, MousePointerClick, RefreshCw, Users } from 'lucide-react';
import type { DimensionRow, VercelAnalytics } from '../../service';
import { Badge } from '../../../../shared/components/ui/badge';
import { Button } from '../../../../shared/components/ui/button';
import { Card } from '../../../../shared/components/ui/card';
import {
  BarList,
  CHART_COLORS,
  DonutChart,
  formatCompact,
  LineAreaChart,
  SegmentedControl,
} from './charts';
import {
  ChartCard,
  Delta,
  formatNumber as num,
  MetricTable,
  RankBars,
  shortDate,
  splitDelta,
  StatCard,
} from './shared';

type PageMetric = 'pageviews' | 'visitors';
function truncateMiddle(s: string, max = 42): string {
  if (s.length <= max) return s;
  const head = Math.ceil((max - 1) / 2);
  const tail = Math.floor((max - 1) / 2);
  return `${s.slice(0, head)}…${s.slice(s.length - tail)}`;
}

function toRank(rows: DimensionRow[] | undefined, key: PageMetric, limit = 10) {
  return (rows ?? []).slice(0, limit).map((r) => ({
    name: r.name,
    value: key === 'pageviews' ? r.pageviews : r.visitors,
    secondary: `${num(r.pageviews)} views · ${num(r.visitors)} visitors`,
  }));
}

function toBarList(rows: { name: string; value: number }[] | undefined) {
  return (rows ?? []).map((r) => ({ name: r.name, value: r.value }));
}

export function VercelAnalyticsView({
  data,
  failed,
  loading,
  onRetry,
}: {
  data: VercelAnalytics | null;
  failed: boolean;
  loading: boolean;
  onRetry: () => void;
}) {
  const [pageMetric, setPageMetric] = useState<PageMetric>('pageviews');
  const [trafficMode, setTrafficMode] = useState<'daily' | 'hourly'>('daily');

  const model = useMemo(() => {
    if (!data) return null;
    const daily = data.daily ?? [];
    const pv = daily.map((d) => d.pageviews);
    const vi = daily.map((d) => d.visitors);
    const pages = data.topPages ?? [];
    const topPath = pages[0];
    const countries = data.countries ?? [];
    const topCountry = countries[0];
    const topEvent = (data.customEvents ?? [])[0];
    const devices = data.devices ?? [];
    const mobileShare =
      devices.length && data.totals?.pageviews
        ? (devices.reduce((s, d) => s + (/mobile/i.test(d.name) ? d.pageviews : 0), 0) /
            data.totals.pageviews) *
          100
        : 0;

    // The API groups by hour-of-day (UTC) across the whole window, so this is
    // a single 24-hour traffic profile rather than a day-of-week matrix.
    const profile = (data.hourly ?? []).map((h) => ({
      hour: h.hour,
      pageviews: h.pageviews,
      visitors: h.visitors,
    }));
    const peak = profile.reduce(
      (a, b) => (b.pageviews > a.pageviews ? b : a),
      profile[0] ?? { hour: 0, pageviews: 0, visitors: 0 }
    ) ?? { hour: 0, pageviews: 0, visitors: 0 };

    return {
      daily,
      pv,
      vi,
      pvDelta: splitDelta(pv),
      viDelta: splitDelta(vi),
      pages,
      topPath,
      countries,
      topCountry,
      mobileShare,
      topEvent,
      profile,
      peak,
      referrers: (data.referrers ?? []).filter((r) => r.name && r.name.toLowerCase() !== 'direct'),
    };
  }, [data]);

  if (loading && !data) {
    return (
      <div className="grid place-items-center py-16 text-[var(--muted)]">
        <RefreshCw size={18} className="animate-spin" />
      </div>
    );
  }
  if (failed || !data) {
    return (
      <Card className="p-6 text-center">
        <p className="text-[calc(13px_*_var(--font-scale,_1))] text-[var(--danger)]">
          Could not load Vercel analytics. Check your admin session and try again.
        </p>
        <Button variant="outline" size="sm" className="mt-4" onClick={onRetry}>
          <RefreshCw size={14} /> Retry
        </Button>
      </Card>
    );
  }
  if (!data.configured) {
    return (
      <Card className="p-6 text-center">
        <Badge variant="secondary" className="mb-3">
          Not configured
        </Badge>
        <p className="text-[calc(13px_*_var(--font-scale,_1))] text-[var(--muted)]">
          Vercel analytics is not set up yet. Create a Vercel access token at{' '}
          <span className="font-mono text-[calc(12px_*_var(--font-scale,_1))]">
            vercel.com/account/tokens
          </span>{' '}
          and set it as the{' '}
          <span className="font-mono text-[calc(12px_*_var(--font-scale,_1))]">VERCEL_TOKEN</span>{' '}
          edge-function secret.
        </p>
      </Card>
    );
  }
  if (data.error || !data.totals || !model) {
    return (
      <Card className="p-6 text-center">
        <p className="text-[calc(13px_*_var(--font-scale,_1))] text-[var(--danger)]">
          {data.error ?? 'Vercel analytics returned no data.'}
        </p>
        <Button variant="outline" size="sm" className="mt-4" onClick={onRetry}>
          <RefreshCw size={14} /> Retry
        </Button>
      </Card>
    );
  }

  const t = data.totals;

  return (
    <div className="space-y-5">
      <p className="text-[calc(12px_*_var(--font-scale,_1))] text-[var(--muted)]">
        Vercel Web Analytics for {data.windowDays ? `the last ${data.windowDays} days` : 'all time'}{' '}
        (production traffic).
      </p>

      <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
        <StatCard
          label="Pageviews"
          value={formatCompact(t.pageviews)}
          hint={`${num(t.pageviews)} total`}
          spark={model.pv}
          sparkColor={CHART_COLORS[0]}
          delta={<Delta {...model.pvDelta} />}
          icon={<MousePointerClick size={14} className="text-[var(--muted)]" />}
        />
        <StatCard
          label="Visitors"
          value={formatCompact(t.visitors)}
          hint="unique visitors"
          spark={model.vi}
          sparkColor={CHART_COLORS[2]}
          delta={<Delta {...model.viDelta} />}
          icon={<Users size={14} className="text-[var(--muted)]" />}
        />
        <StatCard
          label="Custom events"
          value={formatCompact(t.customEvents)}
          hint={model.topEvent ? `top: ${model.topEvent.name}` : 'from track()'}
          spark={(data.customEvents ?? []).map((e) => e.count)}
          sparkColor={CHART_COLORS[3]}
          icon={<Globe2 size={14} className="text-[var(--muted)]" />}
        />
        <StatCard
          label="Top page"
          value={model.topPath ? truncateMiddle(model.topPath.name, 26) : '—'}
          hint={
            model.topPath ? `${pct(model.topPath.pageviews, t.pageviews)} of pageviews` : undefined
          }
          icon={<MonitorSmartphone size={14} className="text-[var(--muted)]" />}
        />
        <StatCard
          label="Top country"
          value={model.topCountry?.name ?? '—'}
          hint={model.topCountry ? `${num(model.topCountry.visitors)} visitors` : undefined}
          icon={<Globe2 size={14} className="text-[var(--muted)]" />}
        />
        <StatCard
          label="Mobile share"
          value={`${model.mobileShare.toFixed(0)}%`}
          hint="of pageviews"
          icon={<MonitorSmartphone size={14} className="text-[var(--muted)]" />}
        />
      </div>

      {data.windows && (
        <ChartCard
          title="Traffic windows"
          description="Production pageviews and unique visitors per window."
        >
          <div className="grid grid-cols-1 gap-5 sm:grid-cols-3">
            {(
              [
                ['day', 'Last 24 hours'],
                ['week', 'Last 7 days'],
                ['month', 'Last 30 days'],
              ] as const
            ).map(([key, label]) => {
              const w = data.windows?.[key];
              return (
                <div key={key} className="rounded-lg border border-[var(--line)] p-5">
                  <p className="text-[calc(11px_*_var(--font-scale,_1))] font-semibold uppercase tracking-wide text-[var(--muted)]">
                    {label}
                  </p>
                  <p className="mt-2 text-3xl font-bold tabular-nums">
                    {w ? formatCompact(w.pageviews) : '—'}
                  </p>
                  <p className="mt-0.5 text-[calc(11px_*_var(--font-scale,_1))] text-[var(--muted)]">
                    {w ? `${num(w.visitors)} visitors` : 'unavailable'}
                  </p>
                </div>
              );
            })}
          </div>
        </ChartCard>
      )}

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-3">
        <ChartCard
          title={trafficMode === 'daily' ? 'Daily traffic' : 'Hourly profile'}
          description={
            trafficMode === 'daily'
              ? 'Pageviews and visitors per day.'
              : `Average hourly pattern. Peak at ${String(model.peak.hour).padStart(2, '0')}:00.`
          }
          className="xl:col-span-2"
          actions={
            <SegmentedControl
              value={trafficMode}
              onChange={setTrafficMode}
              options={[
                { value: 'daily', label: 'Daily' },
                { value: 'hourly', label: 'Hourly' },
              ]}
            />
          }
        >
          {trafficMode === 'daily' ? (
            <LineAreaChart
              data={model.daily.map((d) => ({
                label: shortDate(d.date),
                pageviews: d.pageviews,
                visitors: d.visitors,
              }))}
              series={[
                { key: 'pageviews', label: 'Pageviews', color: CHART_COLORS[0] },
                { key: 'visitors', label: 'Visitors', color: CHART_COLORS[2] },
              ]}
              height={250}
            />
          ) : (
            <LineAreaChart
              data={model.profile.map((h) => ({
                label: `${String(h.hour).padStart(2, '0')}:00`,
                pageviews: h.pageviews,
                visitors: h.visitors,
              }))}
              series={[
                { key: 'pageviews', label: 'Pageviews', color: CHART_COLORS[0] },
                { key: 'visitors', label: 'Visitors', color: CHART_COLORS[2] },
              ]}
              height={250}
              showDots
            />
          )}
        </ChartCard>
        <ChartCard title="Top pages" description="Most visited paths in the window.">
          <div className="mb-3 flex justify-end">
            <SegmentedControl
              value={pageMetric}
              onChange={setPageMetric}
              options={[
                { value: 'pageviews', label: 'Views' },
                { value: 'visitors', label: 'Visitors' },
              ]}
            />
          </div>
          <RankBars
            rows={toRank(model.pages, pageMetric).map((r) => ({
              name: truncateMiddle(r.name, 34),
              value: r.value,
              secondary: r.secondary,
            }))}
            formatValue={formatCompact}
          />
        </ChartCard>
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <ChartCard title="Countries" description="Pageviews by country.">
          <BarList
            rows={toBarList(
              model.countries.map((c) => ({
                name: c.name,
                value: pageMetric === 'pageviews' ? c.pageviews : c.visitors,
              }))
            )}
            formatValue={formatCompact}
            secondary={(r) => {
              const c = model.countries.find((x) => x.name === r.name);
              return c
                ? `${num(c.visitors)} visitors · ${pct(c.pageviews, t.pageviews)} of views`
                : null;
            }}
          />
        </ChartCard>
        <ChartCard title="Devices" description="Pageviews by device type.">
          <BarList
            rows={toBarList(
              (data.devices ?? []).map((d) => ({
                name: d.name,
                value: pageMetric === 'pageviews' ? d.pageviews : d.visitors,
              }))
            )}
            formatValue={formatCompact}
            secondary={(r) => {
              const d = (data.devices ?? []).find((x) => x.name === r.name);
              return d ? `${num(d.visitors)} visitors` : null;
            }}
          />
        </ChartCard>
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
        <ChartCard title="Browsers" description="Top browsers by pageviews.">
          <RankBars
            rows={toRank(data.browsers, 'pageviews', 8).map((r) => ({
              name: r.name,
              value: r.value,
              secondary: r.secondary,
            }))}
            formatValue={formatCompact}
          />
        </ChartCard>
        <ChartCard title="Operating systems" description="Top OS by pageviews.">
          <RankBars
            rows={toRank(data.os, 'pageviews', 8).map((r) => ({
              name: r.name,
              value: r.value,
              secondary: r.secondary,
            }))}
            formatValue={formatCompact}
          />
        </ChartCard>
        <ChartCard
          title="Referrers"
          description="External sites sending traffic (direct excluded)."
        >
          <RankBars
            rows={model.referrers.map((r, i) => ({
              name: r.name.replace(/^www\./, ''),
              value: pageMetric === 'pageviews' ? r.pageviews : r.visitors,
              color: CHART_COLORS[(i + 5) % CHART_COLORS.length],
              secondary: `${num(r.pageviews)} views · ${num(r.visitors)} visitors`,
            }))}
            formatValue={formatCompact}
            emptyText="No external referrers recorded."
          />
        </ChartCard>
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <ChartCard
          title="Audience mix"
          description="Share of pageviews by device, country and browser."
          actions={
            <DonutChart
              slices={(data.devices ?? []).slice(0, 5).map((d, i) => ({
                name: d.name,
                value: d.pageviews,
                color: CHART_COLORS[i],
              }))}
              size={132}
              thickness={16}
              centerValue={formatCompact(t.pageviews)}
              centerLabel="views"
            />
          }
        >
          <div className="mt-4">
            <MetricTable
              columns={[
                { key: 'dim', label: 'Dimension' },
                { key: 'top', label: 'Top value', align: 'right' },
                { key: 'share', label: 'Share', align: 'right' },
              ]}
              rows={[
                {
                  dim: 'Country',
                  top: model.topCountry?.name ?? '—',
                  share: model.topCountry ? pct(model.topCountry.pageviews, t.pageviews) : '—',
                },
                {
                  dim: 'Browser',
                  top: data.browsers?.[0]?.name ?? '—',
                  share: data.browsers?.[0] ? pct(data.browsers[0].pageviews, t.pageviews) : '—',
                },
                {
                  dim: 'OS',
                  top: data.os?.[0]?.name ?? '—',
                  share: data.os?.[0] ? pct(data.os[0].pageviews, t.pageviews) : '—',
                },
                {
                  dim: 'Device',
                  top: data.devices?.[0]?.name ?? '—',
                  share: data.devices?.[0] ? pct(data.devices[0].pageviews, t.pageviews) : '—',
                },
              ]}
            />
          </div>
        </ChartCard>

        <ChartCard title="Hourly activity" description="Pageviews by hour of day (UTC).">
          <BarList
            rows={model.profile
              .filter((h) => h.pageviews > 0)
              .sort((a, b) => b.pageviews - a.pageviews)
              .slice(0, 8)
              .map((h) => ({
                name: `${String(h.hour).padStart(2, '0')}:00`,
                value: h.pageviews,
              }))}
            formatValue={formatCompact}
            secondary={(r) => {
              const h = model.profile.find(
                (p) => `${String(p.hour).padStart(2, '0')}:00` === r.name
              );
              return h ? `${num(h.visitors)} visitors` : null;
            }}
            emptyText="No hourly data."
          />
        </ChartCard>
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <ChartCard title="Custom events" description="Events sent with Vercel track().">
          <BarList
            rows={(data.customEvents ?? []).map((e) => ({ name: e.name, value: e.count }))}
            formatValue={formatCompact}
            secondary={(r) => `${num(r.value)} events`}
            emptyText="No custom events recorded yet."
          />
        </ChartCard>
        <ChartCard title="Feature usage (custom events)" description="eventData/feature breakdown.">
          <RankBars
            rows={(data.featureUsage ?? []).map((f, i) => ({
              name: f.name.replace(/_/g, ' '),
              value: f.count,
              color: CHART_COLORS[(i + 3) % CHART_COLORS.length],
            }))}
            formatValue={formatCompact}
            emptyText="No feature events recorded yet."
          />
        </ChartCard>
      </div>

      <ChartCard title="All pages" description="Full requestPath breakdown (top 25).">
        <MetricTable
          columns={[
            { key: 'path', label: 'Path' },
            { key: 'views', label: 'Views', align: 'right' },
            { key: 'visitors', label: 'Visitors', align: 'right' },
            { key: 'share', label: 'Share', align: 'right' },
          ]}
          rows={(data.topPages ?? []).map((p) => ({
            path: (
              <span className="font-mono text-[calc(11.5px_*_var(--font-scale,_1))]">{p.name}</span>
            ),
            views: num(p.pageviews),
            visitors: num(p.visitors),
            share: pct(p.pageviews, t.pageviews),
          }))}
        />
      </ChartCard>
    </div>
  );
}

function pct(part: number, total: number): string {
  if (!total) return '0%';
  const p = (part / total) * 100;
  return `${p >= 10 || Number.isInteger(p) ? p.toFixed(0) : p.toFixed(1)}%`;
}
