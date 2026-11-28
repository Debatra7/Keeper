import { useEffect, useState, type MouseEvent } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  onSyncState,
  syncNow,
  setSyncEnabled,
  setAutomatedSyncEnabled,
  type SyncState,
} from '../../../infrastructure/sync-engine/engine';
import { rpc, isSupabaseConfigured, supabase } from '../../../infrastructure/supabase/client';
import { useAuth } from '../../auth/AuthProvider';
import { db, kvGet, pendingBytes } from '../../../infrastructure/local-store/db';
import { AUTOMATED_SYNC_KEY, SYNC_ENABLED_KEY } from '../../../shared/constants/config';
import type { PendingMutation } from '../../../shared/types/domain';
import { formatBytes, timeAgo } from '../../../shared/utilities/core';
import { useToast } from '../../../shared/components/Toast';
import { ToggleRow } from '../../../shared/components/ToggleRow';
import {
  AlertTriangle,
  Bookmark,
  ChevronDown,
  Copy,
  Database,
  Folder,
  Image as ImageIcon,
  Cloud,
  LayoutGrid,
  Link2,
  List,
  Palette,
  RefreshCw,
  RotateCcw,
  Settings,
  Smartphone,
  Trash2,
  User,
  type LucideIcon,
} from 'lucide-react';
import {
  contextMenuDivider,
  contextMenuItem,
  useContextMenu,
} from '../../../shared/components/AppContextMenu';

// Sync diagnostics (spec §12.6–12.7): status, backlog, errors, devices.

const ENTITY_ICONS: Record<string, LucideIcon> = {
  collection: Folder,
  bookmark: Bookmark,
  membership: Link2,
  widget: LayoutGrid,
  widget_data: Database,
  list: List,
  list_item: List,
  theme: Palette,
  settings: Settings,
  profile: User,
  asset: ImageIcon,
  user_data: Database,
};

const OP_TONES: Record<string, string> = {
  insert: 'border-emerald-400/30 bg-emerald-400/10 text-emerald-300',
  update: 'border-sky-400/30 bg-sky-400/10 text-sky-300',
  delete: 'border-red-400/30 bg-red-400/10 text-red-300',
  upsert: 'border-amber-400/30 bg-amber-400/10 text-amber-300',
};

const PROBLEMS_PAGE = 6;

interface DeviceRow {
  id: string;
  device_label: string | null;
  platform: string;
  app_version: string | null;
  last_seen_at: string;
  registered_at: string;
  revoked_at: string | null;
}

export function SyncDiagnostics({ onClose }: { onClose: () => void }) {
  const { mode } = useAuth();
  const toast = useToast();
  const contextMenu = useContextMenu();
  const [state, setState] = useState<SyncState | null>(null);
  // Live flags — stay in sync with the topbar badge toggles.
  const enabled = useLiveQuery(() => kvGet<boolean>(SYNC_ENABLED_KEY), []) ?? true;
  const autoSync = useLiveQuery(() => kvGet<boolean>(AUTOMATED_SYNC_KEY), []) ?? true;
  const [bytes, setBytes] = useState(0);
  const [devices, setDevices] = useState<DeviceRow[]>([]);
  const [syncing, setSyncing] = useState(false);
  const [showAllProblems, setShowAllProblems] = useState(false);
  const [expandedProblem, setExpandedProblem] = useState<string | null>(null);

  const problemMutations = useLiveQuery(async () => {
    const rows = await db.mutations.filter((m) => m.attempts > 0 || Boolean(m.lastError)).toArray();
    return rows.sort((a, b) => b.attempts - a.attempts || b.createdAt.localeCompare(a.createdAt));
  }, []);

  useEffect(() => onSyncState(setState), []);
  useEffect(() => {
    void pendingBytes().then(setBytes);
  }, [state?.pending, state?.status]);
  useEffect(() => {
    if (mode !== 'authenticated' || !isSupabaseConfigured) return;
    void (async () => {
      if (!supabase) return;
      const { data } = await supabase
        .from('keeper_devices')
        .select('id, device_label, platform, app_version, last_seen_at, registered_at, revoked_at')
        .order('last_seen_at', { ascending: false });
      setDevices((data ?? []) as DeviceRow[]);
    })();
  }, [mode, state?.status]);

  const sync = async () => {
    setSyncing(true);
    try {
      await syncNow();
      toast('success', 'Sync complete');
    } finally {
      setSyncing(false);
    }
  };

  const revoke = async (id: string) => {
    await rpc('keeper_revoke_device', { p_device_id: id });
    setDevices((ds) =>
      ds.map((d) => (d.id === id ? { ...d, revoked_at: new Date().toISOString() } : d))
    );
    toast('success', 'Device revoked');
  };

  const copy = async (text: string, message = 'Copied') => {
    try {
      await navigator.clipboard.writeText(text);
      toast('success', message);
    } catch {
      toast('warning', 'Could not copy to clipboard');
    }
  };

  // Reset the failure bookkeeping and kick a sync — the mutation itself is
  // never discarded (spec §12: pending mutations are never dropped).
  const retryMutation = async (m: PendingMutation) => {
    await db.mutations.update(m.mutationId, {
      attempts: 0,
      lastError: null,
      lastAttemptAt: null,
    });
    void syncNow();
    toast('success', 'Retry queued');
  };

  const retryAllProblems = async () => {
    const rows = problemMutations ?? [];
    for (const m of rows) {
      await db.mutations.update(m.mutationId, {
        attempts: 0,
        lastError: null,
        lastAttemptAt: null,
      });
    }
    void syncNow();
    toast('success', `Retry queued for ${rows.length} mutation${rows.length === 1 ? '' : 's'}`);
  };

  const openDeviceMenu = (event: MouseEvent, device: DeviceRow) => {
    event.preventDefault();
    event.stopPropagation();
    const revoked = Boolean(device.revoked_at);
    contextMenu.open({
      x: event.clientX,
      y: event.clientY,
      title: device.device_label || device.platform,
      items: [
        contextMenuItem(
          'copy-id',
          'Copy device ID',
          () => void copy(device.id, 'Device ID copied'),
          {
            icon: Copy,
          }
        ),
        contextMenuItem(
          'copy-seen',
          'Copy last seen',
          () => void copy(device.last_seen_at, 'Timestamp copied'),
          { icon: Copy }
        ),
        contextMenuDivider,
        contextMenuItem('revoke', 'Revoke device', () => void revoke(device.id), {
          icon: Trash2,
          danger: true,
          disabled: revoked,
        }),
      ],
    });
  };

  if (mode !== 'authenticated') {
    return (
      <div className="mx-auto max-w-xl p-6 text-[13px] text-[var(--muted)]">
        <p>Cloud sync requires an account. Your anonymous workspace stays on this device.</p>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-xl p-2">
      <div className="mb-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label="Status" value={state?.status ?? 'idle'} />
        <Stat label="Pending" value={String(state?.pending ?? 0)} />
        <Stat label="Backlog" value={formatBytes(bytes)} />
        <Stat label="Cursor" value={String(state?.cursor ?? 0)} />
      </div>

      <div className="mb-5 flex items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="text-[13px] font-semibold">Sync now</div>
          <div className="text-[11px] text-[var(--muted)]">
            Push queued changes to your account and pull the latest from other devices.
            {state?.lastSyncAt ? ` Last sync ${timeAgo(state.lastSyncAt)}.` : ''}
          </div>
        </div>
        <button className="btn shrink-0" onClick={() => void sync()} disabled={syncing || !enabled}>
          <RefreshCw size={14} className={syncing ? 'animate-spin' : ''} /> Sync now
        </button>
      </div>

      <div className="mb-5 flex flex-col gap-2">
        <ToggleRow
          icon={Cloud}
          title="Cloud backup"
          tone="success"
          checked={enabled}
          description={
            enabled
              ? 'Workspace data syncs to your account on every device.'
              : 'Off — everything stays on this device. Queued changes are kept.'
          }
          onChange={(v) => void setSyncEnabled(v)}
        />
        <ToggleRow
          icon={RefreshCw}
          title="Automated sync"
          tone="success"
          className={!enabled ? 'automated-sync-toggle disabled' : undefined}
          checked={autoSync}
          disabled={!enabled}
          active={enabled && autoSync}
          description={
            !enabled
              ? 'Requires cloud backup.'
              : autoSync
                ? 'Changes upload automatically when online.'
                : 'Sync only runs when you press Sync now.'
          }
          onChange={(v) => void setAutomatedSyncEnabled(v)}
        />
      </div>

      {state?.lastError && (
        <div className="mb-5 rounded-lg border border-[var(--danger)]/40 bg-[var(--danger)]/10 p-3 text-[12px] text-[var(--danger)]">
          <div className="flex items-start justify-between gap-2">
            <div className="font-medium">{state.lastError}</div>
            <button
              type="button"
              className="btn ghost !min-h-6 shrink-0 !px-2 !text-[11px]"
              onClick={() =>
                void copy(
                  [state.lastError, ...(state.lastErrors ?? [])].join('\n'),
                  'Sync error copied'
                )
              }
            >
              <Copy size={12} /> Copy error
            </button>
          </div>
          {state.lastErrors && state.lastErrors.length > 0 && (
            <ul className="mt-2 list-disc space-y-1 pl-4">
              {state.lastErrors.map((err, i) => (
                <li key={`${err}-${i}`} className="break-words">
                  {err}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {!state?.online && (
        <div className="mb-5 rounded-lg border border-amber-400/40 bg-amber-400/10 p-3 text-[12px] text-amber-300">
          You appear to be offline — mutations will queue and sync when connectivity returns.
        </div>
      )}

      <h3 className="mb-2 flex items-center gap-2 text-[13px] font-semibold uppercase tracking-wide text-[var(--muted)]">
        <Smartphone size={14} /> Devices
      </h3>
      <div className="flex flex-col gap-2">
        {devices.map((d) => (
          <div
            key={d.id}
            className="panel flex items-center gap-3 px-3.5 py-2.5 text-[12.5px]"
            onContextMenu={(event) => openDeviceMenu(event, d)}
          >
            <div className="min-w-0 flex-1">
              <div className="font-medium">{d.device_label || d.platform}</div>
              <div className="text-[11px] text-[var(--muted)]">
                {d.platform} · v{d.app_version ?? '?'} · seen {timeAgo(d.last_seen_at)}
              </div>
            </div>
            {d.revoked_at ? (
              <span className="chip !text-[10px] text-[var(--danger)]">revoked</span>
            ) : (
              <button
                className="btn danger !min-h-7 !px-2.5 !text-[11px]"
                onClick={() => void revoke(d.id)}
              >
                Revoke
              </button>
            )}
          </div>
        ))}
        {devices.length === 0 && (
          <p className="text-[12px] text-[var(--muted)]">No registered devices yet.</p>
        )}
      </div>

      {(problemMutations?.length ?? 0) > 0 && (
        <div className="mt-6">
          <div className="mb-2 flex items-center justify-between gap-2">
            <h3 className="flex items-center gap-2 text-[13px] font-semibold uppercase tracking-wide text-[var(--muted)]">
              <AlertTriangle size={14} className="text-[var(--danger)]" /> Mutations needing
              attention
              <span className="chip !text-[10px] !text-[var(--danger)]">
                {problemMutations!.length}
              </span>
            </h3>
            <button
              className="btn !min-h-7 !px-2.5 !text-[11px]"
              disabled={syncing}
              onClick={() => void retryAllProblems()}
            >
              <RotateCcw size={12} /> Retry all
            </button>
          </div>
          <div className="flex flex-col gap-2">
            {(showAllProblems ? problemMutations! : problemMutations!.slice(0, PROBLEMS_PAGE)).map(
              (m) => {
                const Icon = ENTITY_ICONS[m.entityType] ?? Database;
                const expanded = expandedProblem === m.mutationId;
                return (
                  <div key={m.mutationId} className="panel px-3.5 py-2.5 text-[12px]">
                    <div className="flex items-center gap-2.5">
                      <span className="grid h-7 w-7 shrink-0 place-items-center rounded-md border border-[var(--line)] text-[var(--muted)]">
                        <Icon size={14} />
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-medium capitalize">
                            {m.entityType.replace('_', ' ')}
                          </span>
                          <span
                            className={`rounded border px-1.5 py-px font-mono text-[9.5px] font-semibold uppercase tracking-wide ${OP_TONES[m.op] ?? OP_TONES.upsert}`}
                          >
                            {m.op}
                          </span>
                        </div>
                        <div className="mt-0.5 truncate font-mono text-[10.5px] text-[var(--muted)]">
                          {m.entityId}
                        </div>
                      </div>
                      <div className="shrink-0 text-right text-[10.5px] leading-tight text-[var(--muted)]">
                        <div>
                          {m.attempts} attempt{m.attempts === 1 ? '' : 's'}
                        </div>
                        <div>
                          queued {timeAgo(m.createdAt)}
                          {m.lastAttemptAt ? ` · tried ${timeAgo(m.lastAttemptAt)}` : ''}
                        </div>
                      </div>
                      <button
                        type="button"
                        className="shrink-0 rounded p-1 text-[var(--muted)] transition-colors hover:bg-white/[0.07] hover:text-[var(--text)]"
                        aria-label={expanded ? 'Hide mutation details' : 'Show mutation details'}
                        aria-expanded={expanded}
                        onClick={() => setExpandedProblem(expanded ? null : m.mutationId)}
                      >
                        <ChevronDown
                          size={14}
                          className={`transition-transform ${expanded ? 'rotate-180' : ''}`}
                        />
                      </button>
                    </div>
                    {m.lastError && (
                      <div className="mt-2 break-words rounded-md border border-[var(--danger)]/25 bg-[var(--danger)]/10 px-2.5 py-2 text-[11px] leading-snug text-[var(--danger)]">
                        {m.lastError}
                      </div>
                    )}
                    <div className="mt-2 flex items-center gap-1.5">
                      <button
                        className="btn !min-h-7 !px-2.5 !text-[11px]"
                        onClick={() => void retryMutation(m)}
                      >
                        <RefreshCw size={12} /> Retry
                      </button>
                      {m.lastError && (
                        <button
                          className="btn ghost !min-h-7 !px-2 !text-[11px]"
                          onClick={() =>
                            void copy(
                              `${m.entityType} ${m.entityId} (${m.op}): ${m.lastError}`,
                              'Error copied'
                            )
                          }
                        >
                          <Copy size={12} /> Copy error
                        </button>
                      )}
                    </div>
                    {expanded && (
                      <div className="mt-2 rounded-lg border border-[var(--line)] bg-black/30 p-2.5">
                        <div className="mb-1.5 flex items-center justify-between text-[10px] uppercase tracking-wide text-[var(--muted)]">
                          <span>Payload</span>
                          <button
                            type="button"
                            className="normal-case tracking-normal text-[var(--accent)] hover:underline"
                            onClick={() =>
                              void copy(JSON.stringify(m.data, null, 2), 'Payload copied')
                            }
                          >
                            Copy JSON
                          </button>
                        </div>
                        <pre className="max-h-44 overflow-auto font-mono text-[10.5px] leading-relaxed text-[var(--muted)]">
                          {JSON.stringify(m.data, null, 2)}
                        </pre>
                        <div className="mt-1.5 font-mono text-[10px] text-[var(--muted)]">
                          id {m.mutationId} · client {m.clientTime}
                          {m.seq != null ? ` · seq ${m.seq}` : ''}
                        </div>
                      </div>
                    )}
                  </div>
                );
              }
            )}
          </div>
          {problemMutations!.length > PROBLEMS_PAGE && (
            <button
              type="button"
              className="btn ghost mt-2 !min-h-7 !px-2.5 !text-[11px]"
              onClick={() => setShowAllProblems((v) => !v)}
            >
              {showAllProblems ? 'Show less' : `Show all ${problemMutations!.length} mutations`}
            </button>
          )}
        </div>
      )}

      <p className="mt-4 text-[11px] text-[var(--muted)]">
        Pending mutations are never discarded — they retry with stable IDs until the server
        acknowledges them.
      </p>
      <button className="btn mt-4" onClick={onClose}>
        Close
      </button>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="panel p-3">
      <div className="text-[10px] uppercase tracking-wide text-[var(--muted)]">{label}</div>
      <div className="mt-0.5 truncate text-[15px] font-semibold">{value}</div>
    </div>
  );
}
