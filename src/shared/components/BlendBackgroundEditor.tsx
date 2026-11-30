import { Plus, X } from 'lucide-react';
import { cn } from '../utilities/core';
import {
  GradientStopsEditor,
  GRADIENT_MAX_STOPS,
  GRADIENT_MIN_STOPS,
} from './GradientStopsEditor';

const HEX = /^#[0-9a-f]{6}$/i;
const MAX_PRESETS = 24;

const presetKey = (stops: string[]) => stops.join(',').toLowerCase();

// Blend background editor shared by admin site defaults and user appearance
// settings: the stops editor (with optional swatch presets per stop) plus a
// saved-blends gallery. Fully presentational — callers own stops and presets.
export function BlendBackgroundEditor({
  stops,
  onStopsChange,
  presets,
  onPresetsChange,
  colorPresets,
  defaults,
  allowDefaultStops = 0,
  systemPresets,
  className,
}: {
  stops: string[];
  onStopsChange: (stops: string[]) => void;
  presets: string[][];
  onPresetsChange: (presets: string[][]) => void;
  /** Swatch presets shown in each stop's ColorPicker. */
  colorPresets?: string[];
  /** Fallback hex per stop index for the color inputs. */
  defaults: string[];
  /** How many leading stops may be '' (follow system default). */
  allowDefaultStops?: number;
  /** Read-only presets (e.g. site-wide blends set by admin) — shown with a
   *  badge, never deletable, and excluded from onPresetsChange diffs. */
  systemPresets?: string[][];
  className?: string;
}) {
  const validStops = stops.filter((c) => HEX.test(c));
  const canSave = validStops.length >= GRADIENT_MIN_STOPS;
  const isDuplicate = [...presets, ...(systemPresets ?? [])].some(
    (p) => presetKey(p) === presetKey(validStops)
  );

  const savePreset = () => {
    if (!canSave || isDuplicate || validStops.length > GRADIENT_MAX_STOPS) return;
    onPresetsChange([[...validStops].slice(0, GRADIENT_MAX_STOPS), ...presets].slice(0, MAX_PRESETS));
  };

  return (
    <div className={cn('flex flex-col gap-4', className)}>
      <GradientStopsEditor
        stops={stops}
        onChange={onStopsChange}
        defaults={defaults}
        presets={colorPresets}
        allowDefaultStops={allowDefaultStops}
      />

      <div className="gradient-pairs">
        <span className="gradient-pairs-title">SAVED BLENDS</span>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            className="btn"
            onClick={savePreset}
            disabled={!canSave || isDuplicate}
            title={
              !canSave
                ? 'Pick at least two colors to save a blend'
                : isDuplicate
                  ? 'This blend is already saved'
                  : 'Save the current stops as a preset'
            }
          >
            <Plus size={13} /> Save blend
          </button>
          {!canSave && (
            <span className="text-[calc(11px_*_var(--font-scale,_1))] text-[var(--muted)]">
              Pick at least two colors to save a blend.
            </span>
          )}
          {canSave && isDuplicate && (
            <span className="text-[calc(11px_*_var(--font-scale,_1))] text-[var(--muted)]">
              This blend is already saved.
            </span>
          )}
        </div>
        {(systemPresets?.length || presets.length > 0) && (
          <div className="gradient-pairs-list">
            {(systemPresets ?? []).map((preset) => (
              <span key={`site-${presetKey(preset)}`} className="gradient-pair-item">
                <button
                  type="button"
                  className="gradient-pair"
                  style={{ background: `linear-gradient(135deg, ${preset.join(', ')})` }}
                  title={`${preset.join(' → ')} — site preset, click to apply`}
                  aria-label={`Apply site blend preset ${preset.join(' to ')}`}
                  onClick={() => onStopsChange([...preset])}
                />
                <span className="absolute -bottom-1 -right-1 rounded-full bg-[var(--accent)] px-1 py-px text-[calc(8px_*_var(--font-scale,_1))] font-bold uppercase leading-none text-black/80">
                  Site
                </span>
              </span>
            ))}
            {presets.map((preset) => (
              <span key={presetKey(preset)} className="gradient-pair-item">
                <button
                  type="button"
                  className="gradient-pair"
                  style={{ background: `linear-gradient(135deg, ${preset.join(', ')})` }}
                  title={`${preset.join(' → ')} — click to apply`}
                  aria-label={`Apply blend preset ${preset.join(' to ')}`}
                  onClick={() => onStopsChange([...preset])}
                />
                <button
                  type="button"
                  className="gradient-pair-remove"
                  title="Remove preset"
                  aria-label={`Remove blend preset ${preset.join(' to ')}`}
                  onClick={() =>
                    onPresetsChange(presets.filter((p) => presetKey(p) !== presetKey(preset)))
                  }
                >
                  <X size={10} />
                </button>
              </span>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
