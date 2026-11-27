# Keeper V2 — Agent Guide

This repository implements **Keeper V2**, a local-first bookmark/workspace app backed by Supabase.
The authoritative product spec is `Keeper_V2_Final_Specification.md` (repo root / user Downloads).

## Golden rules for agents

1. **Read `PROGRESS.md` first.** It tracks which spec stage is done and what remains.
2. **Feature-based structure is mandatory** (spec §19). Put code under
   `src/features/<feature>/{components,hooks,services,schemas,types}`.
   Shared primitives go in `src/shared`, infrastructure in `src/infrastructure`.
   Do not create catch-all modules.
3. **Local-first:** the client works offline. Authenticated users' canonical store is
   Supabase; local IndexedDB (Dexie) holds the workspace snapshot + pending mutation queue.
   Anonymous users are local-only and subject to centralized limits.
4. **Server authority:** limits, entitlements, feature flags, sync cursors and privileged
   operations are enforced server-side (RLS + RPC). Client checks are UX only.
5. **No silent data loss:** never auto-delete user data on quota/entitlement pressure;
   tombstone deletes; never discard pending mutations.
6. **Security:** RLS on every user-owned table; composite `(id, user_id)` FKs prevent
   cross-user references; assets referenced by UUID, never by signed URL.
7. Keep code compact, typed, and consistent with existing conventions. Verify with
   `npm run typecheck`, `npm run lint`, `npm test`, `npm run build`.

## Layout

```
src/
  app/            routes, providers, layouts
  features/       auth, workspace, collections, bookmarks, widgets, lists,
                  themes, assets, import-export, sync, checkpoints, analytics,
                  notifications, settings, activity, entitlements
  shared/         components, hooks, utilities, validation, types, constants
  infrastructure/ supabase client, local-storage (Dexie), sync-engine, logging
supabase/
  migrations/     V2 schema + RLS + RPCs (do not edit applied migrations; add new ones)
  functions/      edge functions (admin, asset processing)
```

## Key docs

- `PROGRESS.md` — phased progress tracker (update it whenever you complete work).
- `Keeper_V2_Final_Specification.md` — full spec (sections referenced throughout code).
- `supabase/migrations/20261128000000_keeper_v2_schema.sql` — canonical V2 schema.

## Commands

- `npm run dev` — Vite dev server
- `npm run typecheck` / `npm run lint` / `npm test` / `npm run build` / `npm run ci`
- `npx supabase db push` — apply migrations (requires linked project + auth)
