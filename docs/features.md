# Features

Each feature lives in `src/features/<feature>/` following the
`{components,hooks,services,schemas,types}` convention. Panels that manage
workspace data are surfaced inside **Settings → Data** subsections.

## auth — `features/auth`

- `AuthProvider` + `AuthScreen` (email/password + reset flow; OAuth helpers
  remain for future use). Anonymous mode supported.
- Account deletion entry point (Settings → Profile → Data → Account).

## merge — `features/merge`

- Anonymous→account merge preview dialog + service. Gated by the
  `anonymousWorkspace` marker + `workspaceOwnerId` so a hydrated or
  signed-out cache doesn't falsely trigger merges. Offers merge / discard /
  keep-local paths; auth keys preserved on discard.

## workspace — `features/workspace`

- `WorkspaceProvider` — active collection, live Dexie queries
  (`dexie-react-hooks`), tombstone filtering, sort order.

## collections — `features/collections`

- Collections CRUD (`CollectionModal`, `CollectionForm`,
  `CollectionStylePanel`), sidebar, and the topbar tab strip.
- Tab strip: 7 tabs/page, dnd-kit reorder persisted via
  `reorderCollections`, hover-flip page arrows, drag-overlay ghost.
- v1-style site cards (`SiteCard`, `SiteModal`, `CollectionGrid`) with
  favicons, context menus, and cross-collection drag.

## bookmarks — `features/bookmarks`

- `BookmarkGrid` + `BookmarkForm` — zod-validated, `normalizeUrl`/
  `ensureHttpUrl` URL handling, membership writes via sync-queued helpers
  (`addToCollection`/`removeFromCollection`,
  `reorderCollectionBookmarks`).

## widgets — `features/widgets`

- `DashboardWidgets` (dashboard board) + `WidgetBoard`: freeform
  drag/move/resize with layout persistence, lock, z-order, JSONB config.
  Position/size/lock saved via `saveWidget`/`deleteWidget`; final rect
  reported on pointer-up.

## lists — `features/lists`

- `ListsPanel` — lists + items (bookmark refs + website entries), list/item
  context-menu actions.

## themes — `features/themes`

- `ThemesPanel` — versioned theme snapshots: apply/save/export/delete.

## settings — `features/settings`

- `SettingsPanel` — v1 multi-section layout (Profile, Appearance,
  Collections, Data). Appearance includes themes; Data holds sync,
  checkpoints, transfer, and activity tools. `services/reset.ts` implements
  the three-scope delete (local-only / cloud-only / both) behind a
  drag-to-confirm `SlideToConfirm`.

## import-export — `features/import-export`

- `TransferPanel` + `service.ts` + `netscape.ts`.
- Formats: Netscape bookmark HTML, collection/workspace/theme port
  manifests. Manifest import dedupes, remaps ids (incl. `widget_data` and
  `list_items.bookmarkId` refs), skips tombstones, honors the 25 MB HTML cap.

## checkpoints — `features/checkpoints`

- `CheckpointsPanel` + `service.ts`: manual create, retention (10-cap),
  restore with recovery point, per-checkpoint delete, preview modal
  (`fetchCheckpointSnapshot`), scheduled auto-checkpoints (daily/weekly/
  custom interval via kv, run on app start + 60 s while signed in).

## sync — `features/sync`

- `SyncDiagnostics` — status, backlog, per-mutation errors, retry, device
  registration/revocation. See [sync-engine.md](./sync-engine.md).

## entitlements — `features/entitlements`

- Limits service: anonymous caps + server entitlement checks. Proactive login
  prompt before quota pressure; no silent data deletion.

## assets — `features/assets`

- `keeper_assets` registry + storage policies; URL/upload reference model
  `{type:"url"|"upload"}`. Upload UI is entitlement-gated (partial).

## notifications / activity / analytics — services

- `notifications/service.ts` — notification model.
- `activity/service.ts` + `ActivityPanel` — activity log with copy actions.
- `analytics/service.ts` — privacy-minimized client for
  `keeper_submit_analytics` (allowlisted events).

## admin — `features/admin`

- Admin dashboard at `/admin`, `#/admin`, `?view=admin` for **site
  defaults**: branding/meta, default looks (accent/background/colors/image/
  font/size), sortable accent palette and font lists.
- `AdminAuth` — HMAC session token via the `admin-auth` edge function
  (60-min `sessionStorage` expiry). Writes go through `admin-site-config`;
  favicon upload via `admin-favicon-upload`.
- `fontUtils` — Google Fonts link parsing + font stylesheet sync.
- Client consumption: `useSiteConfig` hook (localStorage cache + remote
  merge + cross-tab sync), `applySiteConfigToDocument` (title/favicon/fonts),
  admin palette drives ColorPicker presets, admin font list drives the
  settings font select.

## shared — `src/shared`

- `components/`: Topbar, AppContextMenu (global context-menu provider with
  `data-context-menu` markers + DOM fallbacks), GlobalSearch (draggable +
  command palette), Toast/ToastProvider, ConfirmDialog (`useConfirm`/
  `useAlert`), SlideToConfirm, Modal, OnboardingModal, KeyboardHelp +
  `useKeyboardShortcuts`, ColorPicker, FontSelector, WallpaperPicker,
  SyncStatusBadge, Select, ToggleRow.
- `hooks/`: `useFocusTrap` (dialog focus management), `useGsap`,
  `useKeyboardShortcuts`.
- `utilities/`, `validation/`, `constants/`, `types/` — shared domain
  helpers, zod schemas, config, and types.
