import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../../../infrastructure/local-store/db';
import { useSiteConfig } from '../../admin/service';
import { BlendBackgroundEditor } from '../../../shared/components/BlendBackgroundEditor';
import {
  addGradientPreset,
  parseGradientPresets,
  removeGradientPreset,
  GRADIENT_PRESETS_KEY,
} from '../services/gradientPresets';

const keyOf = (stops: string[]) => stops.join(',').toLowerCase();

// User-side Blend background editor: the shared admin/user blend component,
// backed by the per-user preset store (Dexie) instead of site config.
export function UserBlendEditor({
  stops,
  onStopsChange,
  defaults,
}: {
  stops: string[];
  onStopsChange: (stops: string[]) => void;
  /** Fallback hex per stop index for '' (follow-default) entries. */
  defaults: string[];
}) {
  const siteConfig = useSiteConfig();
  const rows = useLiveQuery(
    () =>
      Promise.all([
        db.userData.get(GRADIENT_PRESETS_KEY),
        db.userData.get('appearance.gradient-pairs'),
      ]),
    []
  );
  const presets = parseGradientPresets(rows?.[0]?.data).length
    ? parseGradientPresets(rows?.[0]?.data)
    : parseGradientPresets(rows?.[1]?.data);
  const presetList = presets.map((p) => p.colors);

  const handlePresetsChange = async (next: string[][]) => {
    const nextKeys = new Set(next.map(keyOf));
    const currentKeys = new Set(presetList.map(keyOf));
    for (const preset of presets) {
      if (!nextKeys.has(keyOf(preset.colors))) await removeGradientPreset(preset.id);
    }
    for (const stops of next) {
      if (!currentKeys.has(keyOf(stops))) await addGradientPreset(stops);
    }
  };

  return (
    <BlendBackgroundEditor
      stops={stops}
      onStopsChange={onStopsChange}
      presets={presetList}
      onPresetsChange={(next) => void handlePresetsChange(next)}
      defaults={defaults}
      allowDefaultStops={2}
      systemPresets={siteConfig.gradientPresets}
    />
  );
}
