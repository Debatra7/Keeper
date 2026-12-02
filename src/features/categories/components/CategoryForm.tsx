import { useState, type FormEvent } from 'react';
import { Modal } from '../../../shared/components/Modal';
import { saveCategory, deleteCategory } from '../../../infrastructure/local-store/writes';
import { useToast } from '../../../shared/components/Toast';
import { ColorPicker } from '../../../shared/components/ColorPicker';
import { useConfirm } from '../../../shared/components/ConfirmDialog';
import { useWorkspace } from '../../workspace/WorkspaceProvider';
import { track } from '../../analytics/service';
import type { Category } from '../../../shared/types/domain';
import { ACCENT_PALETTE } from '../../../shared/constants/config';
import { systemAccentColor } from '../../../shared/utilities/core';

export function CategoryForm({
  open,
  onClose,
  category,
}: {
  open: boolean;
  onClose: () => void;
  category?: Category | null;
}) {
  const toast = useToast();
  const confirm = useConfirm();
  const { refreshLimits, isAnonymous } = useWorkspace();
  const [name, setName] = useState(category?.name ?? '');
  const [description, setDescription] = useState(category?.description ?? '');
  const [color, setColor] = useState(category?.color ?? '');
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setBusy(true);
    try {
      await saveCategory(
        { name: name.trim(), description: description || null, color: color || null },
        category?.id
      );
      if (!category) void track('category_created', { source: 'form' });
      await refreshLimits();
      onClose();
    } catch (err) {
      toast('error', err instanceof Error ? err.message : 'Failed to save category');
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!category) return;
    const ok = await confirm({
      title: 'Delete category?',
      message: `Delete "${category.name}"? Bookmarks are kept.`,
      confirmLabel: 'Delete',
      tone: 'danger',
    });
    if (!ok) return;
    await deleteCategory(category.id);
    onClose();
  };

  return (
    <Modal open={open} onClose={onClose} title={category ? 'Edit category' : 'New category'}>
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
            label="Category color"
            value={color}
            onChange={setColor}
            fallbackColor={systemAccentColor()}
            systemDefault
            presets={[...ACCENT_PALETTE]}
          />
        </div>
        {isAnonymous && (
          <p className="text-[calc(11px_*_var(--font-scale,_1))] text-[var(--muted)]">
            Anonymous mode: categories are stored only on this device (limit applies).
          </p>
        )}
        <div className="mt-2 flex items-center justify-between">
          {category ? (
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
