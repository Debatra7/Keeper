# Keeper V2 — Progress Tracker

Spec: `Keeper_V2_Final_Specification.md` · Stages: §27 · Acceptance: §28

Status legend: `[x]` done · `[~]` partial/scaffolded · `[ ]` not started

> **Verification:** `npm run ci` is green — prettier, oxlint, tsc, 6/6 unit tests,
> vite build all pass. Dev server smoke-tested (serves + transforms OK).

## Phase 0 — Foundation & tracking

- [x] AGENTS.md (architecture rules for agents)
- [x] PROGRESS.md (this file)
- [x] Feature-based `src/` skeleton (features/, shared/, infrastructure/, app/)
- [x] Old V1 `src/` removed; full V2 client written from scratch

## Phase 1 — Database schema (spec §21–§24) — `supabase/migrations/20261128000000_keeper_v2_schema.sql`

- [x] All V2 tables: profiles, user_settings, collections, bookmarks,
      collection_bookmarks, widgets, widget_data, lists, list_items, themes,
      assets, devices, sync_state, change_log, checkpoints, notifications,
      activity_log, analytics_events/daily, site_config, feature_flags, entitlements
- [x] V1 public schema reset via `20261127130000_reset_public_schema.sql` before
      V2 creation (old tables/functions dropped; live V1→V2 migration deferred
      per spec §26)
- [x] RLS + grants on every user-owned table; composite `(id, user_id)` FKs
- [x] Seeded entitlements + site config + feature flags
- [x] RPCs: pull changes, apply mutations (serialized per-user cursor,
      idempotent, transactional), effective entitlements, within-limit check,
      submit analytics, account deletion, clear data
- [x] Migration applied to the linked Supabase project —
      `20261127130000_reset_public_schema.sql` reset the public schema, then
      `20261128000000_keeper_v2_schema.sql` created the V2 schema.

## Phase 2 — Client foundation

- [x] `src/shared/` — domain types, config/constants, utilities (normalizeUrl,
      uuid, clamp, isHttpUrl), zod validation schemas, Modal/Toast/GlobalSearch/Topbar
- [x] `src/infrastructure/` — Supabase client, Dexie 4 local store
      (entities + mutation queue + kv), write bridge (local write + enqueue)
- [x] `src/features/auth` — AuthProvider, AuthScreen (email/password + OAuth),
      anonymous mode, sign-out, account deletion entry point
- [x] `src/features/entitlements` — limits service (anonymous caps, server
      entitlement checks where applicable)
- [x] `src/features/merge` — anonymous→account merge preview dialog + service
      (merge / discard / keep-local paths; auth keys preserved on discard)
- [x] `src/app/App.tsx` + `src/main.tsx` + Tailwind 4 stylesheet

## Phase 3 — Workspace features

- [x] Collections (CRUD, forms, sidebar) + canonical bookmarks + memberships
- [x] Bookmark grid + form (zod-validated, URL normalization)
- [x] Widget board — freeform drag/move/resize with layout persistence,
      lock, z-order, JSONB config (spec §7)
- [x] Lists + list items (bookmark refs + website entries)
- [x] Themes panel (versioned snapshots, apply/save)
- [x] WorkspaceProvider + settings/customization panel

## Phase 4 — Sync engine v2 (spec §12, §24)

- [x] `src/infrastructure/sync-engine/engine.ts` (~600 lines) — mutation queue
      with stable IDs, per-user cursor, pull/push, conflict detection,
      idempotent retries, auto/manual/off modes
- [x] Server-side serialized cursor + atomic mutation application (RPC)
- [x] Device registration/revocation
- [x] Sync diagnostics UI (status, backlog, errors, retry, device info)
- [x] Hydration from server on login; pending-queue preserved across sign-out
- [ ] E2E verification against the live Supabase project (schema pushed;
      auth/sync testing remains)

## Phase 5 — Assets, import/export, recovery, lifecycle

- [x] `keeper_assets` registry + storage policies (migration)
- [x] Assets service (URL/upload reference model `{type:"url"|"upload"}`)
- [x] Import/export: Netscape bookmark parser, collection/workspace/theme
      port formats, manifest-based import, TransferPanel UI
- [x] Checkpoints: manual create, retention, restore with recovery point,
      CheckpointsPanel UI
- [x] Notifications service + model
- [x] Activity log service + ActivityPanel UI
- [x] Account deletion RPCs (grace period, idempotent) + SettingsPanel UI
- [~] Entitlement-gated upload UI — policy/RPC in place, client gate partial

## Phase 6 — Analytics & future

- [x] `keeper_analytics_events` + `keeper_analytics_daily` tables (privacy-minimized)
- [x] `keeper_submit_analytics` RPC (allowlisted events, authenticated grant)
- [x] `src/features/analytics/service.ts` client
- [x] `keeper_feature_flags` + `keeper_entitlements` + effective-entitlements RPC
- [x] Admin dashboard for **site defaults** (ported from V1): `features/admin/`
      with admin-auth session (HMAC token via `admin-auth` edge function,
      60-min sessionStorage expiry), site-config service (public read of
      `keeper_site_config`, writes via `admin-site-config`, favicon upload via
      `admin-favicon-upload`), `fontUtils` (Google Fonts link parsing + font
      stylesheet sync), and a V2-styled dashboard — branding/meta, default
      looks (accent/background/colors/image/font/size), sortable accent
      palette and font lists. Reachable at `/admin`, `#/admin`, `?view=admin`
- [x] Site config consumed client-side: `useSiteConfig` hook (localStorage
      cache + remote merge + cross-tab sync), `applySiteConfigToDocument`
      (title/favicon/fonts) on app load, admin palette drives ColorPicker
      presets (settings + collection modal), admin font list drives the
      settings font select
- [ ] Daily aggregation job (RPC scaffolding exists; scheduling not configured)
- [ ] Admin surface for feature flags/entitlements/analytics (site-config
      dashboard done; flags/entitlements writes need a privileged edge
      function first — spec §21.22)
- [ ] Subscription integration (spec: future, not activated)

## Cross-cutting

- [x] Anonymous limits enforced (collections 3, bookmarks 50, widgets 3, etc.)
- [x] Proactive login prompt before quota pressure
- [x] Tombstones + pending-mutation preservation (no silent data loss)
- [x] Local-first search + Google fallback hook
- [ ] Localization/timezone/accessibility settings UI
- [ ] Responsive/accessibility polish pass
- [ ] V1→V2 live data migration (§26) — intentionally deferred per spec
- [ ] Collaboration features (§17/§24) — intentionally not activated per spec

## UI rebuild — v1 look & feel (latest work)

- [x] Ported v1 shared components into `src/shared/components/`: Topbar,
      AppContextMenu (right-click menus), GlobalSearch (draggable home + palette),
      ToastStack, OnboardingModal, KeyboardHelp + `useKeyboardShortcuts` hook,
      ColorPicker, FontSelector, WallpaperPicker, SyncStatusBadge
- [x] Ported v1 collection UI: `CollectionTab`, `CollectionGrid`, `SiteCard`
      (sortable site cards w/ favicons, drag preview, context menu)
- [x] Ported v1 `tailwind.css` (4278-line design system: dark theme, topbar,
      glassmorphism, context menu, keyboard-help, widget styles)
- [x] Rewrote `App.tsx` to v1 structure: topbar collection tabs w/ pagination,
      dashboard home (search + widgets + FABs), collection grid view,
      context menus, keyboard shortcuts, modals
- [x] V2 panels (sync/checkpoints/transfer/themes/lists/activity) reachable via
      Settings subsections (Collections → themes/lists, Data → tools)
- [x] Providers restored in App shell (blank-screen fix) — verified in browser:
      onboarding, collection CRUD, site cards, context menus, keyboard
      shortcuts, settings, panels, widgets all render and function
- [x] Design-system bridge layer appended to `tailwind.css`: `.btn`
      (+primary/ghost/danger), `.panel`, `.panel-soft`, `.input-field`,
      `.label-text`, `.chip`, `.kbd`, `.glass-row`, text-success/warning/danger —
      brings all V2 panels onto the v1 glass aesthetic without structural changes
- [x] Shared `ConfirmDialog` (`useConfirm`, danger/warning tones) replaces all
      `window.confirm` calls — bookmark/collection delete, checkpoint restore,
      account deletion, App collection delete
- [x] Unified toast system: `ToastProvider`/`useToast` now renders the
      design-system `toast-*` classes — green success, yellow warning,
      red error, blue info — with dismiss; App-local ToastStack removed
- [x] Dedicated v1-style modals restored: `CollectionModal` (ColorPicker
      swatches) and `SiteModal` (eyebrow/field/actions) under
      `features/collections/components/`; delete confirmation uses shared
      `ConfirmDialog`
- [x] `DashboardWidgets` persists position/size/lock via
      `saveWidget`/`deleteWidget` (Dexie + sync queue); drag/resize report the
      final rect on pointer-up
- [x] Move-site and add-site membership writes go through sync-queued helpers
      (`addToCollection`/`removeFromCollection`)
- [x] `SyncStatusBadge` wired to live engine state (`useSyncEngine` + kv
      flags); new `automatedSyncEnabled` flag (`AUTOMATED_SYNC_KEY`) gates
      auto push/interval/online triggers — Sync Now still works manually
- [x] `SettingsPanel` rebuilt as v1 multi-section layout (`settings-layout`
      nav + `settings-main`): every section (Profile, Appearance, Collections,
      Data) expands into collapsible subsections — tools only render after
      expanding their parent (e.g. Data → sync/checkpoints/transfer/activity)
- [x] Collection strip paginates 7 tabs per slide with prev/next arrow buttons;
      "New collection" renders as a `collection-tab`-styled tab at the end of
      the visible array on every page

## UX refinement pass (latest work)

- [x] Escape closes the topmost layer: workspace panels, modals, auth prompt,
      keyboard help, context menu, widget picker, search results
- [x] `role="dialog"`/`aria-modal`/`aria-label` on all App overlays; workspace
      -tool panels now close on backdrop click too
- [x] GlobalSearch: Escape-to-close + blur, combobox/listbox ARIA semantics,
      "no saved sites match" empty state (`.search-no-results`)
- [x] Fixed double-`https://` bug: saved URLs now carry a scheme, so new
      `ensureHttpUrl()` normalizes on open (site cards, context menu, search)
- [x] Collection pagination clamps when collections are deleted; active tab
      exposes `aria-pressed` + name tooltip
- [x] Widget controls labeled (remove/lock/resize); toast warnings for empty
      collection names and invalid site URLs instead of silent no-ops
- [x] Tombstoned collections/bookmarks/memberships excluded from App live
      queries (deleted items no longer reappear)

## Global context menus + settings nav (latest work)

- [x] `AppContextMenu` rewritten as a global provider: `ContextMenuProvider`
      wraps the app shell; one document-level `contextmenu` listener resolves
      the menu from `data-context-menu` markers with DOM fallbacks (editable
      fields, links, images, buttons, dialogs, workspace default). Menus clamp
      to the viewport; Escape/outside-pointer closes; arrow keys navigate;
      z-index 50 sits above panels
- [x] Element menus: site cards (open/edit/copy/move-to-collection/remove),
      collection tabs (open/rename/settings/copy/delete), dashboard widgets
      (lock/bring-to-front/reset/remove), topbar home/add-collection/sync
      badge, add-site card; search results reuse the site menu
- [x] Fallback menus: text fields (cut/copy/paste/select-all plus
      select/date/checkbox/color variants), links, images, buttons
      (activate/copy label), dialogs (close/copy text), workspace (add
      widget/collection, settings, shortcuts, sign-in)
- [x] Workspace-tool panel menus via `contextMenu.open`: CheckpointsPanel
      (restore/copy timestamp/copy version), SyncDiagnostics device rows
      (copy ID/last seen/revoke, danger + disabled when revoked), ThemesPanel
      (apply/copy/export/delete), ListsPanel (list + item actions),
      ActivityPanel (copy summary/timestamp)
- [x] `SettingsPanel` Data section is now a collapsible submenu — sync,
      checkpoints, transfer and activity tools only render after expanding
      Data, with a back button returning to the Data overview
- [x] Site-card drag reorder persists: `reorderCollectionBookmarks` writes
      membership `sortOrder` locally + sync queue; drop on another collection
      grid or tab moves the site; drag preview wired via `onDragStart`
- [x] Collection-tab drag order persists via `reorderCollections` (full-payload
      mutations — server upsert overwrites all columns); collections and
      memberships now sort by `sortOrder`/`createdAt` in live queries
- [x] `addToCollection` appends new memberships at the end instead of
      defaulting to position 0, and sends the stored `is_pinned`/`sort_order`
      in the mutation (fixes local/server divergence on re-add)
- [x] Settings panels (themes/lists/sync/checkpoints/transfer/activity) now
      render inside SettingsPanel's section nav — removed App's unreachable
      `panel` overlay state and its duplicate panel imports
- [x] `useFocusTrap` hook (`shared/hooks`): focus moves into dialogs on open,
      Tab/Shift+Tab cycles inside, focus restores on close, respects existing
      autofocus targets. Applied to App modals + auth modal, OnboardingModal,
      KeyboardHelp (also gained `role="dialog"`/`aria-modal`), ConfirmDialog
- [x] Collection strip is now truly paginated: each page renders only its own
      ≤7 tabs in a `repeat(7, minmax(0,1fr))` grid inside `.collection-box`, so
      margins are symmetric at any viewport width (no pixel measuring). The
      strip+arrows are absolutely centered in the topbar. "New collection" is
      a single tab appended after the last collection, so it only appears on
      the final non-full page. Dragging a tab shows a DragOverlay ghost that
      is a pixel-identical clone (same classes, CSS vars, measured w/h, selected
      state) since the source tab is clipped by the box's overflow:hidden.
      Page arrows are dnd-kit drop targets AND hover-flip zones: hovering an
      arrow during a drag flips pages immediately and keeps advancing every
      500 ms while held; releasing on an arrow moves the tab one page over
      from its own position (first slot forward, last slot back) and the view
      follows. Arrows stay droppable at edges so a drop still lands after the
      hover-flip disables the button. Same-page drag reorder unchanged

## Import/export fixes (latest work)

- [x] TransferPanel export picker: replaced `fixed inset-0` backdrop (trapped
      inside `.panel`'s backdrop-filter containing block, so outside clicks
      never dismissed it and it could cover the Export button) with a
      document-level pointerdown/Escape dismiss; Escape now only closes the
      picker, not the whole settings dialog
- [x] Workspace export now includes `settings` (import already consumed it);
      collection exports exclude tombstoned bookmarks
- [x] Import skips tombstoned (`deletedAt`) rows in every entity loop;
      restores membership `isPinned`; imports `widget_data` with widget-id
      remapping; validates list-item `bookmarkId` refs; `selectManifestCollections`
      keeps bookmarks referenced by `list_items`; Netscape parser accepts
      single-quoted attrs and `&nbsp;`; HTML import enforces the 25 MB cap
- [x] Verified end-to-end via Playwright: picker lists/selects collections,
      outside-click + Escape dismiss, export downloads a valid manifest,
      manifest import dedupes and remaps ids correctly

## Known gaps / next priorities

1. Live auth/sync smoke test against the linked Supabase project (schema is
   pushed; end-to-end verification remains).
2. E2E/integration tests for sync, conflicts, merge, and restore paths.
3. Entitlement-gated asset upload UI polish.
4. Analytics aggregation scheduling + admin surface for flags/entitlements/
   analytics (site-config admin dashboard done — see Phase 6).
5. Accessibility/responsive audit (Escape/ARIA/focus-trap pass done;
   screen-reader sweep and responsive breakpoint review remain).
6. V1→V2 migration tooling when spec §26 is activated.
7. ~~Site-card drag-to-reorder~~ — done (see Global context menus section).
