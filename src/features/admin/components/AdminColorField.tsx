import { ColorPicker } from '../../../shared/components/ColorPicker';

// Admin color field: the same swatch picker visitors get in settings, plus a
// hex text input for precise entry.
export function AdminColorField({
  label,
  value,
  onChange,
  presets,
  fallbackColor = '#5a6472',
}: {
  label: string;
  value: string;
  onChange: (color: string) => void;
  presets?: string[];
  fallbackColor?: string;
}) {
  // When the current color is one of the saved palette swatches, the hex
  // field is locked — the color "belongs" to the palette entry.
  const isPresetColor = presets?.some((p) => p.toLowerCase() === value.toLowerCase()) ?? false;
  return (
    <div>
      <span className="label-text">{label}</span>
      <ColorPicker
        label={label}
        value={value}
        onChange={onChange}
        presets={presets}
        fallbackColor={fallbackColor}
      />
      <input
        className={`field mt-2 max-w-44 font-mono uppercase ${isPresetColor ? 'opacity-60' : ''}`}
        value={value}
        onChange={(e) => {
          const v = e.target.value;
          if (/^#[0-9a-fA-F]{0,6}$/.test(v)) onChange(v);
        }}
        onBlur={() => {
          if (!/^#[0-9a-f]{6}$/i.test(value)) onChange(fallbackColor);
        }}
        placeholder="#a8b5ff"
        maxLength={7}
        readOnly={isPresetColor}
        aria-readonly={isPresetColor}
        title={
          isPresetColor
            ? 'This color comes from the saved palette — pick a different swatch or edit the palette to change it'
            : undefined
        }
        aria-label={`${label} hex value`}
      />
      {isPresetColor && (
        <p className="mt-1.5 text-[calc(11px_*_var(--font-scale,_1))] leading-5 text-[var(--muted)]">
          This color is from the saved palette — the hex field is locked. Pick another swatch
          or edit the palette below.
        </p>
      )}
    </div>
  );
}
