import { useCallback, useEffect, useState, type MouseEvent } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { onSyncState, type SyncState } from '../../../infrastructure/sync-engine/engine';
import {
  rpc,
  isSupabaseConfigured,
  supabase,
  isSessionRevokedError,
  handleRevokedSession,
} from '../../../infrastructure/supabase/client';
import { useAuth } from '../../auth/AuthProvider';
import { kvGet } from '../../../infrastructure/local-store/db';
import { DEVICE_ID_KEY } from '../../../shared/constants/config';
import { errorMessage, timeAgo } from '../../../shared/utilities/core';
import { useToast } from '../../../shared/components/Toast';
import { useConfirm } from '../../../shared/components/ConfirmDialog';
import { contextMenuItem, useContextMenu } from '../../../shared/components/AppContextMenu';
import { Copy, LogOut } from 'lucide-react';

// Device & session management — rendered inside Settings → Data → Account.
// Backed by keeper_devices (device identity) + keeper_sessions (auth session
// binding); revocation kills the actual Supabase Auth sessions server-side.

interface DeviceRow {
  id: string;
  device_label: string | null;
  platform: string;
  app_version: string | null;
  last_seen_at: string;
  registered_at: string;
  revoked_at: string | null;
  last_ip: string | null;
  session_count: number;
}

const ONLINE_WINDOW_MS = 2 * 60 * 1000;

export function DeviceManager() {
  const { mode, signOut } = useAuth();
  const toast = useToast();
  const confirm = useConfirm();
  const contextMenu = useContextMenu();
  const [syncState, setSyncState] = useState<SyncState | null>(null);
  const [devices, setDevices] = useState<DeviceRow[]>([]);
  const [deviceAction, setDeviceAction] = useState<string | null>(null);
  const currentDeviceId = useLiveQuery(() => kvGet<string>(DEVICE_ID_KEY), []) ?? null;

  const loadDevices = useCallback(async () => {
    if (mode !== 'authenticated' || !isSupabaseConfigured || !supabase) {
      setDevices([]);
      return;
    }
    const [{ data, error }, { data: sessions }] = await Promise.all([
      supabase
        .from('keeper_devices')
        .select(
          'id, device_label, platform, app_version, last_seen_at, registered_at, revoked_at, last_ip'
        )
        .order('last_seen_at', { ascending: false }),
      supabase.from('keeper_sessions').select('device_id, revoked_at'),
    ]);
    if (error) {
      if (isSessionRevokedError(error)) handleRevokedSession();
      return;
    }
    const sessionCounts = new Map<string, number>();
    for (const s of (sessions ?? []) as { device_id: string | null; revoked_at: string | null }[]) {
      if (s.device_id && !s.revoked_at) {
        sessionCounts.set(s.device_id, (sessionCounts.get(s.device_id) ?? 0) + 1);
      }
    }
    setDevices(
      ((data ?? []) as Omit<DeviceRow, 'session_count'>[]).map((d) => ({
        ...d,
        session_count: sessionCounts.get(d.id) ?? 0,
      }))
    );
  }, [mode]);

  useEffect(() => onSyncState(setSyncState), []);
  useEffect(() => {
    void loadDevices();
  }, [loadDevices, syncState?.status]);

  const logout = async (device: DeviceRow) => {
    const isSelf = device.id === currentDeviceId;
    const ok = await confirm(
      isSelf
        ? {
            title: 'Log out from this device?',
            message:
              'You are about to sign out the session active on this device. You will be signed out immediately and need to sign in again to access your account.',
            confirmLabel: 'Log out',
            cancelLabel: 'Cancel',
            tone: 'danger',
          }
        : {
            title: 'Log out device?',
            message: `Sign out ${device.device_label || device.platform}? Its session ends and it will stop syncing until it signs in again.`,
            confirmLabel: 'Log out',
            cancelLabel: 'Cancel',
            tone: 'danger',
          }
    );
    if (!ok) return;
    setDeviceAction(`logout:${device.id}`);
    try {
      const revoked = await rpc<boolean>('keeper_revoke_device', { p_device_id: device.id });
      if (revoked === false) {
        toast('warning', 'Device was already logged out or could not be found');
        return;
      }
      if (isSelf) {
        // The server already killed this session; signOut clears the local
        // tokens and flips the app back to anonymous mode.
        toast('success', 'Signed out');
        try {
          await signOut();
        } catch {
          toast('warning', 'Signed out on the server, but local cleanup failed');
        }
        return;
      }
      toast('success', 'Device logged out');
      await loadDevices();
    } catch (e) {
      toast('error', errorMessage(e, 'Could not log out device'));
    } finally {
      setDeviceAction(null);
    }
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
        ...(device.last_ip
          ? [
              contextMenuItem(
                'copy-ip',
                'Copy IP address',
                () => void copy(device.last_ip!, 'IP copied'),
                { icon: Copy }
              ),
            ]
          : []),
        ...(revoked
          ? []
          : [
              contextMenuItem('logout', 'Log out device', () => void logout(device), {
                icon: LogOut,
                danger: true,
              }),
            ]),
      ],
    });
  };

  if (mode !== 'authenticated' || !isSupabaseConfigured || !supabase) return null;

  return (
    <div className="settings-section">
      <div className="settings-title">DEVICES &amp; SESSIONS</div>
      <p className="settings-help mb-3">
        Logging out a device ends its active session and stops it from syncing until it signs
        in again. Right-click a device for more options.
      </p>
      <div className="flex flex-col gap-2">
        {devices.map((d) => (
          <div
            key={d.id}
            className="panel flex items-center gap-3 px-3.5 py-2.5 text-[calc(12.5px_*_var(--font-scale,_1))]"
            onContextMenu={(event) => openDeviceMenu(event, d)}
          >
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-1.5 font-medium">
                {!d.revoked_at && Date.now() - Date.parse(d.last_seen_at) < ONLINE_WINDOW_MS && (
                  <span
                    className="inline-block h-1.5 w-1.5 rounded-full bg-emerald-400"
                    title="Active now"
                  />
                )}
                <span className="truncate">{d.device_label || d.platform}</span>
                {d.id === currentDeviceId && (
                  <span className="chip !text-[calc(10px_*_var(--font-scale,_1))] text-[var(--accent)]">
                    this device
                  </span>
                )}
              </div>
              <div className="text-[calc(11px_*_var(--font-scale,_1))] text-[var(--muted)]">
                {d.platform} · v{d.app_version ?? '?'} · seen {timeAgo(d.last_seen_at)}
                {d.session_count > 0 &&
                  ` · ${d.session_count} session${d.session_count === 1 ? '' : 's'}`}
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              {d.revoked_at && (
                <span className="chip !text-[calc(10px_*_var(--font-scale,_1))] text-[var(--danger)]">
                  logged out
                </span>
              )}
              {!d.revoked_at && (
                <button
                  className="btn danger !min-h-7 !px-2.5 !text-[calc(11px_*_var(--font-scale,_1))]"
                  disabled={deviceAction !== null}
                  onClick={() => void logout(d)}
                >
                  <LogOut size={12} />
                  {deviceAction === `logout:${d.id}` ? 'Logging out…' : 'Log out'}
                </button>
              )}
            </div>
          </div>
        ))}
        {devices.length === 0 && (
          <p className="text-[calc(12px_*_var(--font-scale,_1))] text-[var(--muted)]">
            No registered devices yet.
          </p>
        )}
      </div>
    </div>
  );
}
