import { useEffect, useState, type MouseEvent } from 'react';
import {
  onSyncState,
  syncNow,
  setSyncEnabled,
  getSyncEnabled,
  getAutomatedSyncEnabled,
  setAutomatedSyncEnabled,
  type SyncState,
} from '../../../infrastructure/sync-engine/engine';
import { rpc, isSupabaseConfigured, supabase } from '../../../infrastructure/supabase/client';
import { useAuth } from '../../auth/AuthProvider';
import { pendingBytes } from '../../../infrastructure/local-store/db';
import { formatBytes, timeAgo } from '../../../shared/utilities/core';
import { useToast } from '../../../shared/components/Toast';
import { RefreshCw, Smartphone, Copy, Trash2 } from 'lucide-react';
import {
  contextMenuDivider,
  contextMenuItem,
  useContextMenu,
} from '../../../shared/components/AppContextMenu';

// Sync diagnostics (spec §12.6–12.7): status, backlog, errors, devices.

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
  const [enabled, setEnabled] = useState(true);
  const [autoSync, setAutoSync] = useState(true);
  const [bytes, setBytes] = useState(0);
  const [devices, setDevices] = useState<DeviceRow[]>([]);
  const [syncing, setSyncing] = useState(false);

  useEffect(() => onSyncState(setState), []);
  useEffect(() => {
    void getSyncEnabled().then(setEnabled);
    void getAutomatedSyncEnabled().then(setAutoSync);
    void pendingBytes().then(setBytes);
  }, [state?.pending]);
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

      <div className="mb-5 flex flex-wrap items-center gap-3">
        <button className="btn" onClick={() => void sync()} disabled={syncing || !enabled}>
          <RefreshCw size={14} className={syncing ? 'animate-spin' : ''} /> Sync now
        </button>
        <label className="flex items-center gap-2 text-[13px]">
          <input
            type="checkbox"
            checked={enabled}
            onChange={(e) => {
              setEnabled(e.target.checked);
              void setSyncEnabled(e.target.checked);
            }}
          />
          Cloud backup
        </label>
        <label className="flex items-center gap-2 text-[13px]">
          <input
            type="checkbox"
            checked={autoSync}
            disabled={!enabled}
            onChange={(e) => {
              setAutoSync(e.target.checked);
              void setAutomatedSyncEnabled(e.target.checked);
            }}
          />
          Automated sync
        </label>
        {state?.lastSyncAt && (
          <span className="text-[12px] text-[var(--muted)]">
            Last sync {timeAgo(state.lastSyncAt)}
          </span>
        )}
      </div>

      {state?.lastError && (
        <div className="mb-5 rounded-lg border border-[var(--danger)]/40 bg-[var(--danger)]/10 p-3 text-[12px] text-[var(--danger)]">
          {state.lastError}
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
