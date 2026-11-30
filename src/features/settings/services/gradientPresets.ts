import { db } from '../../../infrastructure/local-store/db';
import { saveUserData } from '../../../infrastructure/local-store/writes';
import { uuid } from '../../../shared/utilities/core';

// Saved gradient presets for the Blend background mode (2–7 color stops).
// Stored as a user_data blob so they persist locally, sync across devices for
// authenticated users, and survive sign-out like other workspace data.

export const GRADIENT_PRESETS_KEY = 'appearance.gradient-presets';
// Key used by the original two-color "pairs" version; read as a fallback.
const LEGACY_PRESETS_KEY = 'appearance.gradient-pairs';
const MAX_PRESETS = 24;
const HEX = /^#[0-9a-f]{6}$/i;
export const MIN_GRADIENT_STOPS = 2;
export const MAX_GRADIENT_STOPS = 7;

export interface GradientPreset {
  id: string;
  colors: string[];
}

function normalizeStops(colors: unknown): string[] | null {
  if (!Array.isArray(colors)) return null;
  const stops = colors
    .filter((c): c is string => typeof c === 'string' && HEX.test(c))
    .map((c) => c.toLowerCase())
    .slice(0, MAX_GRADIENT_STOPS);
  return stops.length >= MIN_GRADIENT_STOPS ? stops : null;
}

export function parseGradientPresets(data: unknown): GradientPreset[] {
  const d = data as { presets?: unknown; pairs?: unknown } | null | undefined;
  const list = Array.isArray(d?.presets)
    ? d.presets
    : // Legacy shape from the two-color "pairs" version.
      Array.isArray(d?.pairs)
      ? (d.pairs as { id?: unknown; color1?: unknown; color2?: unknown }[]).map((p) => ({
          id: p?.id,
          colors: [p?.color1, p?.color2],
        }))
      : [];
  const out: GradientPreset[] = [];
  for (const p of list as { id?: unknown; colors?: unknown }[]) {
    const colors = normalizeStops(p?.colors);
    if (colors && typeof p?.id === 'string') out.push({ id: p.id, colors });
  }
  return out;
}

async function readPresets(): Promise<GradientPreset[]> {
  const row = await db.userData.get(GRADIENT_PRESETS_KEY);
  const presets = parseGradientPresets(row?.data);
  if (presets.length) return presets;
  const legacy = await db.userData.get(LEGACY_PRESETS_KEY);
  return parseGradientPresets(legacy?.data);
}

async function writePresets(presets: GradientPreset[]) {
  await saveUserData(GRADIENT_PRESETS_KEY, { presets });
}

/** Returns 'duplicate' when the same stop sequence already exists. */
export async function addGradientPreset(colors: string[]): Promise<'added' | 'duplicate'> {
  const stops = normalizeStops(colors);
  if (!stops) return 'duplicate';
  const presets = await readPresets();
  const key = stops.join(',');
  if (presets.some((p) => p.colors.join(',') === key)) return 'duplicate';
  await writePresets([{ id: uuid(), colors: stops }, ...presets].slice(0, MAX_PRESETS));
  return 'added';
}

export async function removeGradientPreset(id: string) {
  const presets = await readPresets();
  await writePresets(presets.filter((p) => p.id !== id));
}
