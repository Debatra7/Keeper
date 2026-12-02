import { FolderPlus, ArrowUpRight } from 'lucide-react';
import { ColorPicker } from '../../../shared/components/ColorPicker';

interface CategoryModalProps {
  isEditing: boolean;
  categoryName: string;
  categoryColor: string;
  defaultAccent: string;
  accentPalette?: string[];
  onNameChange: (name: string) => void;
  onColorChange: (color: string) => void;
  onSave: () => void;
  onCancel: () => void;
}

export function CategoryModal({
  isEditing,
  categoryName,
  categoryColor,
  defaultAccent,
  accentPalette,
  onNameChange,
  onColorChange,
  onSave,
  onCancel,
}: CategoryModalProps) {
  return (
    <>
      <span className="modal-icon">
        <FolderPlus size={20} />
      </span>
      <div className="modal-eyebrow">{isEditing ? 'UPDATE CATEGORY' : 'A NEW LITTLE CORNER'}</div>
      <h2>{isEditing ? 'Rename category' : 'Create a category'}</h2>
      <p>
        {isEditing
          ? 'Choose a name that feels right.'
          : 'Give your favorite places a place of their own.'}
      </p>
      <label className="field-label">CATEGORY NAME</label>
      <input
        className="field"
        autoFocus
        placeholder="e.g. Weekend reading"
        value={categoryName}
        onChange={(e) => onNameChange(e.target.value)}
        onKeyDown={(e) => e.key === 'Enter' && onSave()}
      />
      <label className="field-label">CATEGORY COLOR</label>
      <ColorPicker
        label="Category color"
        value={categoryColor}
        fallbackColor={defaultAccent}
        systemDefault
        presets={accentPalette}
        onChange={onColorChange}
      />
      <div className="modal-actions">
        <button className="cancel-button" onClick={onCancel}>
          Cancel
        </button>
        <button className="primary-button" onClick={onSave}>
          {isEditing ? 'Save changes' : 'Create category'} <ArrowUpRight size={15} />
        </button>
      </div>
    </>
  );
}
