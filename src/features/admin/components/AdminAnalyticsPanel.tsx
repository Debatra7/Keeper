import { useCallback, useEffect, useState } from 'react';
import { BarChart3, RefreshCw } from 'lucide-react';
import {
  fetchAdminAnalytics,
  fetchVercelAnalytics,
  type AdminAnalytics,
  type VercelAnalytics,
} from '../service';
import { Badge } from '../../../shared/components/ui/badge';
import { Button } from '../../../shared/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '../../../shared/components/ui/card';
import { Progress } from '../../../shared/components/ui/progress';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '../../../shared/components/ui/table';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../../../shared/components/ui/tabs';

function StatCard({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <Card className="p-4">
      <p className="text-[calc(11px_*_var(--font-scale,_1))] font-semibold uppercase tracking-wide text-[var(--muted)]">
        {label}
      </p>
      <p className="mt-1 text-2xl font-bold tabular-nums">{value}</p>
      {hint && (
        <p className="mt-0.5 text-[calc(11px_*_var(--font-scale,_1))] text-[var(--muted)]">
          {hint}
        </p>
      )}
    </Card>
  );
}

function BarChart({
  rows,
  label,
}: {
  rows: { date: string; a: number; b?: number }[];
  label: string;
}) {
  const max = Math.max(1, ...rows.map((r) => r.a + (r.b ?? 0)));
  if (rows.length === 0) {
    return (
      <p className="mt-3 text-[calc(12px_*_var(--font-scale,_1))] text-[var(--muted)]">
        No activity recorded yet.
      </p>
    );
  }
  return (
    <div>
      <div className="mt-4 flex h-28 items-end gap-[3px]">
        {rows.map((r) => (
          <div
            key={r.date}
            className="group relative flex-1"
            title={`${r.date}: ${r.a}${r.b !== undefined ? ` (+${r.b} visitors)` : ''}`}
          >
            <div
              className="w-full rounded-t bg-[var(--accent)]/70 transition-colors group-hover:bg-[var(--accent)]"
              style={{ height: `${Math.max(4, ((r.a + (r.b ?? 0)) / max) * 100)}%` }}
            />
          </div>
        ))}
      </div>
      <div className="mt-1.5 flex justify-between text-[calc(10px_*_var(--font-scale,_1))] text-[var(--muted)]">
        <span>{rows[0]?.date}</span>
        <span>{label}</span>
        <span>{rows[rows.length - 1]?.date}</span>
      </div>
    </div>
  );
}

function NameCountTable({
  title,
  rows,
  columns,
}: {
  title: string;
  rows: Record<string, string | number>[];
  columns: { key: string; label: string; numeric?: boolean }[];
}) {
  const max = Math.max(
    1,
    ...rows.map((r) => Number(r[columns.find((c) => c.numeric)?.key ?? ''] ?? 0))
  );
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-[calc(14px_*_var(--font-scale,_1))]">{title}</CardTitle>
      </CardHeader>
      <CardContent>
        {rows.length === 0 ? (
          <p className="text-[calc(12px_*_var(--font-scale,_1))] text-[var(--muted)]">
            No data yet.
          </p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                {columns.map((c) => (
                  <TableHead key={c.key} className={c.numeric ? 'text-right' : ''}>
                    {c.label}
                  </TableHead>
                ))}
                <TableHead className="w-1/3">Share</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((r, i) => {
                const numCol = columns.find((c) => c.numeric);
                const numVal = numCol ? Number(r[numCol.key] ?? 0) : 0;
                return (
                  <TableRow key={i}>
                    {columns.map((c) => (
                      <TableCell
                        key={c.key}
                        className={`font-mono text-[calc(11.5px_*_var(--font-scale,_1))] ${c.numeric ? 'text-right tabular-nums' : 'text-[var(--muted)]'}`}
                      >
                        {String(r[c.key] ?? '—')}
                      </TableCell>
                    ))}
                    <TableCell>
                      <Progress value={(numVal / max) * 100} className="h-1.5" />
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}

function LoadingSpinner() {
  return (
    <div className="grid place-items-center py-16 text-[var(--muted)]">
      <RefreshCw size={18} className="animate-spin" />
    </div>
  );
}

function InAppAnalytics({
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
  if (loading && !data) return <LoadingSpinner />;
  if (failed || !data) {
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
  const lastEvent = totals.lastEventAt ? new Date(totals.lastEventAt).toLocaleString() : '—';
  return (
    <div className="space-y-5">
      <p className="text-[calc(12px_*_var(--font-scale,_1))] text-[var(--muted)]">
        Product analytics for the last {data.windowDays} days
        {data.truncated ? ' (row cap reached — showing most recent events)' : ''}.
      </p>
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-5">
        <StatCard label="Total events" value={totals.events.toLocaleString()} />
        <StatCard label="Unique actors" value={totals.uniqueActors.toLocaleString()} />
        <StatCard label="Registered users" value={totals.registeredUsers.toLocaleString()} />
        <StatCard label="Signups (30d)" value={totals.signups30d.toLocaleString()} />
        <StatCard label="Last event" value={lastEvent} hint="most recent tracked event" />
      </div>
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-[calc(14px_*_var(--font-scale,_1))]">
            <BarChart3 size={15} className="text-[var(--accent)]" /> Daily active actors
          </CardTitle>
        </CardHeader>
        <CardContent>
          <BarChart
            rows={data.dailyActive.map((d) => ({ date: d.date, a: d.active }))}
            label="active / day"
          />
        </CardContent>
      </Card>
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <NameCountTable
          title="Events by name"
          rows={data.eventsByName.map(([name, count]) => ({ name, count }))}
          columns={[
            { key: 'name', label: 'Event' },
            { key: 'count', label: 'Count', numeric: true },
          ]}
        />
        <div className="space-y-5">
          <NameCountTable
            title="Platforms"
            rows={data.platforms.map(([name, count]) => ({ name, count }))}
            columns={[
              { key: 'name', label: 'Platform' },
              { key: 'count', label: 'Events', numeric: true },
            ]}
          />
          <NameCountTable
            title="App versions"
            rows={data.appVersions.map(([name, count]) => ({ name, count }))}
            columns={[
              { key: 'name', label: 'Version' },
              { key: 'count', label: 'Events', numeric: true },
            ]}
          />
        </div>
      </div>
      <p className="text-[calc(11px_*_var(--font-scale,_1))] text-[var(--muted)]">
        Anonymous visitors are counted by a pseudonymous id; no bookmark contents or personal data
        are collected.
      </p>
    </div>
  );
}

function VercelAnalyticsView({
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
  if (loading && !data) return <LoadingSpinner />;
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
  if (data.error || !data.totals) {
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
        Vercel Web Analytics for the last {data.windowDays ?? 30} days (production traffic).
      </p>
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <StatCard label="Pageviews" value={t.pageviews.toLocaleString()} />
        <StatCard label="Visitors" value={t.visitors.toLocaleString()} />
        <StatCard label="Custom events" value={t.customEvents.toLocaleString()} />
        <StatCard
          label="Top page"
          value={(data.topPages?.[0]?.name ?? '—').slice(0, 24)}
          hint={data.topPages?.[0] ? `${data.topPages[0].pageviews} pageviews` : undefined}
        />
      </div>
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-[calc(14px_*_var(--font-scale,_1))]">
            <BarChart3 size={15} className="text-[var(--accent)]" /> Daily pageviews
          </CardTitle>
          <CardDescription>Pageviews per day over the selected window.</CardDescription>
        </CardHeader>
        <CardContent>
          <BarChart
            rows={(data.daily ?? []).map((d) => ({ date: d.date, a: d.pageviews, b: d.visitors }))}
            label="views / day"
          />
        </CardContent>
      </Card>
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <NameCountTable
          title="Top pages"
          rows={(data.topPages ?? []).map((r) => ({
            path: r.name,
            pageviews: r.pageviews,
            visitors: r.visitors,
          }))}
          columns={[
            { key: 'path', label: 'Path' },
            { key: 'pageviews', label: 'Views', numeric: true },
            { key: 'visitors', label: 'Visitors', numeric: true },
          ]}
        />
        <div className="space-y-5">
          <NameCountTable
            title="Countries"
            rows={(data.countries ?? []).map((r) => ({
              country: r.name,
              pageviews: r.pageviews,
            }))}
            columns={[
              { key: 'country', label: 'Country' },
              { key: 'pageviews', label: 'Views', numeric: true },
            ]}
          />
          <NameCountTable
            title="Devices"
            rows={(data.devices ?? []).map((r) => ({ device: r.name, pageviews: r.pageviews }))}
            columns={[
              { key: 'device', label: 'Device' },
              { key: 'pageviews', label: 'Views', numeric: true },
            ]}
          />
        </div>
      </div>
      {(data.customEvents ?? []).length > 0 && (
        <NameCountTable
          title="Custom events (Vercel track)"
          rows={(data.customEvents ?? []).map((r) => ({
            event: r.name,
            count: r.count,
            visitors: r.visitors,
          }))}
          columns={[
            { key: 'event', label: 'Event' },
            { key: 'count', label: 'Count', numeric: true },
            { key: 'visitors', label: 'Visitors', numeric: true },
          ]}
        />
      )}
    </div>
  );
}

export function AdminAnalyticsPanel() {
  const [inApp, setInApp] = useState<AdminAnalytics | null>(null);
  const [vercel, setVercel] = useState<VercelAnalytics | null>(null);
  const [inAppFailed, setInAppFailed] = useState(false);
  const [vercelFailed, setVercelFailed] = useState(false);
  const [loading, setLoading] = useState(true);

  const loadInApp = useCallback(async () => {
    setInAppFailed(false);
    const result = await fetchAdminAnalytics();
    if (result) setInApp(result);
    else setInAppFailed(true);
  }, []);

  const loadVercel = useCallback(async () => {
    setVercelFailed(false);
    const result = await fetchVercelAnalytics();
    if (result) setVercel(result);
    else setVercelFailed(true);
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    await Promise.all([loadInApp(), loadVercel()]);
    setLoading(false);
  }, [loadInApp, loadVercel]);

  useEffect(() => {
    void load();
  }, [load]);

  const anyLoading = loading && !inApp && !vercel;

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between">
        <p className="text-[calc(12px_*_var(--font-scale,_1))] text-[var(--muted)]">
          Product analytics and Vercel Web Analytics side by side.
        </p>
        <Button variant="outline" size="sm" onClick={() => void load()} disabled={loading}>
          <RefreshCw size={14} className={loading ? 'animate-spin' : ''} /> Refresh
        </Button>
      </div>
      {anyLoading ? (
        <LoadingSpinner />
      ) : (
        <Tabs defaultValue="inapp">
          <TabsList>
            <TabsTrigger value="inapp">In-app analytics</TabsTrigger>
            <TabsTrigger value="vercel">Vercel analytics</TabsTrigger>
          </TabsList>
          <TabsContent value="inapp" className="mt-5">
            <InAppAnalytics
              data={inApp}
              failed={inAppFailed}
              loading={loading}
              onRetry={() => void loadInApp()}
            />
          </TabsContent>
          <TabsContent value="vercel" className="mt-5">
            <VercelAnalyticsView
              data={vercel}
              failed={vercelFailed}
              loading={loading}
              onRetry={() => void loadVercel()}
            />
          </TabsContent>
        </Tabs>
      )}
    </div>
  );
}
