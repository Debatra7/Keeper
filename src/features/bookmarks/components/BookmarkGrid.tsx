import { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../../../infrastructure/local-store/db';
import { ExternalLink, Pencil, Pin, Plus, Trash2 } from 'lucide-react';
import { BookmarkForm } from './BookmarkForm';
import {
  deleteBookmark,
  removeFromCollection,
  setMembershipState,
} from '../../../infrastructure/local-store/writes';
import { useToast } from '../../../shared/components/Toast';
import { requestSignIn } from '../../../shared/utilities/authPrompt';
import { useConfirm } from '../../../shared/components/ConfirmDialog';
import { canCreate } from '../../entitlements/service';
import { useWorkspace } from '../../workspace/WorkspaceProvider';
import type { Bookmark } from '../../../shared/types/domain';

interface Row {
  bookmark: Bookmark;
  membershipId?: string;
  pinned: boolean;
  sortOrder: number;
}

export function BookmarkGrid({ collectionId }: { collectionId?: string }) {
  const { isAnonymous, refreshLimits } = useWorkspace();
  const toast = useToast();
  const confirm = useConfirm();
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Bookmark | null>(null);

  const rows = useLiveQuery(async (): Promise<Row[]> => {
    const bookmarks = await db.bookmarks.filter((b) => !b.deletedAt).toArray();
    const bmap = new Map(bookmarks.map((b) => [b.id, b]));
    if (!collectionId) {
      return bookmarks.map((b) => ({ bookmark: b, pinned: false, sortOrder: 0 }));
    }
    const ms = await db.memberships
      .where('collectionId')
      .equals(collectionId)
      .filter((m) => !m.deletedAt)
      .toArray();
    return ms
      .flatMap((m): Row[] => {
        const b = bmap.get(m.bookmarkId);
        return b
          ? [{ bookmark: b, membershipId: m.key, pinned: m.isPinned, sortOrder: m.sortOrder }]
          : [];
      })
      .sort((a, b) => Number(b.pinned) - Number(a.pinned) || a.sortOrder - b.sortOrder);
  }, [collectionId]);

  const collectionName = useLiveQuery(
    () => (collectionId ? db.collections.get(collectionId) : undefined),
    [collectionId]
  );

  const add = async () => {
    const check = await canCreate('bookmarks', isAnonymous);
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

  const remove = async (b: Bookmark) => {
    const ok = await confirm({
      title: 'Delete bookmark?',
      message: `Delete "${b.name}"?`,
      confirmLabel: 'Delete',
      tone: 'danger',
    });
    if (!ok) return;
    await deleteBookmark(b.id);
    await refreshLimits();
  };

  const unpin = async (row: Row) => {
    if (!collectionId || !row.membershipId) return;
    await setMembershipState(row.bookmark.id, collectionId, { isPinned: !row.pinned });
  };

  const detach = async (row: Row) => {
    if (!collectionId) return;
    await removeFromCollection(row.bookmark.id, collectionId);
  };

  return (
    <div className="flex h-full flex-col">
      <div className="mb-4 flex items-center justify-between">
        <div>
          <h2 className="text-[calc(19px_*_var(--font-scale,_1))] font-semibold">
            {collectionId ? (collectionName?.name ?? 'Collection') : 'All bookmarks'}
          </h2>
          {collectionName?.description && (
            <p className="mt-0.5 text-[calc(12px_*_var(--font-scale,_1))] text-[var(--muted)]">
              {collectionName.description}
            </p>
          )}
        </div>
        <button className="btn primary" onClick={() => void add()}>
          <Plus size={15} /> Add bookmark
        </button>
      </div>

      {rows && rows.length === 0 && (
        <div className="grid flex-1 place-items-center rounded-xl border border-dashed border-[var(--line)] p-10 text-center text-[calc(13px_*_var(--font-scale,_1))] text-[var(--muted)]">
          No bookmarks yet — add your first one.
        </div>
      )}

      <div className="grid grid-cols-[repeat(auto-fill,minmax(190px,1fr))] gap-3">
        {rows?.map((row) => (
          <article
            key={row.bookmark.id}
            className="panel group relative flex flex-col p-3.5 transition hover:border-[color-mix(in_srgb,var(--accent)_40%,transparent)]"
          >
            <a
              href={row.bookmark.url}
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-start gap-2.5"
            >
              {row.bookmark.icon?.type === 'url' ? (
                <img
                  src={row.bookmark.icon.url}
                  alt=""
                  className="mt-0.5 h-5 w-5 rounded"
                  loading="lazy"
                />
              ) : (
                <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-[var(--accent)]" />
              )}
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[calc(13.5px_*_var(--font-scale,_1))] font-semibold">
                  {row.bookmark.name}
                </span>
                <span className="mt-0.5 block truncate text-[calc(11px_*_var(--font-scale,_1))] text-[var(--muted)]">
                  {row.bookmark.url}
                </span>
              </span>
              <ExternalLink
                size={13}
                className="mt-1 shrink-0 text-[var(--muted)] opacity-0 transition group-hover:opacity-100"
              />
            </a>
            {row.bookmark.tags.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-1">
                {row.bookmark.tags.slice(0, 4).map((t) => (
                  <span
                    key={t}
                    className="chip !px-2 !py-0.5 !text-[calc(10px_*_var(--font-scale,_1))]"
                  >
                    {t}
                  </span>
                ))}
              </div>
            )}
            <div className="mt-2.5 flex items-center gap-1 border-t border-[var(--line)] pt-2">
              {collectionId && (
                <button
                  className="btn ghost !min-h-7 !px-2 !text-[calc(11px_*_var(--font-scale,_1))]"
                  onClick={() => void unpin(row)}
                  title={row.pinned ? 'Unpin' : 'Pin in this collection'}
                >
                  <Pin
                    size={12}
                    className={row.pinned ? 'fill-[var(--accent)] text-[var(--accent)]' : ''}
                  />
                </button>
              )}
              <button
                className="btn ghost !min-h-7 !px-2 !text-[calc(11px_*_var(--font-scale,_1))]"
                onClick={() => {
                  setEditing(row.bookmark);
                  setFormOpen(true);
                }}
              >
                <Pencil size={12} />
              </button>
              {collectionId && (
                <button
                  className="btn ghost !min-h-7 !px-2 !text-[calc(11px_*_var(--font-scale,_1))]"
                  onClick={() => void detach(row)}
                  title="Remove from collection"
                >
                  <Trash2 size={12} />
                </button>
              )}
              {!collectionId && (
                <button
                  className="btn ghost !min-h-7 !px-2 !text-[calc(11px_*_var(--font-scale,_1))] text-[var(--danger)]"
                  onClick={() => void remove(row.bookmark)}
                >
                  <Trash2 size={12} />
                </button>
              )}
            </div>
          </article>
        ))}
      </div>

      <BookmarkForm
        open={formOpen}
        onClose={() => {
          setFormOpen(false);
          void refreshLimits();
        }}
        bookmark={editing}
      />
    </div>
  );
}
