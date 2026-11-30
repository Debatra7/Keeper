import { useState, type FormEvent } from 'react';
import { Modal } from '../../../shared/components/Modal';
import { saveBookmark, deleteBookmark } from '../../../infrastructure/local-store/writes';
import { useToast } from '../../../shared/components/Toast';
import { useConfirm } from '../../../shared/components/ConfirmDialog';
import { bookmarkSchema, parseOrThrow } from '../../../shared/validation/schemas';
import { track } from '../../analytics/service';
import type { Bookmark } from '../../../shared/types/domain';

export function BookmarkForm({
  open,
  onClose,
  bookmark,
}: {
  open: boolean;
  onClose: () => void;
  bookmark?: Bookmark | null;
}) {
  const toast = useToast();
  const confirm = useConfirm();
  const [name, setName] = useState(bookmark?.name ?? '');
  const [url, setUrl] = useState(bookmark?.url ?? '');
  const [description, setDescription] = useState(bookmark?.description ?? '');
  const [notes, setNotes] = useState(bookmark?.notes ?? '');
  const [tags, setTags] = useState((bookmark?.tags ?? []).join(', '));
  const [iconUrl, setIconUrl] = useState(bookmark?.icon?.type === 'url' ? bookmark.icon.url : '');
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const data = parseOrThrow(bookmarkSchema, {
        name: name.trim(),
        url: url.trim(),
        description: description || null,
        notes: notes || null,
        tags: tags
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean)
          .slice(0, 50),
        icon: iconUrl ? { type: 'url', url: iconUrl } : null,
      });
      await saveBookmark({ ...data, name: data.name, url: data.url }, bookmark?.id);
      if (!bookmark) void track('bookmark_created', { source: 'form' });
      onClose();
    } catch (err) {
      toast('error', err instanceof Error ? err.message : 'Invalid bookmark');
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!bookmark) return;
    const ok = await confirm({
      title: 'Delete bookmark?',
      message: `Delete "${bookmark.name}"?`,
      confirmLabel: 'Delete',
      tone: 'danger',
    });
    if (!ok) return;
    await deleteBookmark(bookmark.id);
    onClose();
  };

  return (
    <Modal open={open} onClose={onClose} title={bookmark ? 'Edit bookmark' : 'New bookmark'} wide>
      <form onSubmit={submit} className="flex flex-col gap-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="label-text">Name</label>
            <input
              className="input-field"
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={300}
              required
              autoFocus
            />
          </div>
          <div>
            <label className="label-text">URL</label>
            <input
              className="input-field"
              type="url"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://…"
              required
            />
          </div>
        </div>
        <div>
          <label className="label-text">Description</label>
          <input
            className="input-field"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            maxLength={2000}
          />
        </div>
        <div>
          <label className="label-text">Notes</label>
          <textarea
            className="input-field min-h-20"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            maxLength={20000}
          />
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="label-text">Tags (comma separated)</label>
            <input
              className="input-field"
              value={tags}
              onChange={(e) => setTags(e.target.value)}
              placeholder="work, reading"
            />
          </div>
          <div>
            <label className="label-text">Icon URL (optional)</label>
            <input
              className="input-field"
              type="url"
              value={iconUrl}
              onChange={(e) => setIconUrl(e.target.value)}
              placeholder="https://…/icon.png"
            />
          </div>
        </div>
        <div className="mt-2 flex items-center justify-between">
          {bookmark ? (
            <button type="button" className="btn danger" onClick={() => void remove()}>
              Delete
            </button>
          ) : (
            <span />
          )}
          <div className="flex gap-2">
            <button type="button" className="btn" onClick={onClose}>
              Cancel
            </button>
            <button
              type="submit"
              className="btn primary"
              disabled={busy || !name.trim() || !url.trim()}
            >
              Save
            </button>
          </div>
        </div>
      </form>
    </Modal>
  );
}
