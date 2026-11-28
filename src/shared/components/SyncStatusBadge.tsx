import { useState, useEffect, useRef } from 'react';
import {
  Check,
  RefreshCw,
  AlertCircle,
  PauseCircle,
  Wifi,
  WifiOff,
  Cloud,
  Info,
  Copy,
  Layers,
  X,
  Clock,
  Laptop,
} from 'lucide-react';
import { useFormatters } from '../utilities/region';
import { ToggleRow } from './ToggleRow';
import { cn } from '../utilities/core';

interface SyncState {
  status: 'local' | 'syncing' | 'synced' | 'offline' | 'paused' | 'error';
  cloudBackupEnabled: boolean;
  automatedSyncEnabled: boolean;
  pendingCount: number;
  isOnline: boolean;
  lastSyncedAt: string | null;
  deviceId: string;
  errorDetails?: {
    title?: string;
    message?: string;
    suggestion?: string;
    code?: string;
    attempt?: number;
  };
}

interface SyncStatusBadgeProps {
  className?: string;
  onOpenSettings?: () => void;
  syncState: SyncState;
  onToggleCloudBackup?: (enabled: boolean) => void;
  onToggleAutomatedSync?: (enabled: boolean) => void;
  onManualSync?: () => void;
}

export function SyncStatusBadge({
  className = '',
  onOpenSettings,
  syncState,
  onToggleCloudBackup,
  onToggleAutomatedSync,
  onManualSync,
}: SyncStatusBadgeProps) {
  const fmt = useFormatters();
  const [isRotating, setIsRotating] = useState(false);
  const [errorCopied, setErrorCopied] = useState(false);
  const [popoverOpen, setPopoverOpen] = useState(false);
  const popoverRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (syncState.status === 'syncing') {
      setIsRotating(true);
    } else {
      const timer = setTimeout(() => setIsRotating(false), 500);
      return () => clearTimeout(timer);
    }
  }, [syncState.status]);

  // Close popover on click outside
  useEffect(() => {
    if (!popoverOpen) return;
    const handleClickOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        popoverRef.current &&
        !popoverRef.current.contains(target) &&
        triggerRef.current &&
        !triggerRef.current.contains(target)
      ) {
        setPopoverOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPopoverOpen(false);
    };
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [popoverOpen]);

  const handleManualSync = (e: React.MouseEvent) => {
    e.stopPropagation();
    setIsRotating(true);
    onManualSync?.();
  };

  const getLabel = () => {
    if (!syncState.cloudBackupEnabled) {
      return syncState.pendingCount > 0
        ? `Cloud paused (${syncState.pendingCount} local)`
        : 'Cloud backup paused';
    }
    switch (syncState.status) {
      case 'syncing':
        return 'Syncing…';
      case 'offline':
        return syncState.pendingCount > 0
          ? `Offline (${syncState.pendingCount} pending)`
          : 'Offline';
      case 'error':
        return 'Sync issue · View info';
      case 'paused':
        return 'Cloud paused';
      case 'synced':
      default:
        return syncState.pendingCount > 0
          ? `${syncState.pendingCount} pending`
          : 'All changes saved';
    }
  };

  const getNavIcon = () => {
    if (!syncState.cloudBackupEnabled) return <PauseCircle size={15} />;
    if (syncState.status === 'syncing')
      return <RefreshCw size={15} className={isRotating ? 'spin-icon' : ''} />;
    if (syncState.status === 'offline') return <WifiOff size={15} />;
    if (syncState.status === 'error') return <AlertCircle size={15} />;
    if (syncState.status === 'paused') return <PauseCircle size={15} />;
    if (syncState.pendingCount > 0) return <Clock size={15} />;
    return <Check size={15} />;
  };

  const getStatusClass = () => {
    if (!syncState.cloudBackupEnabled) return 'paused';
    if (syncState.status === 'offline' || syncState.status === 'error') return syncState.status;
    if (syncState.status === 'syncing') return 'syncing';
    if (syncState.pendingCount > 0) return 'pending';
    return 'synced';
  };

  const copyErrorDetails = async () => {
    const d = syncState.errorDetails;
    const text = [
      d?.title ||
        (syncState.status === 'offline' ? 'Device is offline' : 'Sync encountered an issue'),
      d?.message || 'Unable to connect to the cloud service to push pending mutations.',
      d?.suggestion || 'Check your internet connection or verify your account session in settings.',
      d?.code ? `Error Code: ${d.code}` : null,
      d?.attempt ? `Attempt: #${d.attempt}` : null,
    ]
      .filter(Boolean)
      .join('\n');
    try {
      await navigator.clipboard.writeText(text);
      setErrorCopied(true);
      setTimeout(() => setErrorCopied(false), 1500);
    } catch {
      window.dispatchEvent(
        new CustomEvent('keeper:toast', {
          detail: { message: 'Could not copy to clipboard', tone: 'warning' },
        })
      );
    }
  };

  const formatLastSync = (iso: string | null) => {
    if (!iso) return 'Never';
    const date = new Date(iso);
    const diffSec = Math.floor((Date.now() - date.getTime()) / 1000);
    if (diffSec < 10) return 'Just now';
    if (diffSec < 60) return `${diffSec} seconds ago`;
    if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
    return fmt.time(date);
  };

  return (
    <div className="sync-badge-container">
      <button
        ref={triggerRef}
        type="button"
        className={`sync-status-badge sync-nav-trigger ${getStatusClass()} ${className}`}
        data-context-menu="sync"
        onClick={() => setPopoverOpen((open) => !open)}
        aria-expanded={popoverOpen}
        aria-label={getLabel()}
        title={`${getLabel()} · Click for sync details`}
      >
        <span className="sync-badge-icon">{getNavIcon()}</span>
      </button>

      {popoverOpen && (
        <div
          ref={popoverRef}
          className="sync-diagnostics-popover"
          role="dialog"
          aria-label="Sync details and status"
          onClick={(e) => e.stopPropagation()}
        >
          {/* Header */}
          <div className="sync-popover-header">
            <div className="sync-popover-title">
              <Cloud size={16} />
              <span>Sync & Backup Status</span>
            </div>
            <button
              type="button"
              className="sync-popover-close"
              onClick={() => setPopoverOpen(false)}
              aria-label="Close sync details"
            >
              <X size={14} />
            </button>
          </div>

          {/* Backup & sync controls */}
          <div className="flex flex-col gap-2">
            <ToggleRow
              icon={Cloud}
              title="Cloud backup"
              tone="success"
              checked={syncState.cloudBackupEnabled}
              description={
                syncState.cloudBackupEnabled
                  ? 'Workspace data syncs to your account on every device.'
                  : 'Off — everything stays on this device. Queued changes are kept, not deleted.'
              }
              onChange={(v) => onToggleCloudBackup?.(v)}
            />
            <ToggleRow
              icon={RefreshCw}
              title="Automated sync"
              tone="success"
              className={cn(!syncState.cloudBackupEnabled && 'automated-sync-toggle disabled')}
              checked={syncState.automatedSyncEnabled}
              disabled={!syncState.cloudBackupEnabled}
              active={syncState.cloudBackupEnabled && syncState.automatedSyncEnabled}
              description={
                !syncState.cloudBackupEnabled
                  ? 'Requires cloud backup.'
                  : syncState.automatedSyncEnabled
                    ? 'Changes upload automatically when online.'
                    : 'Sync only runs when you press Sync now.'
              }
              onChange={(v) => {
                if (v && !syncState.cloudBackupEnabled)
                  window.dispatchEvent(
                    new CustomEvent('keeper:toast', {
                      detail: {
                        message: 'Turn on Cloud backup to enable automated sync.',
                        tone: 'warning',
                      },
                    })
                  );
                else onToggleAutomatedSync?.(v);
              }}
            />

            {!syncState.cloudBackupEnabled && syncState.pendingCount > 0 && (
              <div className="flex items-start gap-2 rounded-lg border border-amber-400/25 bg-amber-400/[0.07] px-3 py-2 text-[calc(11px_*_var(--font-scale,_1))] leading-snug text-amber-200/90">
                <AlertCircle size={13} className="mt-px shrink-0" />
                <span>
                  {syncState.pendingCount} change{syncState.pendingCount === 1 ? '' : 's'} queued —
                  safe on this device and will upload when cloud backup resumes.
                </span>
              </div>
            )}
          </div>

          {/* Problem Diagnostics Alert Box */}
          {syncState.cloudBackupEnabled &&
            (syncState.status === 'error' || syncState.status === 'offline') && (
              <div className={`sync-issue-card ${syncState.status}`}>
                <div className="sync-issue-header">
                  <AlertCircle size={16} className="sync-issue-icon" />
                  <strong>
                    {syncState.errorDetails?.title ||
                      (syncState.status === 'offline'
                        ? 'Device is offline'
                        : 'Sync encountered an issue')}
                  </strong>
                  <button
                    type="button"
                    className="sync-issue-copy"
                    onClick={() => void copyErrorDetails()}
                    aria-label="Copy sync error details"
                    title="Copy error details"
                  >
                    {errorCopied ? <Check size={13} /> : <Copy size={13} />}
                  </button>
                </div>
                <p className="sync-issue-message">
                  {syncState.errorDetails?.message ||
                    'Unable to connect to the cloud service to push pending mutations.'}
                </p>
                <div className="sync-issue-suggestion">
                  <Info size={13} style={{ flexShrink: 0, marginTop: 2 }} />
                  <span>
                    {syncState.errorDetails?.suggestion ||
                      'Check your internet connection or verify your account session in settings.'}
                  </span>
                </div>
                {syncState.errorDetails?.code && (
                  <div className="sync-issue-code">
                    <span>
                      Error Code: <code>{syncState.errorDetails.code}</code>
                    </span>
                    {syncState.errorDetails.attempt ? (
                      <span>Attempt: #{syncState.errorDetails.attempt}</span>
                    ) : null}
                  </div>
                )}
              </div>
            )}

          {/* Current Status Stats Grid */}
          <div className="sync-stats-grid">
            <div className="sync-stat-item">
              <span className="sync-stat-label">
                {syncState.isOnline ? (
                  <Wifi size={13} className="text-success" />
                ) : (
                  <WifiOff size={13} className="text-warning" />
                )}
                Connection
              </span>
              <strong className="sync-stat-value">
                {syncState.isOnline ? 'Online' : 'Offline'}
              </strong>
            </div>

            <div className="sync-stat-item">
              <span className="sync-stat-label">
                <Clock size={13} /> Last Synced
              </span>
              <strong className="sync-stat-value" title={syncState.lastSyncedAt ?? 'None'}>
                {formatLastSync(syncState.lastSyncedAt)}
              </strong>
            </div>

            <div className="sync-stat-item">
              <span className="sync-stat-label">
                <Layers size={13} /> Local Outbox
              </span>
              <strong className="sync-stat-value">
                {syncState.pendingCount === 0 ? 'Up to date' : `${syncState.pendingCount} queued`}
              </strong>
            </div>

            <div className="sync-stat-item">
              <span className="sync-stat-label">
                <Laptop size={13} /> Device ID
              </span>
              <strong className="sync-stat-value" title={syncState.deviceId}>
                {syncState.deviceId.slice(0, 10)}…
              </strong>
            </div>
          </div>

          {/* Footer Actions */}
          <div className="sync-popover-actions">
            {onOpenSettings && (
              <button
                type="button"
                className="quiet-button sync-popover-settings-btn"
                onClick={() => {
                  setPopoverOpen(false);
                  onOpenSettings();
                }}
              >
                Sync Settings
              </button>
            )}
            <button
              type="button"
              className="primary-button sync-popover-now-btn"
              disabled={isRotating || !syncState.cloudBackupEnabled}
              onClick={handleManualSync}
            >
              <RefreshCw size={13} className={isRotating ? 'spin-icon' : ''} />
              {isRotating ? 'Syncing…' : 'Sync Now'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
