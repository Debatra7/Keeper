import { useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../../../infrastructure/local-store/db';
import { LayoutDashboard, Plus, Pencil } from 'lucide-react';
import { useWorkspace } from '../../workspace/WorkspaceProvider';
import { CollectionForm } from './CollectionForm';
import { cn } from '../../../shared/utilities/core';
import { canCreate } from '../../entitlements/service';
import { useToast } from '../../../shared/components/Toast';
import { requestSignIn } from '../../../shared/utilities/authPrompt';
import type { Collection } from '../../../shared/types/domain';

export function CollectionsSidebar() {
  const { view, navigate, isAnonymous, refreshLimits } = useWorkspace();
  const toast = useToast();
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Collection | null>(null);

  const collections = useLiveQuery(
    () => db.collections.filter((c) => !c.deletedAt).sortBy('sortOrder'),
    []
  );
  const counts = useLiveQuery(async () => {
    const ms = await db.memberships.filter((m) => !m.deletedAt).toArray();
    const map = new Map<string, number>();
    for (const m of ms) map.set(m.collectionId, (map.get(m.collectionId) ?? 0) + 1);
    return map;
  }, []);

  const sorted = useMemo(
    () =>
      [...(collections ?? [])].sort(
        (a, b) => Number(b.isPinned) - Number(a.isPinned) || a.sortOrder - b.sortOrder
      ),
    [collections]
  );

  const add = async () => {
    const check = await canCreate('collections', isAnonymous);
    if (!check.ok) {
      toast('warning', `${check.reason}. Sign in to create more.`, {
        label: 'Sign in',
        onClick: requestSignIn,
      });
      return;
    }
    setEditing(null);
    setFormOpen(true);
  };

  return (
    <aside className="flex w-56 shrink-0 flex-col gap-1 overflow-y-auto border-r border-[var(--line)] p-3 max-md:w-full max-md:flex-row max-md:overflow-x-auto max-md:border-r-0 max-md:border-b">
      <button
        className={cn('collection-tab', view.type === 'dashboard' && 'selected')}
        onClick={() => navigate({ type: 'dashboard' })}
      >
        <LayoutDashboard size={15} /> Dashboard
      </button>
      <div className="my-1 h-px bg-[var(--line)] max-md:hidden" />
      {sorted.map((c) => (
        <div key={c.id} className="group relative">
          <button
            className={cn(
              'collection-tab w-full',
              view.type === 'collection' && view.id === c.id && 'selected'
            )}
            onClick={() => navigate({ type: 'collection', id: c.id })}
          >
            <span
              className="h-2.5 w-2.5 shrink-0 rounded-full"
              style={{ background: c.color ?? 'var(--accent)' }}
            />
            <span className="min-w-0 flex-1 truncate">{c.name}</span>
            <span className="text-[calc(10px_*_var(--font-scale,_1))] text-[var(--muted)]">
              {counts?.get(c.id) ?? 0}
            </span>
          </button>
          <button
            className="absolute right-1 top-1/2 hidden -translate-y-1/2 rounded p-1 text-[var(--muted)] hover:text-[var(--text)] group-hover:block"
            onClick={() => {
              setEditing(c);
              setFormOpen(true);
            }}
            aria-label={`Edit ${c.name}`}
          >
            <Pencil size={12} />
          </button>
        </div>
      ))}
      <button className="collection-tab mt-1" onClick={() => void add()}>
        <Plus size={15} /> New collection
      </button>
      <CollectionForm
        open={formOpen}
        onClose={() => {
          setFormOpen(false);
          void refreshLimits();
        }}
        collection={editing}
      />
    </aside>
  );
}
