import { useEffect, useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';

export const FONT_SIZES = [
  { label: 'Small', value: 14 },
  { label: 'Medium', value: 16 },
  { label: 'Large', value: 20 },
  { label: 'Extra large', value: 24 },
] as const;
export type FontSize = (typeof FONT_SIZES)[number]['value'];

export function FontSizeSelector({
  value,
  onChange,
  label = 'Font size',
}: {
  value: FontSize;
  onChange: (size: FontSize) => void;
  label?: string;
}) {
  return (
    <fieldset className="font-size-control">
      <legend>{label}</legend>
      <div>
        {FONT_SIZES.map((option) => (
          <button
            type="button"
            key={option.value}
            className={value === option.value ? 'chosen' : ''}
            aria-pressed={value === option.value}
            onClick={() => onChange(option.value)}
          >
            {option.label}
          </button>
        ))}
      </div>
    </fieldset>
  );
}

export interface FontOption {
  value: string;
  label: string;
  previewFontFamily?: string;
}

export function FontSelector({
  value,
  options,
  onChange,
  size,
  onSizeChange,
  defaultOption,
}: {
  value: string;
  options: readonly string[];
  onChange: (font: string) => void;
  size?: FontSize;
  onSizeChange?: (size: FontSize) => void;
  defaultOption?: FontOption;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setOpen(false);
      }
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('keydown', onKeyDown, true);
    };
  }, [open]);

  const items: FontOption[] = [
    ...(defaultOption ? [defaultOption] : []),
    ...options.map((font) => ({
      value: font,
      label: font,
      previewFontFamily: `'${font}', sans-serif`,
    })),
  ];
  if (value && !items.some((item) => item.value === value)) {
    items.unshift({
      value,
      label: value,
      previewFontFamily: `'${value}', sans-serif`,
    });
  }
  const selected = items.find((item) => item.value === value) ?? {
    value,
    label: value || defaultOption?.label || 'Default',
    previewFontFamily: value ? `'${value}', sans-serif` : defaultOption?.previewFontFamily,
  };

  return (
    <div className="font-picker" ref={rootRef}>
      <button
        type="button"
        className="font-picker-trigger"
        aria-expanded={open}
        aria-controls="font-options"
        onClick={() => setOpen((show) => !show)}
      >
        <span>
          <strong>{selected.label}</strong>
          <small style={{ fontFamily: selected.previewFontFamily }}>Aa · The quick brown fox</small>
        </span>
        <ChevronDown
          size={16}
          className={open ? 'font-picker-chevron open' : 'font-picker-chevron'}
        />
      </button>
      {open && (
        <div className="font-selector" id="font-options" role="group" aria-label="Choose a font">
          {items.map((font) => (
            <button
              key={font.value || 'default'}
              type="button"
              className={`font-option ${value === font.value ? 'selected' : ''}`}
              onClick={() => {
                onChange(font.value);
                setOpen(false);
              }}
              aria-pressed={value === font.value}
            >
              <span className="font-option-name">{font.label}</span>
              <span
                className="font-option-preview"
                style={{ fontFamily: font.previewFontFamily ?? 'sans-serif' }}
              >
                The quick brown fox
              </span>
              {value === font.value && <span className="font-option-current">Selected</span>}
            </button>
          ))}
        </div>
      )}
      {size !== undefined && onSizeChange && (
        <FontSizeSelector value={size} onChange={onSizeChange} />
      )}
    </div>
  );
}
