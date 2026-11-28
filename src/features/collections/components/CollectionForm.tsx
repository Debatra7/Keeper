import { useState, type FormEvent } from 'react';
import { Modal } from '../../../shared/components/Modal';
import { saveCollection, deleteCollection } from '../../../infrastructure/local-store/writes';
import { useToast } from '../../../shared/components/Toast';
import { ColorPicker } from '../../../shared/components/ColorPicker';
import { useConfirm } from '../../../shared/components/ConfirmDialog';
import { useWorkspace } from '../../workspace/WorkspaceProvider';
import type { Collection } from '../../../shared/types/domain';
import { ACCENT_PALETTE } from '../../../shared/constants/config';
import { systemAccentColor } from '../../../shared/utilities/core';

export function CollectionForm({
  open,
  onClose,
  collection,
}: {
  open: boolean;
  onClose: () => void;
  collection?: Collection | null;
}) {
  const toast = useToast();
  const confirm = useConfirm();
  const { refreshLimits, isAnonymous } = useWorkspace();
  const [name, setName] = useState(collection?.name ?? '');
  const [description, setDescription] = useState(collection?.description ?? '');
  const [color, setColor] = useState(collection?.color ?? '');
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setBusy(true);
    try {
      await saveCollection(
        { name: name.trim(), description: description || null, color: color || null },
        collection?.id
      );
      await refreshLimits();
      onClose();
    } catch (err) {
      toast('error', err instanceof Error ? err.message : 'Failed to save collection');
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!collection) return;
    const ok = await confirm({
      title: 'Delete collection?',
      message: `Delete "${collection.name}"? Bookmarks are kept.`,
      confirmLabel: 'Delete',
      tone: 'danger',
    });
    if (!ok) return;
    await deleteCollection(collection.id);
    onClose();
  };

  return (
    <Modal open={open} onClose={onClose} title={collection ? 'Edit collection' : 'New collection'}>
      <form onSubmit={submit} className="flex flex-col gap-4">
        <div>
          <label className="label-text">Name</label>
          <input
            className="input-field"
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={200}
            required
            autoFocus
          />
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
          <label className="label-text">Color</label>
          <ColorPicker
            label="Collection color"
            value={color}
            onChange={setColor}
            fallbackColor={systemAccentColor()}
            systemDefault
            presets={[...ACCENT_PALETTE]}
          />
        </div>
        {isAnonymous && (
          <p className="text-[calc(11px_*_var(--font-scale,_1))] text-[var(--muted)]">
            Anonymous mode: collections are stored only on this device (limit applies).
          </p>
        )}
        <div className="mt-2 flex items-center justify-between">
          {collection ? (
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
            <button type="submit" className="btn primary" disabled={busy || !name.trim()}>
              Save
            </button>
          </div>
        </div>
      </form>
    </Modal>
  );
}
