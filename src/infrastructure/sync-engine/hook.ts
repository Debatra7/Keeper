import { useEffect, useState } from 'react';
import { onSyncState, syncNow, setSyncEnabled, setAutomatedSyncEnabled } from './engine';

export function useSyncEngine() {
  const [state, setState] = useState(() => {
    let s: any = {
      status: 'idle',
      pending: 0,
      cursor: 0,
      lastSyncAt: null,
      lastError: null,
      online: true,
    };
    const unsub = onSyncState((st) => {
      s = st;
    });
    unsub();
    return s;
  });

  useEffect(() => {
    return onSyncState(setState);
  }, []);

  return {
    ...state,
    sync: syncNow,
    setCloudBackupEnabled: setSyncEnabled,
    setAutomatedSyncEnabled,
  };
}
