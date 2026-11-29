# Architecture

## Tech stack

- **React 19 + TypeScript + Vite** — SPA, no router; `src/app/App.tsx` is the
  single composition root.
- **Tailwind CSS 4** — design system in `src/styles/tailwind.css` (dark theme,
  glassmorphism, plus a `.btn`/`.panel`/`.input-field` bridge layer that puts
  V2 panels on the v1 aesthetic).
- **Dexie 4 (IndexedDB)** — local-first store (`keeper-v2` database).
- **Supabase** — Postgres + Auth + Storage (`keeper-assets` bucket) + RPCs.
- **dnd-kit** — drag-and-drop for the widget board and collection/site
  reordering. **zod** — validation schemas. **lucide-react** — icons.
- **Vitest + Testing Library** — unit/component/feature/infrastructure
  tests in `src/tests/` (jsdom + fake-indexeddb environment).

## Local-first model

Keeper has two operating modes:

- **Anonymous** — local-only. IndexedDB is the canonical store. Centralized
  limits apply (3 collections, 50 bookmarks, 3 widgets, …) and a proactive
  login prompt appears before quota pressure.
- **Authenticated** — Supabase is canonical. IndexedDB holds a workspace
  snapshot plus a **pending mutation queue**; every local write goes through
  the write bridge (`src/infrastructure/local-store/writes.ts`), which writes
  locally and enqueues a sync mutation. Nothing is lost while offline.

On sign-in the workspace is hydrated from the server; pending mutations are
preserved across sign-out and never overwritten by hydration.

## Code layout

```
src/
  app/App.tsx                 App shell: topbar, collection tabs, dashboard,
                              overlays, providers
  features/<feature>/         One folder per feature (see docs/features.md)
  shared/
    components/               Design-system primitives (Topbar, Modal,
                              ConfirmDialog, Toast, GlobalSearch,
                              AppContextMenu, ColorPicker, …)
    hooks/                    useFocusTrap, useKeyboardShortcuts, useGsap, …
    types/                    Domain types (src/shared/types/domain.ts)
    utilities/                normalizeUrl, uuid, clamp, isHttpUrl, …
    validation/               zod schemas
    constants/                config/constants
  infrastructure/
    supabase/client.ts        Supabase client init
    local-store/db.ts         Dexie schema (KeeperDB) + kv helpers
    local-store/writes.ts     Write bridge: local write + enqueue mutation
    sync-engine/              engine.ts (queue/pull/push/conflicts) + hook.ts
  styles/tailwind.css         Tailwind 4 theme + design system
supabase/
  migrations/                 SQL schema, RLS, RPCs (immutable once applied)
  functions/                  Edge functions: admin-auth, admin-favicon-upload,
                              admin-site-config
```

## App shell (`src/app/App.tsx`)

A single-screen SPA (no router). Renders:

- **Topbar** — collection tabs with pagination (7 per page, dnd-kit reorder),
  sync badge, settings, sign-in.
- **Dashboard home** — global search + widget board + FABs.
- **Collection grid** — sortable site cards with context menus.
- **Settings panel** — multi-section nav (Profile, Appearance, Collections,
  Data); Data expands into sync diagnostics, checkpoints, transfer
  (import/export), and activity tools.
- **Overlays** — modals, context menus, keyboard help, onboarding; Escape
  closes the topmost layer; `useFocusTrap` manages focus.
- **Admin** — reachable at `/admin`, `#/admin`, or `?view=admin`.

Providers wrap the shell: auth, workspace, toasts, confirm dialogs, context
menus.

## UI conventions

- Ported v1 design system: `.auth-*`, `.collection-tab`, `.site-card`,
  `toast-*`, context-menu classes in `tailwind.css`.
- Shared primitives in `src/shared/components/` — reuse them instead of
  native dialogs (`useConfirm`/`useAlert`, `SlideToConfirm` for destructive
  actions).
- All user-facing destructive actions use `ConfirmDialog`; deletion scopes
  require slide-to-confirm.
