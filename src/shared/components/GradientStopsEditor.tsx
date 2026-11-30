import { Plus, X } from 'lucide-react';
import { ColorPicker } from './ColorPicker';

export const GRADIENT_MIN_STOPS = 2;
export const GRADIENT_MAX_STOPS = 7;

// Multi-stop gradient editor shared by user settings (Blend background) and
// the admin site defaults. `stops` may contain '' for the leading
// `allowDefaultStops` entries — those render as "follow default" and resolve
// to `defaults[i]` for preview/persistence. Preset swatches are the generic
// color presets, not the admin accent palette.
export function GradientStopsEditor({
  stops,
  onChange,
  defaults,
  allowDefaultStops = 0,
  max = GRADIENT_MAX_STOPS,
  presets,
}: {
  stops: string[];
  onChange: (stops: string[]) => void;
  /** Concrete fallback hex per index ('' entries and the color input). */
  defaults: string[];
  /** How many leading stops may be '' (system default). */
  allowDefaultStops?: number;
  max?: number;
  /** Swatch presets for each stop's ColorPicker (defaults to the generic set). */
  presets?: string[];
}) {
  const fallback = (i: number) => defaults[Math.min(i, defaults.length - 1)] || '#5a6472';
  const resolved = stops.map((c, i) => c || fallback(i));

  const setStop = (i: number, value: string) =>
    onChange(stops.map((c, j) => (j === i ? value : c)));
  const addStop = () => onChange([...stops, fallback(stops.length)]);
  const removeStop = (i: number) => onChange(stops.filter((_, j) => j !== i));

  return (
    <div className="flex flex-col gap-3">
      <div
        className="gradient-preview"
        role="img"
        aria-label="Gradient preview"
        style={{ background: `linear-gradient(135deg, ${resolved.join(', ')})` }}
      />
      {stops.map((c, i) => (
        <div key={i}>
          <span className="gradient-stop-label">Color {i + 1}</span>
          <div className="flex items-center gap-2">
            <ColorPicker
              label={`Gradient color ${i + 1}`}
              value={c}
              onChange={(v) => setStop(i, v)}
              systemDefault={i < allowDefaultStops}
              fallbackColor={fallback(i)}
              presets={presets}
            />
            {i >= GRADIENT_MIN_STOPS && (
              <button
                type="button"
                className="gradient-pair-remove-static shrink-0"
                title={`Remove color ${i + 1}`}
                aria-label={`Remove gradient color ${i + 1}`}
                onClick={() => removeStop(i)}
              >
                <X size={11} />
              </button>
            )}
          </div>
        </div>
      ))}
      {stops.length < max && (
        <button type="button" className="btn self-start" onClick={addStop}>
          <Plus size={13} /> Add color
        </button>
      )}
    </div>
  );
}
