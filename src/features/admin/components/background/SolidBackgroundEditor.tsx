import { AdminColorField } from '../AdminColorField';
import { ColorPaletteEditor } from '../ColorPaletteEditor';

const HEX = /^#[0-9a-f]{6}$/i;

// Solid background mode editor: a dedicated background color palette managed
// like the accent palette (drag to reorder, add/remove swatches), with the
// shared ColorPicker + hex input and a large live preview of the chosen color.
export function SolidBackgroundEditor({
  value,
  onChange,
  presets,
  onPresetsChange,
  fallbackColor = '#0b0d10',
}: {
  value: string;
  onChange: (color: string) => void;
  /** Background color palette shown as picker swatches and managed below. */
  presets: string[];
  onPresetsChange: (colors: string[]) => void;
  fallbackColor?: string;
}) {
  const previewColor = HEX.test(value) ? value : fallbackColor;

  return (
    <div className="flex w-full flex-col gap-4">
      <AdminColorField
        label="BACKGROUND COLOR"
        value={value}
        onChange={onChange}
        presets={presets}
        fallbackColor={fallbackColor}
      />
      <div>
        <span className="label-text">PREVIEW</span>
        <div
          className="flex h-20 items-end overflow-hidden rounded-lg border border-[var(--line)] p-3"
          style={{ background: previewColor }}
          role="img"
          aria-label={`Solid background preview ${previewColor}`}
        >
          <span className="rounded-md bg-black/25 px-2 py-1 font-mono text-[calc(11px_*_var(--font-scale,_1))] text-white/80 backdrop-blur-sm">
            {previewColor}
          </span>
        </div>
      </div>
      <div className="border-t border-[var(--line)] pt-5">
        <h3 className="text-[calc(13px_*_var(--font-scale,_1))] font-semibold">
          Background color palette
        </h3>
        <p className="mt-1 text-[calc(12px_*_var(--font-scale,_1))] leading-5 text-[var(--muted)]">
          Drag swatches to reorder how they appear in the picker, or add a new color.
        </p>
        <ColorPaletteEditor
          colors={presets}
          onChange={onPresetsChange}
          addLabel="ADD BACKGROUND COLOR"
          buttonLabel="Add background color"
          placeholder="#0b0d10"
        />
      </div>
      <p className="text-[calc(11px_*_var(--font-scale,_1))] leading-5 text-[var(--muted)]">
        Solid background uses this color for every visitor. Palette changes affect only the
        background color picker above.
      </p>
    </div>
  );
}
