import { useMemo, useState } from 'react';
import {
  Activity,
  AppWindow,
  CalendarDays,
  RefreshCw,
  UserCheck,
  UserPlus,
  Users,
  Wifi,
} from 'lucide-react';
import type { AdminAnalytics } from '../../service';
import { Button } from '../../../../shared/components/ui/button';
import { Card } from '../../../../shared/components/ui/card';
import { CHART_COLORS, DonutChart, LineAreaChart, SegmentedControl } from './charts';
import {
  ChartCard,
  Delta,
  formatCompact,
  formatLastSeen,
  formatNumber,
  MetricTable,
  RankBars,
  shortDate,
  splitDelta,
  StatCard,
} from './shared';

function fillDaily(
  daily: AdminAnalytics['daily'],
  signups: AdminAnalytics['dailySignups'],
  windowDays: number
) {
  const byDate = new Map(daily.map((d) => [d.date, d]));
  const signupByDate = new Map(signups.map((s) => [s.date, s.count]));
  const start = new Date(Date.now() - (windowDays - 1) * 864e5);
  start.setUTCHours(0, 0, 0, 0);
  const rows: {
    date: string;
    active: number;
    events: number;
    newActors: number;
    signups: number;
  }[] = [];
  for (let i = 0; i < windowDays; i++) {
    const d = new Date(start.getTime() + i * 864e5).toISOString().slice(0, 10);
    const row = byDate.get(d);
    rows.push({
      date: d,
      active: row?.active ?? 0,
      events: row?.events ?? 0,
      newActors: row?.newActors ?? 0,
      signups: signupByDate.get(d) ?? 0,
    });
  }
  return rows;
}

const niceProvider = (p: string) =>
  ({ email: 'Email', google: 'Google', github: 'GitHub', apple: 'Apple', unknown: 'Unknown' })[
    p.toLowerCase()
  ] ?? p;

export function InAppAnalytics({
  data,
  failed,
  loading,
  onRetry,
}: {
  data: AdminAnalytics | null;
  failed: boolean;
  loading: boolean;
  onRetry: () => void;
}) {
  const [metric, setMetric] = useState<'active' | 'events'>('active');

  const model = useMemo(() => {
    if (!data) return null;
    const daily = fillDaily(data.daily, data.dailySignups, data.windowDays);
    const eventsSeries = data.eventsByName.slice(0, 8);
    const eventNames = eventsSeries.map((e) => e.name);
    const features = Object.entries(
      data.daily.reduce<Record<string, number>>((acc, d) => {
        for (const [k, v] of Object.entries(d.features)) acc[k] = (acc[k] ?? 0) + v;
        return acc;
      }, {})
    )
      .map(([name, value]) => ({ name, value }))
      .sort((a, b) => b.value - a.value)
      .slice(0, 10);

    return {
      daily,
      eventsSeries,
      eventNames,
      features,
      activeDelta: splitDelta(daily.map((d) => d.active)),
      eventDelta: splitDelta(daily.map((d) => d.events)),
      newDelta: splitDelta(daily.map((d) => d.newActors)),
      signupDelta: splitDelta(daily.map((d) => d.signups)),
      topFeatureTotal: features.reduce((s, f) => s + f.value, 0),
      topEventTotal: eventsSeries.reduce((s, e) => s + e.count, 0),
    };
  }, [data]);

  if (loading && !data) {
    return (
      <div className="grid place-items-center py-16 text-[var(--muted)]">
        <RefreshCw size={18} className="animate-spin" />
      </div>
    );
  }
  if (failed || !data || !model) {
    return (
      <Card className="p-6 text-center">
        <p className="text-[calc(13px_*_var(--font-scale,_1))] text-[var(--danger)]">
          Could not load in-app analytics. Check your admin session and try again.
        </p>
        <Button variant="outline" size="sm" className="mt-4" onClick={onRetry}>
          <RefreshCw size={14} /> Retry
        </Button>
      </Card>
    );
  }

  const { totals } = data;
  const rangeLabel = data.rangeDays ? `the last ${data.rangeDays} days` : 'all time';
  const lastEvent = totals.lastEventAt ? formatLastSeen(totals.lastEventAt) : '—';
  const newShare = totals.uniqueActors
    ? Math.round(((totals.uniqueActors - totals.returningActors) / totals.uniqueActors) * 100)
    : 0;

  return (
    <div className="space-y-5">
      <p className="text-[calc(12px_*_var(--font-scale,_1))] text-[var(--muted)]">
        Product analytics for {rangeLabel}
        {data.truncated ? ' (row cap reached — showing most recent events)' : ''}.
      </p>

      <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        <StatCard
          label="Users online"
          value={data.presence ? formatNumber(data.presence.usersOnline) : '—'}
          hint={
            data.presence
              ? `${data.presence.devicesOnline} active device${data.presence.devicesOnline === 1 ? '' : 's'} · seen in last ${data.presence.windowMinutes} min`
              : 'requires updated admin-analytics function'
          }
          icon={<Wifi size={14} className="text-[var(--muted)]" />}
        />
        <StatCard
          label="Total events"
          value={formatCompact(totals.events)}
          hint={`${totals.events.toLocaleString()} tracked`}
          spark={model.daily.map((d) => d.events)}
          sparkColor={CHART_COLORS[0]}
          delta={<Delta {...model.eventDelta} />}
          icon={<Activity size={14} className="text-[var(--muted)]" />}
        />
        <StatCard
          label="Daily active"
          value={formatCompact(Math.max(...model.daily.map((d) => d.active), 0))}
          hint="peak actors in a day"
          spark={model.daily.map((d) => d.active)}
          sparkColor={CHART_COLORS[2]}
          delta={<Delta {...model.activeDelta} />}
          icon={<Users size={14} className="text-[var(--muted)]" />}
        />
        <StatCard
          label="Weekly active"
          value={data.activity ? formatNumber(data.activity.wau) : '—'}
          hint={
            data.activity
              ? `unique actors · ${formatNumber(data.activity.dau)} today · ${formatNumber(data.activity.registeredActive)} registered`
              : 'requires updated admin-analytics function'
          }
          icon={<Users size={14} className="text-[var(--muted)]" />}
        />
        <StatCard
          label="Monthly active"
          value={data.activity ? formatNumber(data.activity.mau) : '—'}
          hint={data.activity ? 'unique actors, trailing 30 days' : undefined}
          icon={<Users size={14} className="text-[var(--muted)]" />}
        />
        <StatCard
          label="Unique actors"
          value={formatNumber(totals.uniqueActors)}
          hint={`${newShare}% new in window`}
          delta={
            <Delta
              current={totals.uniqueActors - totals.returningActors}
              previous={totals.returningActors}
            />
          }
          icon={<UserCheck size={14} className="text-[var(--muted)]" />}
        />
        <StatCard
          label="New actors"
          value={formatNumber(totals.uniqueActors - totals.returningActors)}
          hint="first seen in window"
          spark={model.daily.map((d) => d.newActors)}
          sparkColor={CHART_COLORS[1]}
          delta={<Delta {...model.newDelta} />}
          icon={<UserPlus size={14} className="text-[var(--muted)]" />}
        />
        <StatCard
          label="Total users"
          value={formatNumber(totals.registeredUsers)}
          hint={`${totals.activeUsers} active · ${totals.signups} signups in ${rangeLabel}`}
          spark={model.daily.map((d) => d.signups)}
          sparkColor={CHART_COLORS[3]}
          delta={<Delta {...model.signupDelta} />}
          icon={<AppWindow size={14} className="text-[var(--muted)]" />}
        />
        <StatCard
          label="Last event"
          value={lastEvent}
          hint={totals.lastEventAt ? new Date(totals.lastEventAt).toLocaleString() : undefined}
          icon={<CalendarDays size={14} className="text-[var(--muted)]" />}
        />
      </div>

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-3">
        <ChartCard
          title="Daily activity"
          description="Unique actors and events per day."
          className="xl:col-span-2"
          actions={
            <SegmentedControl
              value={metric}
              onChange={setMetric}
              options={[
                { value: 'active', label: 'Active users' },
                { value: 'events', label: 'Events' },
              ]}
            />
          }
        >
          <LineAreaChart
            data={model.daily.map((d) => ({
              label: shortDate(d.date),
              [metric === 'active' ? 'active' : 'events']:
                metric === 'active' ? d.active : d.events,
            }))}
            series={[
              {
                key: metric === 'active' ? 'active' : 'events',
                label: metric === 'active' ? 'Active users' : 'Events',
                color: metric === 'active' ? CHART_COLORS[2] : CHART_COLORS[0],
              },
            ]}
            height={240}
          />
        </ChartCard>
        <ChartCard
          title="New actors & signups"
          description="First-time visitors and auth signups per day."
        >
          <LineAreaChart
            data={model.daily.map((d) => ({
              label: shortDate(d.date),
              newActors: d.newActors,
              signups: d.signups,
            }))}
            series={[
              { key: 'newActors', label: 'New actors', color: CHART_COLORS[1] },
              { key: 'signups', label: 'Signups', color: CHART_COLORS[3] },
            ]}
            height={240}
          />
        </ChartCard>
      </div>

      <ChartCard
        title="Traffic"
        description="Fixed trailing windows — unique actors (registered + anonymous) and events."
      >
        <div className="grid grid-cols-1 gap-5 sm:grid-cols-3">
          {(
            [
              ['day', 'Last 24 hours'],
              ['week', 'Last 7 days'],
              ['month', 'Last 30 days'],
            ] as const
          ).map(([key, label]) => {
            const w = data.traffic?.[key];
            return (
              <div key={key} className="rounded-lg border border-[var(--line)] p-5">
                <p className="text-[calc(11px_*_var(--font-scale,_1))] font-semibold uppercase tracking-wide text-[var(--muted)]">
                  {label}
                </p>
                <p className="mt-2 text-3xl font-bold tabular-nums">
                  {w ? formatNumber(w.actors) : '—'}
                </p>
                <p className="mt-0.5 text-[calc(11px_*_var(--font-scale,_1))] text-[var(--muted)]">
                  {w
                    ? `${formatNumber(w.events)} events · ${formatNumber(w.registeredActors)} registered`
                    : 'requires updated admin-analytics function'}
                </p>
              </div>
            );
          })}
        </div>
      </ChartCard>

      {(data.cohorts?.length || data.conversion || data.opsHealth?.length) && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
          {data.cohorts && data.cohorts.length > 0 && (
            <ChartCard
              title="Retention cohorts"
              description="Registered users grouped by first-activity week; % active N days later."
              className="lg:col-span-2"
            >
              <MetricTable
                columns={[
                  { key: 'cohort', label: 'Cohort' },
                  { key: 'size', label: 'Users', align: 'right' },
                  { key: 'd1', label: 'D1', align: 'right' },
                  { key: 'd7', label: 'D7', align: 'right' },
                  { key: 'd30', label: 'D30', align: 'right' },
                ]}
                rows={data.cohorts.map((c) => ({
                  cohort: shortDate(c.cohort),
                  size: formatNumber(c.size),
                  d1: c.d1 === null ? '—' : `${c.d1}%`,
                  d7: c.d7 === null ? '—' : `${c.d7}%`,
                  d30: c.d30 === null ? '—' : `${c.d30}%`,
                }))}
              />
            </ChartCard>
          )}
          <div className="space-y-5">
            {data.conversion && (
              <ChartCard
                title="Anonymous → account"
                description="Pseudonymous visitors who later registered."
              >
                <p className="text-3xl font-bold tabular-nums">
                  {formatNumber(data.conversion.linkedActors)}
                </p>
                <p className="mt-1 text-[calc(12px_*_var(--font-scale,_1))] text-[var(--muted)]">
                  {data.conversion.rate === null
                    ? 'No anonymous actors in this window.'
                    : `${data.conversion.rate}% of ${formatNumber(data.conversion.anonymousActorsInWindow)} anonymous actors converted`}
                </p>
              </ChartCard>
            )}
            {data.opsHealth && data.opsHealth.length > 0 && (
              <ChartCard title="Ops health" description="Telemetry events, last 30 days.">
                <MetricTable
                  columns={[
                    { key: 'name', label: 'Event' },
                    { key: 'count', label: 'Count', align: 'right' },
                    { key: 'errors', label: 'Errors', align: 'right' },
                    { key: 'avg', label: 'Avg ms', align: 'right' },
                    { key: 'p95', label: 'P95 ms', align: 'right' },
                  ]}
                  rows={data.opsHealth.slice(0, 8).map((o) => ({
                    name: o.name.replace(/_/g, ' '),
                    count: formatNumber(o.count),
                    errors: o.errors ? formatNumber(o.errors) : '—',
                    avg: o.avgDurationMs === null ? '—' : formatNumber(o.avgDurationMs),
                    p95: o.p95DurationMs === null ? '—' : formatNumber(o.p95DurationMs),
                  }))}
                />
              </ChartCard>
            )}
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <ChartCard
          title="Events by name"
          description={`${formatCompact(model.topEventTotal)} events across the top ${model.eventsSeries.length} names.`}
          actions={
            model.eventsSeries.length > 0 && (
              <DonutChart
                slices={model.eventsSeries.slice(0, 6).map((e, i) => ({
                  name: e.name.replace(/_/g, ' '),
                  value: e.count,
                  color: CHART_COLORS[i],
                }))}
                size={132}
                thickness={16}
                centerValue={formatCompact(model.topEventTotal)}
                centerLabel="events"
              />
            )
          }
        >
          <div className={model.eventsSeries.length > 0 ? 'mt-4' : ''}>
            <RankBars
              rows={model.eventsSeries.map((e, i) => ({
                name: e.name.replace(/_/g, ' '),
                value: e.count,
                color: CHART_COLORS[i],
              }))}
            />
          </div>
        </ChartCard>
        <ChartCard
          title="Top features used"
          description="feature_used and import_completed payloads."
        >
          <RankBars
            rows={model.features.map((f, i) => ({
              name: f.name.replace(/_/g, ' '),
              value: f.value,
              color: CHART_COLORS[(i + 4) % CHART_COLORS.length],
            }))}
          />
        </ChartCard>
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
        <ChartCard title="Platforms" description="Events by client platform.">
          <MetricTable
            columns={[
              { key: 'name', label: 'Platform' },
              { key: 'events', label: 'Events', align: 'right' },
              { key: 'users', label: 'Users', align: 'right' },
              { key: 'retention', label: 'Returning', align: 'right' },
            ]}
            rows={data.platforms.map((p) => ({
              name: p.name,
              events: formatNumber(p.count),
              users: formatNumber(p.users ?? 0),
              retention: p.users
                ? `${Math.round(((p.users - (p.singleSessionUsers ?? 0)) / p.users) * 100)}%`
                : '—',
            }))}
          />
        </ChartCard>
        <ChartCard title="App versions" description="Events by reported app version.">
          <MetricTable
            columns={[
              { key: 'name', label: 'Version' },
              { key: 'events', label: 'Events', align: 'right' },
              { key: 'users', label: 'Users', align: 'right' },
              { key: 'seen', label: 'Last seen', align: 'right' },
            ]}
            rows={data.appVersions.map((v) => ({
              name: v.name,
              events: formatNumber(v.count),
              users: formatNumber(v.users ?? 0),
              seen: formatLastSeen(v.lastSeen),
            }))}
          />
        </ChartCard>
        <ChartCard title="Signup providers" description="Auth signups by provider.">
          <RankBars
            rows={data.signupPlatforms.map((p, i) => ({
              name: niceProvider(p.name),
              value: p.count,
              color: CHART_COLORS[(i + 7) % CHART_COLORS.length],
            }))}
            emptyText="No signups in this window."
          />
        </ChartCard>
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <ChartCard title="Platform mix" description="Share of events per platform.">
          <DonutChart
            slices={data.platforms.slice(0, 6).map((p, i) => ({
              name: p.name,
              value: p.count,
              color: CHART_COLORS[i],
            }))}
            size={150}
            centerValue={formatCompact(totals.events)}
            centerLabel="events"
          />
        </ChartCard>
        <ChartCard title="Version adoption" description="Share of events per app version.">
          <DonutChart
            slices={data.appVersions.slice(0, 6).map((v, i) => ({
              name: v.name,
              value: v.count,
              color: CHART_COLORS[(i + 2) % CHART_COLORS.length],
            }))}
            size={150}
            centerValue={formatCompact(totals.events)}
            centerLabel="events"
          />
        </ChartCard>
      </div>

      <p className="text-[calc(11px_*_var(--font-scale,_1))] text-[var(--muted)]">
        Anonymous visitors are counted by a pseudonymous id; no bookmark contents or personal data
        are collected.
      </p>
    </div>
  );
}
