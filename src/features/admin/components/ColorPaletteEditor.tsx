import { useState } from 'react';
import { GripVertical, Plus, Trash2 } from 'lucide-react';
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core';
import {
  SortableContext,
  arrayMove,
  rectSortingStrategy,
  sortableKeyboardCoordinates,
  useSortable,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { useToast } from '../../../shared/components/Toast';

const COLOR_INPUT_CLS =
  'h-[43px] w-11 shrink-0 cursor-pointer rounded border border-[var(--line)] bg-transparent p-1';
const MAX_COLORS = 50;
const HEX = /^#[0-9a-f]{6}$/i;

function SortableColorChip({ color, onRemove }: { color: string; onRemove: (c: string) => void }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: color,
  });
  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={`flex items-center gap-2 rounded-lg border border-[var(--line)] bg-[var(--surface-soft)] px-3 py-1.5 ${isDragging ? 'opacity-75' : ''}`}
    >
      <div
        {...attributes}
        {...listeners}
        className="flex cursor-grab items-center gap-2 select-none active:cursor-grabbing"
        title="Drag to reorder"
      >
        <GripVertical size={13} className="text-[var(--muted)]" />
        <span
          className="h-4 w-4 rounded-full border border-white/20"
          style={{ background: color }}
        />
        <span className="font-mono text-[calc(11px_*_var(--font-scale,_1))] uppercase">
          {color}
        </span>
      </div>
      <button
        type="button"
        onClick={() => onRemove(color)}
        title={`Remove ${color}`}
        aria-label={`Remove ${color}`}
        className="admin-remove-button ml-1"
      >
        <Trash2 size={13} />
      </button>
    </div>
  );
}

// Draggable color palette editor shared by the admin accent palette and the
// solid background color options: reorder chips, add hex colors, remove.
export function ColorPaletteEditor({
  colors,
  onChange,
  addLabel = 'ADD COLOR',
  buttonLabel = 'Add swatch',
  placeholder = '#6366f1',
}: {
  colors: string[];
  onChange: (colors: string[]) => void;
  addLabel?: string;
  buttonLabel?: string;
  placeholder?: string;
}) {
  const toast = useToast();
  const [newColorInput, setNewColorInput] = useState('');
  const [colorInputError, setColorInputError] = useState<string | null>(null);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );

  const addColor = () => {
    const val = newColorInput.trim().toLowerCase();
    if (!HEX.test(val)) {
      setColorInputError('Please enter a valid 6-character hex color (e.g. #6366f1).');
      return;
    }
    if (colors.some((c) => c.toLowerCase() === val)) {
      setColorInputError(`"${val.toUpperCase()}" is already in the list.`);
      return;
    }
    if (colors.length >= MAX_COLORS) {
      setColorInputError('List is full (max 50). Remove one first.');
      return;
    }
    setColorInputError(null);
    onChange([...colors, val]);
    setNewColorInput('');
  };

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const oldIndex = colors.indexOf(String(active.id));
    const newIndex = colors.indexOf(String(over.id));
    if (oldIndex === -1 || newIndex === -1) return;
    onChange(arrayMove(colors, oldIndex, newIndex));
  };

  const removeColor = (colorToRemove: string) => {
    if (colors.length <= 1) {
      toast('error', 'At least one color must remain.');
      return;
    }
    onChange(colors.filter((c) => c !== colorToRemove));
  };

  return (
    <div>
      <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
        <SortableContext items={colors} strategy={rectSortingStrategy}>
          <div className="flex flex-wrap items-center gap-2.5">
            {colors.map((color) => (
              <SortableColorChip key={color} color={color} onRemove={removeColor} />
            ))}
          </div>
        </SortableContext>
      </DndContext>
      <div className="mt-5 w-full space-y-1.5">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <input
            type="color"
            className={COLOR_INPUT_CLS}
            value={HEX.test(newColorInput) ? newColorInput : '#6366f1'}
            onChange={(e) => {
              setNewColorInput(e.target.value);
              if (colorInputError) setColorInputError(null);
            }}
          />
          <input
            className="field min-w-0 uppercase sm:flex-1"
            value={newColorInput}
            onChange={(e) => {
              setNewColorInput(e.target.value);
              if (colorInputError) setColorInputError(null);
            }}
            onKeyDown={(e) => e.key === 'Enter' && addColor()}
            placeholder={placeholder}
            maxLength={7}
          />
          <button type="button" className="btn shrink-0 !min-h-[43px]" onClick={addColor}>
            <Plus size={14} /> {buttonLabel}
          </button>
        </div>
        {colorInputError ? (
          <p className="text-[calc(11px_*_var(--font-scale,_1))] text-[var(--danger)]">
            {colorInputError}
          </p>
        ) : (
          <label className="sr-only">{addLabel}</label>
        )}
      </div>
    </div>
  );
}
