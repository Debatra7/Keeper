import { describe, it, expect, beforeEach, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  rpc: vi.fn(),
  vercelTrack: vi.fn(),
  insert: vi.fn(),
  updateEq: vi.fn(),
  selectLimit: vi.fn(),
  deleteLt: vi.fn(),
  deleteEq: vi.fn(),
  deleteSelect: vi.fn(),
  getUser: vi.fn(),
}));

vi.mock('@vercel/analytics', () => ({ track: mocks.vercelTrack }));

vi.mock('../../infrastructure/supabase/client', () => ({
  isSupabaseConfigured: true,
  supabase: {
    auth: { getUser: mocks.getUser },
    from: (table: string) => {
      void table;
      return {
        select: () => ({
          order: () => ({ limit: mocks.selectLimit }),
        }),
        update: () => ({ eq: mocks.updateEq }),
        insert: mocks.insert,
        delete: () => ({
          lt: mocks.deleteLt,
          eq: mocks.deleteEq,
          gte: () => ({ select: mocks.deleteSelect }),
          select: mocks.deleteSelect,
        }),
      };
    },
  },
  rpc: mocks.rpc,
}));

import { db, kvGet, kvSet } from '../../infrastructure/local-store/db';
import {
  listNotifications,
  markNotificationRead,
  notifySelf,
} from '../../features/notifications/service';
import {
  logActivity,
  listActivity,
  deleteActivityEvent,
  clearActivity,
  initActivityLogging,
} from '../../features/activity/service';
import { track, flush, trackTelemetry, flushTelemetry } from '../../features/analytics/service';
import { queueMutation } from '../../infrastructure/sync-engine/engine';
import { AUTOMATED_SYNC_KEY, DEVICE_ID_KEY, SYNC_ENABLED_KEY } from '../../shared/constants/config';

const TABLES = [
  db.categories,
  db.bookmarks,
  db.memberships,
  db.widgets,
  db.widgetData,
  db.lists,
  db.listItems,
  db.themes,
  db.profile,
  db.settings,
  db.userData,
  db.kv,
  db.mutations,
] as const;

const flushMicrotasks = () => new Promise((r) => setTimeout(r, 0));

beforeEach(async () => {
  await Promise.all(TABLES.map((t) => t.clear()));
  mocks.vercelTrack.mockClear();
  for (const m of [
    mocks.rpc,
    mocks.insert,
    mocks.updateEq,
    mocks.selectLimit,
    mocks.deleteLt,
    mocks.deleteEq,
    mocks.deleteSelect,
    mocks.getUser,
  ]) {
    m.mockReset();
  }
  mocks.getUser.mockResolvedValue({ data: { user: { id: 'user-1' } } });
  mocks.insert.mockResolvedValue({ error: null });
  mocks.updateEq.mockResolvedValue({ error: null });
  mocks.selectLimit.mockResolvedValue({ data: [], error: null });
  mocks.deleteLt.mockResolvedValue({ error: null });
  mocks.deleteEq.mockResolvedValue({ error: null });
  mocks.deleteSelect.mockResolvedValue({ data: [], error: null });
  await kvSet(SYNC_ENABLED_KEY, false);
  await kvSet(AUTOMATED_SYNC_KEY, false);
  await kvSet(DEVICE_ID_KEY, 'dev-1');
});

describe('notifications service', () => {
  it('listNotifications maps server rows', async () => {
    mocks.selectLimit.mockResolvedValueOnce({
      data: [
        {
          id: 'n1',
          notification_type: 'sync',
          title: 'Synced',
          body: 'All good',
          data: { a: 1 },
          read_at: null,
          created_at: '2026-01-01',
        },
      ],
      error: null,
    });
    const list = await listNotifications();
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({
      id: 'n1',
      type: 'sync',
      title: 'Synced',
      body: 'All good',
      readAt: null,
    });
  });

  it('listNotifications returns [] on error', async () => {
    mocks.selectLimit.mockResolvedValueOnce({ data: null, error: new Error('rls') });
    expect(await listNotifications()).toEqual([]);
  });

  it('markNotificationRead updates read_at', async () => {
    await markNotificationRead('n1');
    expect(mocks.updateEq).toHaveBeenCalled();
  });

  it('notifySelf inserts a row for the current user', async () => {
    await notifySelf('info', 'Title', 'Body', { k: 'v' });
    expect(mocks.insert).toHaveBeenCalledWith(
      expect.objectContaining({
        user_id: 'user-1',
        notification_type: 'info',
        title: 'Title',
        body: 'Body',
        data: { k: 'v' },
      })
    );
  });

  it('notifySelf no-ops when signed out', async () => {
    mocks.getUser.mockResolvedValueOnce({ data: { user: null } });
    await notifySelf('info', 'T');
    expect(mocks.insert).not.toHaveBeenCalled();
  });
});

describe('activity service', () => {
  it('logActivity truncates summaries and maps fields', async () => {
    await logActivity('test_event', 'x'.repeat(600), 'bookmark', 'b1');
    const row = mocks.insert.mock.calls.at(-1)?.[0] as Record<string, unknown>;
    expect(row.event_type).toBe('test_event');
    expect(row.entity_type).toBe('bookmark');
    expect(row.entity_id).toBe('b1');
    expect((row.summary as string).length).toBe(500);
  });

  it('listActivity maps rows', async () => {
    mocks.selectLimit.mockResolvedValueOnce({
      data: [
        {
          id: 'a1',
          event_type: 'bookmark_insert',
          entity_type: 'bookmark',
          summary: 'Bookmark "X" added',
          created_at: '2026-01-01',
        },
      ],
      error: null,
    });
    const list = await listActivity();
    expect(list[0]).toMatchObject({
      id: 'a1',
      type: 'bookmark_insert',
      summary: 'Bookmark "X" added',
    });
    // retention prune is fired alongside the read
    expect(mocks.deleteLt).toHaveBeenCalledWith('created_at', expect.any(String));
  });

  it('deleteActivityEvent deletes by id', async () => {
    await expect(deleteActivityEvent('a1')).resolves.toBe(true);
    expect(mocks.deleteEq).toHaveBeenCalledWith('id', 'a1');
  });

  it('clearActivity deletes all rows and returns the count', async () => {
    mocks.deleteSelect.mockResolvedValueOnce({
      data: [{ id: 'a1' }, { id: 'a2' }],
      error: null,
    });
    await expect(clearActivity()).resolves.toBe(2);
    expect(mocks.deleteSelect).toHaveBeenCalledWith('id');
  });
});

describe('mutation activity -> activity log', () => {
  it('logs meaningful mutations and skips noisy entity types', async () => {
    initActivityLogging();
    await db.bookmarks.put({
      id: 'bm-1',
      name: 'Cool Site',
      url: 'https://cool.com',
      tags: [],
      metadata: {},
      createdAt: '',
      updatedAt: '',
    });
    mocks.insert.mockClear();

    await queueMutation({
      mutationId: crypto.randomUUID(),
      entityType: 'bookmark',
      entityId: 'bm-1',
      op: 'insert',
      data: {},
    });
    await queueMutation({
      mutationId: crypto.randomUUID(),
      entityType: 'membership',
      entityId: 'bm-1',
      op: 'upsert',
      data: { category_id: 'c1' },
    });
    await queueMutation({
      mutationId: crypto.randomUUID(),
      entityType: 'widget_data',
      entityId: 'w1',
      op: 'upsert',
      data: {},
    });
    // list_item updates are keystroke-noise — skipped
    await queueMutation({
      mutationId: crypto.randomUUID(),
      entityType: 'list_item',
      entityId: 'li1',
      op: 'update',
      data: {},
    });
    await flushMicrotasks();
    await flushMicrotasks();

    const eventTypes = mocks.insert.mock.calls.map(
      (c) => (c[0] as { event_type: string }).event_type
    );
    expect(eventTypes).toContain('bookmark_insert');
    expect(eventTypes).not.toContain('membership_upsert');
    expect(eventTypes).not.toContain('widget_data_upsert');
    expect(eventTypes).not.toContain('list_item_update');
    const bmCall = mocks.insert.mock.calls.find(
      (c) => (c[0] as { event_type: string }).event_type === 'bookmark_insert'
    );
    expect((bmCall?.[0] as { summary?: string } | undefined)?.summary).toContain('Cool Site');
  });
});

describe('analytics service', () => {
  it('batches events and submits via RPC with a stable anonymous id', async () => {
    mocks.rpc.mockResolvedValue({});
    await track('app_open', { source: 'test' });
    await track('feature_used', { feature: 'widgets' });
    await flush();

    expect(mocks.rpc).toHaveBeenCalledWith(
      'keeper_submit_analytics',
      expect.objectContaining({
        p_events: expect.arrayContaining([
          expect.objectContaining({ event_name: 'app_open' }),
          expect.objectContaining({ event_name: 'feature_used' }),
        ]),
      })
    );
    const events = mocks.rpc.mock.calls[0][1].p_events as { anonymous_id: string }[];
    expect(events[0].anonymous_id).toBeTruthy();
    expect(events[0].anonymous_id).toBe(events[1].anonymous_id);
    // persisted for future sessions
    expect(await kvGet('anonAnalyticsId')).toBe(events[0].anonymous_id);
  });

  it('mirrors events to Vercel analytics with flattened primitive properties', async () => {
    await track('feature_used', { feature: 'widgets', nested: { a: 1 } });
    expect(mocks.vercelTrack).toHaveBeenCalledWith(
      'feature_used',
      expect.objectContaining({ feature: 'widgets', app_version: expect.any(String) })
    );
    const props = mocks.vercelTrack.mock.calls[0][1] as Record<string, unknown>;
    expect(typeof props.nested).toBe('string');
  });

  it('drops the batch silently when the RPC fails', async () => {
    mocks.rpc.mockRejectedValue(new Error('offline'));
    await track('sync_error');
    await expect(flush()).resolves.toBeUndefined();
  });

  it('does not call RPC with an empty queue', async () => {
    await flush();
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('batches ops telemetry to keeper_submit_telemetry', async () => {
    mocks.rpc.mockResolvedValue({});
    await trackTelemetry('sync_push', { duration_ms: 120, dimensions: { sent: 3, failed: 0 } });
    await trackTelemetry('asset_upload_failed', { error_code: 'storage_down' });
    await flushTelemetry();

    expect(mocks.rpc).toHaveBeenCalledWith(
      'keeper_submit_telemetry',
      expect.objectContaining({
        p_events: expect.arrayContaining([
          expect.objectContaining({
            event_name: 'sync_push',
            duration_ms: 120,
            dimensions: { sent: 3, failed: 0 },
          }),
          expect.objectContaining({
            event_name: 'asset_upload_failed',
            error_code: 'storage_down',
          }),
        ]),
      })
    );
    // telemetry never touches the product-analytics endpoint or Vercel
    expect(mocks.rpc).not.toHaveBeenCalledWith('keeper_submit_analytics', expect.anything());
    expect(mocks.vercelTrack).not.toHaveBeenCalled();
  });

  it('drops telemetry silently when the RPC fails', async () => {
    mocks.rpc.mockRejectedValue(new Error('offline'));
    await trackTelemetry('sync_pull', { duration_ms: 5 });
    await expect(flushTelemetry()).resolves.toBeUndefined();
  });
});
