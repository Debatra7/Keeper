import { useCallback, useEffect, useState } from 'react';
import { BarChart3, RefreshCw } from 'lucide-react';
import {
  fetchAdminAnalytics,
  fetchVercelAnalytics,
  type AdminAnalytics,
  type VercelAnalytics,
} from '../service';
import { Button } from '../../../shared/components/ui/button';
import { Select } from '../../../shared/components/Select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../../../shared/components/ui/tabs';
import { InAppAnalytics } from './admin-analytics/InAppAnalytics';
import { VercelAnalyticsView } from './admin-analytics/VercelAnalyticsView';

const RANGE_OPTIONS = [
  { value: '1', label: 'Last 24 hours' },
  { value: '7', label: 'Last 7 days' },
  { value: '30', label: 'Last 30 days' },
  { value: '90', label: 'Last 90 days' },
  { value: '0', label: 'Lifetime' },
];

export function AdminAnalyticsPanel() {
  const [inApp, setInApp] = useState<AdminAnalytics | null>(null);
  const [vercel, setVercel] = useState<VercelAnalytics | null>(null);
  const [inAppFailed, setInAppFailed] = useState(false);
  const [vercelFailed, setVercelFailed] = useState(false);
  const [loading, setLoading] = useState(true);
  const [rangeDays, setRangeDays] = useState(30);

  const loadInApp = useCallback(async () => {
    setInAppFailed(false);
    const result = await fetchAdminAnalytics(rangeDays);
    if (result) setInApp(result);
    else setInAppFailed(true);
  }, [rangeDays]);

  const loadVercel = useCallback(async () => {
    setVercelFailed(false);
    const result = await fetchVercelAnalytics(rangeDays);
    if (result) setVercel(result);
    else setVercelFailed(true);
  }, [rangeDays]);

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
      <div className="flex items-center justify-between gap-3">
        <p className="flex items-center gap-2 text-[calc(12px_*_var(--font-scale,_1))] text-[var(--muted)]">
          <BarChart3 size={14} className="text-[var(--accent)]" />
          Product analytics and Vercel Web Analytics side by side.
        </p>
        <div className="flex items-center gap-2">
          <Select
            size="sm"
            className="w-36"
            aria-label="Analytics date range"
            value={String(rangeDays)}
            options={RANGE_OPTIONS}
            onChange={(v) => setRangeDays(Number(v))}
          />
          <Button variant="outline" size="sm" onClick={() => void load()} disabled={loading}>
            <RefreshCw size={14} className={loading ? 'animate-spin' : ''} /> Refresh
          </Button>
        </div>
      </div>
      {anyLoading ? (
        <div className="grid place-items-center py-16 text-[var(--muted)]">
          <RefreshCw size={18} className="animate-spin" />
        </div>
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
