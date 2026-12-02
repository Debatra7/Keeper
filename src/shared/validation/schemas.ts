import { z } from 'zod';
import type { ImageRef } from '../types/domain';

// Zod schemas mirroring server-side constraints (spec §20 conventions).
// Client validation is UX; the server re-validates in keeper_apply_mutations.

export const imageRefSchema = z
  .union([
    z.object({ type: z.literal('url'), url: z.string().url().max(2048) }),
    z.object({ type: z.literal('upload'), asset_id: z.string().uuid() }),
  ])
  .nullable();

export const categorySchema = z.object({
  name: z.string().min(1).max(200),
  description: z.string().max(2000).nullish(),
  color: z
    .string()
    .regex(/^#[0-9A-Fa-f]{6}$/)
    .nullish(),
  background: imageRefSchema.optional(),
  fontFamily: z.string().max(100).nullish(),
  nameFontFamily: z.string().max(100).nullish(),
  cardFontFamily: z.string().max(100).nullish(),
  titleFontSize: z.number().int().min(8).max(96).nullish(),
  cardFontSize: z.number().int().min(8).max(96).nullish(),
  sortOrder: z.number().int().default(0),
  isPinned: z.boolean().default(false),
});

export const bookmarkSchema = z.object({
  name: z.string().min(1).max(300),
  url: z.string().min(1).max(4096).refine(isHttpish, 'URL must be http(s)'),
  description: z.string().max(2000).nullish(),
  notes: z.string().max(20000).nullish(),
  icon: imageRefSchema.optional(),
  thumbnail: imageRefSchema.optional(),
  tags: z.array(z.string().max(50)).max(50).default([]),
  metadata: z.record(z.string(), z.unknown()).default({}),
});

function isHttpish(v: string): boolean {
  return /^https?:\/\//i.test(v);
}

export const widgetSchema = z.object({
  widgetType: z.enum(['clock', 'calendar', 'list', 'notes', 'countdown', 'weather']),
  x: z.number().finite(),
  y: z.number().finite(),
  width: z.number().min(40).max(4000),
  height: z.number().min(40).max(4000),
  sortOrder: z.number().int().default(0),
  isLocked: z.boolean().default(false),
  layout: z.record(z.string(), z.unknown()).default({}),
  config: z.record(z.string(), z.unknown()).default({}),
});

export const listSchema = z.object({
  name: z.string().min(1).max(200),
  description: z.string().max(2000).nullish(),
  config: z.record(z.string(), z.unknown()).default({}),
});

export const listItemSchema = z
  .object({
    listId: z.string().uuid(),
    bookmarkId: z.string().uuid().nullish(),
    url: z.string().max(4096).nullish(),
    title: z.string().min(1).max(300),
    description: z.string().max(2000).nullish(),
    metadata: z.record(z.string(), z.unknown()).default({}),
    sortOrder: z.number().int().default(0),
  })
  .refine((v) => v.bookmarkId || v.url, { message: 'item needs a bookmark ref or url' });

export const themeSchema = z.object({
  name: z.string().min(1).max(200),
  themeVersion: z.number().int().positive().default(1),
  themeData: z.record(z.string(), z.unknown()).default({}),
});

export const settingsSchema = z.object({
  settingsVersion: z.number().int().positive().default(1),
  accentColor: z
    .string()
    .regex(/^#[0-9A-Fa-f]{6}$/)
    .nullish(),
  backgroundMode: z.enum(['solid', 'gradient', 'image', 'upload']).nullish(),
  backgroundColor1: z.string().nullish(),
  backgroundColor2: z.string().nullish(),
  backgroundColors: z
    .array(z.string().regex(/^#[0-9A-Fa-f]{6}$/))
    .min(2)
    .max(7)
    .nullish(),
  backgroundImage: imageRefSchema.optional(),
  fontFamily: z.string().max(100).nullish(),
  uiSize: z.enum(['small', 'medium', 'large', 'xlarge']).nullish(),
  searchPosition: z.object({ x: z.number(), y: z.number() }).nullish(),
  wallpaperUrls: z.array(z.string().url().max(2048)).max(20).nullish(),
  locale: z.string().max(20).nullish(),
  timezone: z.string().max(60).nullish(),
  timeFormat: z.enum(['12', '24']).nullish(),
  dateStyle: z.enum(['short', 'medium', 'long', 'full']).nullish(),
  accessibility: z.record(z.string(), z.unknown()).default({}),
  shortcuts: z.record(z.string(), z.unknown()).default({}),
});

/** Parse helper: returns data or throws with first issue. */
export function parseOrThrow<T>(schema: z.ZodType<T>, data: unknown): T {
  const r = schema.safeParse(data);
  if (!r.success) throw new Error(r.error.issues[0]?.message ?? 'validation failed');
  return r.data;
}

export function toImageRef(v: unknown): ImageRef {
  const r = imageRefSchema.safeParse(v ?? null);
  return r.success ? r.data : null;
}
