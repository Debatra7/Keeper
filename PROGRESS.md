# Keeper V2 — Progress Tracker

Spec: `Keeper_V2_Final_Specification.md` · Stages: §27 · Acceptance: §28

Status legend: `[x]` done · `[~]` partial/scaffolded · `[ ]` not started

> **Verification:** `npm run ci` is green — prettier, oxlint, tsc, 200/200
> Vitest tests, vite build all pass. Dev server smoke-tested (serves +
> transforms OK).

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
- [x] Merge prompt gated by `anonymousWorkspace` marker + `workspaceOwnerId`:
      hydrated/signed-out account cache no longer triggers a merge on every
      sign-in; anonymous writes mark the workspace for merge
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

- [x] `src/infrastructure/sync-engine/engine.ts` — mutation queue with stable
      IDs + monotonic `seq` ordering, per-user cursor, pull/push, conflict
      detection, idempotent retries, auto/manual/off modes
- [x] Sync hardening: 500-mutation server-sized batches drain the whole queue
      in order; payloads are sanitized before send (image refs, hex colors,
      enums, widget geometry, null-vs-empty strings); pull cursor resumes at the
      last applied change when a 5,000-row batch is truncated; hydration
      reconciles the server snapshot without overwriting pending mutations or
      leaking a previous account's local rows; cascade deletes enqueue child
      tombstones (collection→memberships, list→items, widget→widget_data,
      bookmark→list items)
- [x] Server-side serialized cursor + atomic mutation application (RPC)
- [x] Device registration/revocation
- [x] Sync diagnostics UI (status, backlog, errors, retry, device info) now
      shows the last per-mutation server errors plus queued mutations with
      attempts/`lastError` details
- [x] Server-side safety net: `20261129000000_keeper_user_settings_sanitize.sql`
      trigger coerces invalid `background_image`/`accent_color`/`background_mode`/
      `ui_size` values to null so old queued mutations can't poison-check fail
- [x] Hydration from server on login; pending-queue preserved across sign-out
- [ ] E2E verification against the live Supabase project (schema pushed;
      auth/sync testing remains)

## Phase 5 — Assets, import/export, recovery, lifecycle

- [x] `keeper_assets` registry + storage policies (migration)
- [x] Assets service (URL/upload reference model `{type:"url"|"upload"}`)
- [x] Import/export: Netscape bookmark parser, collection/workspace/theme
      port formats, manifest-based import, TransferPanel UI
- [x] Checkpoints: manual create, retention, restore with recovery point,
      CheckpointsPanel UI; per-checkpoint delete (RPC + RLS fallback), a hard
      10-checkpoint retention cap (`20261129010000_keeper_checkpoint_limit_delete.sql`),
      and scheduled automatic checkpoints (daily / weekly / custom interval,
      stored in kv, run on app start + 60s interval while signed in)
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
- [x] Daily aggregation + retention: `keeper_analytics_event_types`
      taxonomy table (add events without migrations), `keeper_analytics_actor_days`
      (per-actor/day rollup → DAU/WAU/MAU/retention), `keeper_analytics_identity_links`
      (anonymous→registered conversion), `keeper_ops_events` + `keeper_submit_telemetry`
      (separate ops telemetry per §14.2), expanded `keeper_rollup_analytics`
      (activity windows, per-event/feature/platform/version dims, entity + storage
      totals, ops health) and `keeper_purge_analytics` (events 90d / ops 30d /
      actor-days 400d). Migration `20261202000000` applied; `20261202010000`
      schedules pg_cron daily rollup+purge and weekly backfill (no-ops without
      pg_cron — `admin-analytics` `run-rollup` action is the fallback)
- [x] Admin analytics v2: `admin-analytics` edge function redeployed — reads
      `keeper_analytics_daily` rollups (DAU/WAU/MAU activity card), retention
      cohorts (D1/D7/D30 by first-activity week) from actor-days, anonymous→account
      conversion from identity links, and ops-health table (count/errors/avg/p95
      duration) from `keeper_ops_events`; raw-event scan retained for drill-downs
- [x] Client instrumentation: `AnalyticsEvent` union extended (12 new product
      events), `trackTelemetry` batches ops events to `keeper_submit_telemetry`;
      wired onboarding_completed, login_prompt_dismissed, bookmark/collection/
      widget_created, theme_applied, settings_changed, asset_uploaded(+failed),
      sync_completed, sync_push/pull/apply_failed telemetry in the sync engine,
      deletion_requested/cancelled in SettingsPanel
- [~] Admin surface for feature flags/entitlements/analytics — analytics
  dashboard done via `admin-analytics` edge function (see latest work);
  flags/entitlements writes still need a privileged edge function
  (spec §21.22)
- [x] Admin analytics: "Users online" presence card (distinct
      `keeper_devices.user_id` with `last_seen_at` in the last 10 min — clients
      re-register their device on every ~60s sync) and daily/weekly/monthly
      traffic rollups (unique actors, registered actors, events per 24h/7d/30d
      window) in the in-app tab; Vercel tab gained matching traffic windows via
      `visits/count` for 1d/7d/30d. Requires redeploying `admin-analytics` and
      `admin-vercel-analytics` edge functions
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
      Settings subsections (Appearance → themes, Collections → lists,
      Data → tools)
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
- [x] Native browser dialogs fully removed: `ConfirmDialog` gained an
      `alert()` variant (`useAlert`, single OK button, info/warning/danger
      tones) alongside `confirm()`; the last two `window.confirm` calls in
      SettingsPanel (account deletion, factory reset) now use the styled
      dialog — deletion RPC errors surface as error toasts. Providers now
      also wrap the admin page so toasts/confirms are available site-wide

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
- [x] Export collection picker now renders in-flow (was `absolute`, clipped by
      the fixed-height settings modal) so the panel grows and scrolls instead
      of overflowing
- [x] Data → Account "Delete data" dropdown (styled like the export picker,
      in-flow so the settings modal isn't clipped) with three scopes —
      local-only (wipes IndexedDB + web storage, signs out), cloud-only
      (tombstones the synced workspace + deletes checkpoints and
      `keeper-assets` bucket files; pending mutations are dropped so deleted
      rows can't resurrect), and both (full factory reset). Options carry
      icons; "local + cloud" is red-flagged. Deletion requires sliding a
      drag-to-confirm control (`SlideToConfirm`, new shared component,
      `slideToConfirm` option on `useConfirm`) past 75% — preceded by a
      "This cannot be undone" alert listing exactly what is removed.
      Account login, profile, and settings are always preserved; cloud
      scopes abort if the server can't confirm the deletes

## Checkpoint preview (latest work)

- [x] `fetchCheckpointSnapshot` service helper (shared by preview + restore)
- [x] CheckpointsPanel: per-checkpoint **Preview** button + "Preview contents"
      context-menu item opens a modal summarizing the snapshot — per-entity
      counts with up to 8 named rows each (collections, bookmarks, widgets,
      lists, themes) plus membership/list-item totals

## Auth UI rebuild (latest work)

- [x] AuthScreen rewritten on the ported V1 auth design system
      (`.auth-screen`/`.auth-card`/`.auth-mark`/`.field`/`.auth-field-toggle`/
      `.auth-submit`/`.auth-switch`/`.auth-hint`): lock-keyhole mark, eyebrow,
      per-mode titles, show/hide password toggle, forgot-password link,
      reset "check your inbox" state
- [x] OAuth buttons (Google/GitHub) removed from the UI — email/password only
      for now; `signInOAuth` remains in AuthProvider for future use

## Auth fixes (latest work)

- [x] Topbar anonymous sign-in button was unclickable: `.topbar-sync-action`
      sets `pointer-events: none` and only `.sync-badge-container` re-enables
      it — wrapped the lock button in that container (verified via Playwright:
      modal opens, sign-in/sign-up/reset submits reach Supabase and surface
      real errors)
- [x] Auth modal now auto-closes when `mode` becomes `authenticated`
- [x] Settings → Profile "Sign in / Sign up" button was dead: it dispatched a
      `keeper:signin` window event with no listener — replaced with an
      `onSignIn` prop wired to `setAuthModalOpen(true)` in App
- [x] Escape order fixed: auth dialog now closes before the settings modal
      (it renders on top)

## Auth — password reset (latest work)

- [x] `AuthScreen` now has three modes — Sign in / Create account / Reset
      password — with a "Forgot password?" link on the sign-in form
- [x] `requestPasswordReset` uses `supabase.auth.resetPasswordForEmail` with
      `redirectTo=/?view=reset-password`; `updatePassword` wraps
      `supabase.auth.updateUser`
- [x] `ResetPasswordScreen` handles the recovery landing (new-password form,
      confirm match, invalid/expired-link state); wired into `AppRoot` via
      `?view=reset-password` or `#type=recovery` detection

## Settings font picker

- [x] Appearance → Font & size uses the shared `FontSelector` dropdown instead
      of a native `<select>`: it spans the full width of the settings content
      column with the UI-size select moved below it; the trigger shows the
      selected font name + live
      preview, the popover lists fonts in a two-column grid with the name above
      a rendered "The quick brown fox" preview, and a "Default" option clears
      `fontFamily`. List closes on select, outside pointer-down, or Escape;
      admin-managed `allowedFonts` (with `FONT_FAMILIES` fallback) drive the
      options and a currently-saved font missing from the list is kept visible

## Collection styling subsection

- [x] Settings → Collections → Styling (`CollectionStylePanel`): per-collection
      accent color, wallpaper (HTTPS URL, preview, clear), tab/card fonts
      (`FontSelector`), and tab-title/card-text sizes; explicit Save writes via
      `saveCollection` and live-updates tabs/cards through Dexie
- [x] `saveCollection` now treats explicit `null` as "clear field" (was:
      `??` kept the old value) so styles can reset to app defaults
- [x] Collection wallpaper (`collections.background` ImageRef url) renders as a
      dimmed cover layer behind the collection site grid in `App.tsx`

## Hide-email privacy toggle

- [x] Settings → Profile "Hide my email address" is now a `switch-toggle`
      (shared `toggle-row` utility, renamed from `sync-backup-toggle-row`) with
      live preview: the account header masks the address as `••••@••••` the
      moment the switch flips, and Save/Cancel keep or discard like other
      settings fields
- [x] `useDisplayEmail` hook (`features/auth/hooks`) returns the persisted
      `profile.hideEmail`-aware email; MergeDialog and any future surface mask
      identically. The flag already synced via the `profile` mutation

## Factory-reset cloud-delete fix (latest work)

- [x] Root cause of "Could not delete N cloud item(s)": `user_data` tombstones
      sent the text `data_key` as `entity_id`, but `keeper_apply_mutations`
      casts `entity_id` to `uuid` (and `keeper_change_log.entity_id` is
      `uuid not null`) → every `user_data` delete failed server-side. Fixed in
      `features/settings/services/reset.ts`: deterministic uuid derived from
      `data_key` (`uuidFromKey`, server ignores `entity_id` for `user_data` and
      deletes by `data.data_key`), plus `repairQueuedUserDataMutations()` which
      rewrites already-queued `user_data` tombstones before flushing
- [x] Factory reset now clears appearance settings (font size, accent,
      background): `settings` isn't a tombstoned entity, so `wipeCloudWorkspace`
      queues an empty `settings` upsert — the server nulls all fields and the
      change-log entry resets other devices on next pull. Cloud-only scope also
      drops the local `db.settings` row so this device mirrors the reset

## Checkpoint schedule UI

- [x] CheckpointsPanel automatic-checkpoint control rebuilt as a
      `toggle-row`/`switch-toggle` master switch (icon chip + On/Off pill +
      next-run preview). Toggling persists immediately via
      `saveCheckpointSchedule` (disabling clears `nextRunAt`, so
      `runDueCheckpoint` no-ops); frequency/time-or-interval, next-run text,
      Save schedule, and the retention note only render while enabled

## Sync toggle UI + correctness pass

- [x] SyncStatusBadge popover controls redesigned: icon chips (Cloud /
      RefreshCw), On/Off/Manual/Locked state pills, dynamic descriptions,
      and an amber "N changes queued — will upload when backup resumes"
      notice when cloud backup is off with a non-empty outbox
- [x] SyncDiagnostics toggles rebuilt as the same `toggle-row`/`switch-toggle`
      pattern (were plain checkboxes) and now read the kv flags via
      `useLiveQuery`, so badge + diagnostics can never disagree
- [x] `setSyncEnabled(false)` now sets engine status `disabled` immediately
      (previously stayed `idle` until the next sync attempt); verified the
      gating chain — `syncNow`, the 60s interval, the `online` listener, and
      `queueMutation` all require `autoSyncAllowed()` = backup AND automated
- [x] `toggle-row` utility renamed from `sync-backup-toggle-row` (shared
      between the badge popover and diagnostics panel)

## Settings sync constraint fix + migration push (latest work)

- [x] Root cause of `keeper_user_settings_background_image_check` violation:
      `saveSettings` sends `"background_image": null` when no wallpaper is set;
      `mdata->'background_image'` yields jsonb `'null'` (not SQL NULL) whose
      `jsonb_typeof` is `'null'`, failing the object-only check. Fixed in
      `sync-engine/engine.ts` — null `background_image` is now omitted from the
      payload (server treats missing key as SQL NULL = cleared). Pushed pending
      migrations `20261129000000` (settings sanitize trigger), `20261129010000`
      (checkpoint limit delete), `20261129020000` (region columns) to production

## Region settings (locale / timezone / formats)

- [x] Settings → Profile → Region rebuilt: Language `Select` (system default +
      common locales, saved value kept visible), Time zone input with a
      datalist of all `Intl.supportedValuesOf('timeZone')` zones (placeholder =
      detected system zone), Time format (system / 12h / 24h) and Date format
      (system / short / medium / long / full) selects
- [x] New `time_format` + `date_style` columns
      (`20261129020000_keeper_settings_region.sql` — **needs `supabase db push`**),
      plumbed through `UserSettings`, `saveSettings`, sync-engine sanitize +
      pull/hydrate mappings, zod schema, theme snapshots, and manifest import
- [x] `shared/utilities/region.ts`: module-level region-prefs store
      (`useSyncExternalStore`, publishes `<html lang>`) + `useFormatters()` —
      `date`/`time`/`dateTime`/`format`/`zonedParts` honoring prefs; published
      by WorkspaceProvider from persisted settings and live-previewed by
      SettingsPanel (restored on discard like other fields)
- [x] All date/time rendering now uses the prefs: dashboard + board clock &
      calendar widgets (calendar math runs in the configured timezone via
      `zonedParts`), countdown widget, checkpoints panel, themes panel, sync
      badge last-sync time, settings deletion date. `timeAgo` stays relative

## Shared UI standardization + smooth scrolling

- [x] `shared/components/ToggleRow.tsx` — shared switch-toggle row (icon chip,
      title, description, optional state pill) now used by `SyncStatusBadge`
      popover, `SyncDiagnostics`, `CheckpointsPanel` (master automatic-checkpoint
      switch), and SettingsPanel hide-email toggle
- [x] `toggle-row` CSS utility renamed from `sync-backup-toggle-row` so the
      switch-row pattern is reusable everywhere
- [x] Checkpoint schedule fields standardized to the settings convention:
      `collection-setting-label` + shared `Select` + `field settings-input`
      (was ad-hoc `input-field`/`text-[11px]` labels), same 2-col grid rhythm
- [x] Smooth scrolling: `scroll-behavior: smooth` on `html` + all app scroll
      containers (`sites-grid`, `home`, `settings-content`, `modal`,
      `font-selector`, checkpoint-preview list)

## Keyboard shortcuts verification + hardening

- [x] Verified all defaults end-to-end in a real browser: Ctrl+K search focus,
      Ctrl+Shift+H dashboard, Ctrl+Shift+A add-site (active collection),
      Ctrl+, settings, Ctrl+/ help, Esc dismiss
- [x] Verified custom rebinding via KeyboardHelp: records combo, persists to
      `localStorage` (`keeper-shortcuts`), survives reload, old binding stops
      firing, conflict detection rejects duplicates
- [x] `useKeyboardShortcuts`: extracted pure `findShortcutAction()` matcher;
      stored binding keys normalized to lowercase on read; `window` guard for
      non-DOM envs
- [x] `core.test.ts`: shortcut matching + persistence/corrupt-storage tests
- [x] Shortcuts toggle their surfaces: re-pressing add-site/settings/help
      shortcuts closes the modal/help they opened (verified in browser)
- [x] `useKeyboardShortcuts` gained `allowWhileTyping` so the shortcut owning
      the open dialog still fires while a field inside it is focused
      (add-site inside site modal, settings inside settings modal); all other
      shortcuts remain suppressed while typing. Removed the hook's redundant
      `hasActiveCollection` gate — App owns open-vs-close logic
- [x] Fixed modal autofocus: `useGsapOverlay` now animates `opacity` instead of
      `autoAlpha` (which set `visibility:hidden` mid-fade and silently dropped
      `focus()` — SiteModal's name field now receives focus on open; also fixes
      collection/auth/confirm/help/onboarding overlays)

## Dashboard widget polish (latest work)

- [x] Hover-reveal widget controls: lock button top-left, delete top-right,
      resize handle bottom-right — all opacity-0 until `.dashboard-widget`
      hover (locked widgets keep the lock button visible); drag-handle grip
      removed, whole widget body still drags; `is-dragging` class now applied
      during drag for the lift/z-index treatment
- [x] Inner content scales with widget size: `.dashboard-widget` is now a
      `container-type: size` query container and clock/calendar internals use
      `cqw` units (clock time, date, icon, calendar header, weekday/day cells,
      paddings/gaps) instead of viewport `vw`/fixed px — resizing grows the
      content, not just the box; per-type minimum sizes (calendar 200×210,
      others 150×90)
- [x] Calendar double-title fix: removed the duplicated nested
      `.widget-content > header` (title rendered twice); calendar is now a
      single header + fluid grid that fills the widget height
- [x] `.widget-body` content wrapper replaces `.widget-content`; top padding
      reserves space for the hover lock button
- [x] Fixed widgets vanishing after render: `useGsapEnter`/`useGsapOverlay`/
      Toast tweens used `clearProps: 'all'`, which wiped every inline style —
      including `.dashboard-widget`'s left/top/width/height — collapsing the
      box on animation end. Scoped to `opacity,visibility,transform` so only
      animated props are cleared (verified in browser: widget keeps geometry
      through mount + click)
- [x] Widget bounds clamping: drag and resize are clamped to the
      `.dashboard-widgets` container on move, release, and mount (pulls
      already-off-screen widgets back into view)
- [x] Resize-handle hit-testing fix: `.widget-resize-handle` gets `z-index: 2`
      (`.widget-body` painted over it); pointer capture moved to the handle
      element itself. The grip icon was removed — the handle is now an
      invisible 28px bottom-right zone with only the `nwse-resize` cursor;
      resize functionality unchanged
- [x] Clock/calendar polish: lucide icons removed, clock content centered
      (`align-items`/`text-align`), calendar header title centered
- [x] Smart alignment guides while dragging widgets: edges and center snap
      (6px threshold) to container edges/center and sibling widgets'
      edges/centers; accent `.alignment-guide-x`/`-y` lines render during
      drag and clear on release; snapped position is what gets persisted.
      Screen-center guides render red (`.alignment-guide-center`), all other
      suggestions use the accent color; coincident guides dedupe preferring
      the center flag
- [x] Search bar is now a permanent dashboard widget: rendered inside
      `.dashboard-widgets` as a `'search'`-type `DashboardWidget` — same
      drag/snap/clamp/guide machinery, no chrome (lock/remove/resize hidden,
      `.is-search` variant strips panel styling, shrink-wraps to the search
      box, `overflow: visible` so the results dropdown isn't clipped).
      Position persists in the local `kv` store (`searchWidgetRect`) — not a
      synced widget row, so it doesn't hit the server `widget_type` CHECK or
      widget-count limits. Sibling guide boxes are now measured from the DOM
      so the fluid-width search box reports its real size. All search
      functionality (input, suggestions, Enter/Escape, context menu, ⌘K
      focus) unchanged; the old translate-based drag was removed
- [x] Add-widget picker now dismisses on outside pointer-down (capture-phase
      listener scoped to `.dashboard-add-controls`, same pattern as
      Select/FontSelector); Escape already handled by the layer stack
- [x] New "List" dashboard widget (`widget_type 'list'`, allowed by the
      server CHECK): self-contained compact sites list — name+URL add form,
      name-only rows (no favicon), click opens site, hover-reveal remove;
      items persist in `widget_data` (`<widgetId>:sites`, syncs for authed
      users). Picker dedupes it like clock/calendar; min size 170×130;
      context-menu reset uses shared `defaultWidgetSize()`
- [x] List widget UX rework: items stack top→bottom with an entrance
      animation; empty state is a single dashed "+" button; adding opens a
      small in-widget pop-up (name + URL, Enter/Escape, backdrop/Cancel
      close) instead of an inline form; footer "+ Add site" appears once
      items exist; capped at 10 items (`MAX_LIST_ITEMS`) — both add buttons
      hide at the cap
- [x] List widget add flow now reuses the shared `SiteModal` (same pop-up as
      collection "Add website", eyebrow "ADD TO LIST"): `onAddListSite`
      prop chain App→DashboardWidgets→widget opens it with
      `siteModalWidgetId` set; `saveSite` branches to
      `appendWidgetListItem` (writes.ts, enforces
      `WIDGET_LIST_ITEM_LIMIT`) instead of creating a bookmark; target
      clears whenever the modal closes
- [x] List rows size dynamically: `.widget-list-row` is `flex: 1 0 auto` so
      items share the container height equally and fill available space;
      they never shrink below content height, so overflow scrolls. Item
      text vertically centers via flex, and font size is computed from the
      real per-row height (`--list-fs`, ResizeObserver on the list, ~38% of
      row height clamped 10–30px) so a short list's text fills its rows
      instead of leaving a huge row of tiny text; remove button/icon scale
      with it. Rows are now distinct glass cards (hover accent border +
      slide, hover-reveal external-link icon, always-subtle ×) at a fixed
      "long rectangle" height (`--list-fs` responsive clamp drives font,
      row height, and icon sizes) with matching dashed-card add buttons;
      "+ Add site" is the last row inside the scrollable list and index
      badges were removed
- [x] Fixed widget clicks being swallowed: pointer capture now engages only
      after a 4px drag threshold, so clicks reach interactive children
      (list inputs/buttons/links, search input); pending presses clear on
      pointer-leave; `is-dragging` only applies once moved. Also fixed the
      list add-button sitting under the resize handle (row layout + z-index)
- [x] Settings → Widgets: new main section with Clock, Calendar, and List
      subsections. Per-widget `config` now supports clock time format/seconds/
      date, calendar week start/title/weekday labels/today highlight, list
      visible-item cap/order/add-remove-link controls, plus shared accent and
      text-size overrides. Config is defensively normalized, compacted before
      sync, preserved through widget import/export, and covered by unit tests

## Admin dashboard — tabs, scroll, analytics (latest work)

- [x] Admin dashboard split into two tabs: **Website settings** (existing
      branding/palette/fonts panels) and **Analytics**
      (`AdminAnalyticsPanel`): stat cards (events, unique actors, registered
      users, 30d signups, last event), daily-active-actors bar chart,
      events-by-name/platform/app-version breakdowns, refresh button
- [x] New `admin-analytics` edge function: verifies the same HMAC admin token
      as `admin-site-config`, aggregates `keeper_analytics_events` (90-day
      window, 50k row cap) via service role and lists auth users for signup
      counts — analytics tables have no cross-user client access
- [x] Dashboard layout is now `h-screen` flex with a sticky header + tab bar
      and a `flex-1 overflow-y-auto` main region (previously relied on body
      scroll); "Save changes" only shows on the settings tab with pending edits
- [x] Admin edge-function auth fixes: `admin-auth` CORS now allows the `apikey`
      header the client always sends (browser preflight was blocking every
      login — "Could not reach authentication service"); `ADMIN_KEY` secret
      reset and all functions redeployed. NOTE: `supabase functions deploy`
      wiped custom secrets once — re-check `supabase secrets list` after deploys
- [x] Admin analytics split into In-app / Vercel sub-tabs; new
      `admin-vercel-analytics` edge function proxies the Vercel Web Analytics
      REST API (`visits/aggregate` + `events/aggregate`, 30-day window) using
      `VERCEL_TOKEN`/`VERCEL_PROJECT_ID`/`VERCEL_TEAM_ID` secrets — shows
      pageviews, visitors, daily chart, top pages, countries, devices, custom
      events; graceful "Not configured" state until the token is set
- [x] shadcn-style UI kit added under `src/shared/components/ui/` (Button cva,
      Card, Badge, Table, Tabs on @radix-ui/react-tabs, Progress on
      @radix-ui/react-progress, `cn()` util) themed to existing CSS vars;
      admin dashboard tabs, ADMIN badge, and analytics tables/charts use them

## Admin analytics expansion + chart kit (latest work)

- [x] Dependency-free shadcn-style chart kit in
      `features/admin/components/admin-analytics/charts.tsx` (line/area with
      gradients + hover crosshair tooltip, horizontal bar list, donut with
      legend, sparkline, hourly profile, segmented control) plus shared
      `StatCard`/`ChartCard`/`RankBars`/`MetricTable` in `shared.tsx`; admin
      panel split into `InAppAnalytics.tsx` / `VercelAnalyticsView.tsx`
- [x] `admin-analytics` edge function now returns per-day active actors,
      events, new actors, per-event and per-feature counts, daily auth
      signups, platform/app-version tables (users, returning share, last
      seen) and signup-provider breakdown
- [x] `admin-vercel-analytics` edge function adds hourly pageview/visitor
      profile, browsers, OS, referrers and `eventData/feature` usage; failed
      optional queries degrade to empty sections instead of erroring
- [x] Client analytics `track()` now mirrors every allowlisted event to
      Vercel Web Analytics (`@vercel/analytics` `track`, flattened primitive
      properties); instrumented `app_open` (once per tab session),
      `login_completed`, `widget_<type>` feature use and throttled
      `sync_error`
- [x] Verified: `deno check` on both edge functions, `tsc`, oxlint, prettier,
      vitest (201 tests) and `vite build`; both functions deployed to the
      linked Keeper project
- [x] Analytics range selector: `AdminAnalyticsPanel` header has a range
      dropdown (24h / 7d / 30d / 90d / lifetime, default 30d) passed as
      `{ days }` to both edge functions — all event aggregates, signups and
      charts filter to the range while `registeredUsers` stays lifetime and
      the Traffic card keeps fixed 24h/7d/30d windows (fetch window widened
      to ≥30d so they stay accurate); Vercel `since` follows the range
      (lifetime = all time). "Total users" card hint shows active users +
      signups in range. Fixed `TabsList` double border in `ui/tabs.tsx`
      (removed list `border-b` that sat under the trigger underline)

## Repo hygiene & architecture audit (latest work)

- [x] Moved UI view-model types out of `shared/components/types.ts` →
      `shared/types/ui.ts` (they shadowed the canonical domain `Collection`
      type); updated all importers + clarifying comment
- [x] Added `ErrorBoundary` (`shared/components/`) wrapping the app in
      `main.tsx` — render crashes now show a styled fallback instead of a
      blank page
- [x] Lazy-loaded `AdminPage` via `React.lazy` + `Suspense` — admin bundle
      split into its own chunk (main bundle ~1015→928 kB gzip ~302→278 kB)
- [x] Removed unused eslint toolchain devDeps (eslint, @eslint/js,
      eslint-plugin-react-hooks, typescript-eslint — repo lints with oxlint);
      120 packages dropped, `npm audit` clean
- [x] Relocated stray `dummy-import.json` fixture → `src/tests/fixtures/`;
      deleted accidental `nul` file; cleaned `.prettierignore` (`settings.png`
      entry) and documented `VITE_SUPABASE_ANON_KEY` fallback in
      `.env.example`
- [x] Verified: prettier, oxlint, tsc, 201 vitest tests, vite build all pass
- [ ] Noted, not changed: `index.html` eagerly loads 15 Google Fonts
      (render-blocking; admin font sync already handles fonts dynamically);
      `App.tsx` is ~1.9k lines (candidate for future decomposition);
      `supabase/config.jsonc` is nonstandard (CLI expects `config.toml`);
      `scripts/` is empty

## Settings user manual (latest work)

- [x] New `ManualPanel` (`features/settings/components/`) rendered as a
      "Guide" section in SettingsPanel nav — plain-language manual covering
      getting started, collections/sites, search, widgets, appearance/themes,
      lists, sync/checkpoints, import/export, activity, account safety, and
      keyboard shortcuts

## Settings UX + correctness pass (latest work)

- [x] Settings → Collections gained a **Lists** subsection rendering the
      previously orphaned `ListsPanel` (lists were unreachable anywhere in the
      UI); Collections → Styling unchanged
- [x] Settings → Data now lands on a tool-overview grid (sync, checkpoints,
      transfer, activity, account) instead of silently defaulting to Sync
      diagnostics — panel "back" actions return to the overview
- [x] Language select blank-option fix: `ja-JP`/`zh-CN` had empty labels
      (日本語 / 中文（简体） restored)
- [x] Background mode `upload` (valid synced value) now displays as the Image
      option with the picker reachable, instead of showing no selection and
      hiding the picker; mode buttons expose `aria-pressed`
- [x] Unsaved-changes guard: SettingsPanel reports dirty state via
      `onDirtyChange`; an "Unsaved changes" pill shows in the page header;
      backdrop/X/Escape/Ctrl+, closes now confirm "Discard unsaved changes?"
      instead of silently dropping edits (panel Cancel still discards
      explicitly); Save button shows a busy state while persisting
- [x] Verified in browser: Data overview + tool navigation, Lists panel,
      region selects, dirty badge, discard confirm, and save persistence
      (anonymous local-first; settings mutations queue for sync on sign-in)
- [x] Hidden developer shortcut Ctrl/⌘+Shift+Alt+A opens the admin login
      without exposing it in the user-facing shortcut settings or help

## Admin dashboard session controls (latest work)

- [x] Admin navbar is now a compact control row — Back to app, the
      Website settings/Analytics switcher, Save changes, and End admin
      session; the “Developer Dashboard Admin” title button and ADMIN badge
      were removed
- [x] Added “End admin session” to the admin navbar's right-side controls —
      it clears the stored admin token/session expiry and returns to the admin
      key prompt for re-login; unsaved dashboard edits require confirmation
      before the session ends
- [x] Accent palette and font option remove buttons now use a transparent
      `admin-remove-button` style with no native button chrome, keeping
      muted-to-danger hover feedback
- [x] Website settings and Analytics navigation moved into the main admin
      navbar as a compact segmented control (icon-only below `lg`, labeled on
      larger screens), absolutely centered so the appearing Save changes
      button cannot shift it; the separate tab strip was removed
- [x] Branding & meta and Default app looks are now full-width admin sections
      stacked like Accent palette and Font options; branding fields use a
      responsive two-column layout inside the wider panel
- [x] Website settings sections now share consistent headers, padding, and
      responsive field/action rows; Default app looks is grouped into Color &
      background and Typography sub-panels so controls do not collide on
      smaller screens
- [x] Admin site defaults are now a live fallback layer for user appearance
      settings: `userSettingsWithSiteDefaults` merges persisted user settings
      over `keeper_site_config`, and WorkspaceProvider applies the effective
      theme to the DOM. Appearance fields follow a tri-state override model —
      persisted `null`/'' means "follow the admin default" (accent Default
      swatch, background Default mode + per-color resets, font Default option,
      font-size Default option), while any explicit pick is pinned and survives
      later admin changes. SettingsPanel hydrates/dirty-checks from the raw
      persisted overrides and previews the merged result, so untouched fields
      are never frozen into the user row on save
- [x] Font size selection now scales the entire UI: every font-size in
      `tailwind.css` and every `text-[Npx]` arbitrary class is multiplied by
      `var(--font-scale)` (set by `applyUserSettingsToDom` from `uiSize`), so
      Small/Medium/Large/Extra large — including the admin-default "Default"
      option — visibly resizes all text. Widget-internal sizes keep their own
      `--widget-font-scale`/`cq*` system
- [x] Added `20261129040000_keeper_user_settings_sanitize_xlarge.sql` so the
      settings sanitizer accepts `ui_size = 'xlarge'` like the table check and
      client sync path already do
- [x] Activity history (spec §15) is now actually populated: `queueMutation`
      emits local mutations through a new activity bus, `initActivityLogging`
      (started by WorkspaceProvider) maps collection/bookmark/widget/list/
      theme/settings/profile ops to user-facing summaries with entity names,
      skips noisy types (membership/widget_data/user_data/asset), and logs
      throttled sync failures from sync state. Bulk operations (manifest +
      browser-HTML import, checkpoint restore, cloud factory reset) are muted
      and log a single summary event; exports, manual checkpoints, restores,
      factory resets and sign-out log explicit events. Account deletion was
      already logged server-side by `keeper_request_deletion`
- [x] Verified with `npm run typecheck`, `npm run lint`, `npm test`, and
      `npm run build`

## Sync device/session controls (latest work)

- [x] Sync Diagnostics → Devices now identifies the current install, supports
      revoke/restore, "Revoke other devices", and Supabase
      `signOut({ scope: 'others' })` for ending other account sessions
- [x] Device registration now uses a stable client-generated install id sent
      as `p_device_id`, so each signed-in browser/profile gets its own
      `keeper_devices` row instead of collapsing by label+platform; revoked
      devices return `status: 'revoked'` and sync pauses until restored
- [x] `pushMutations`/`syncNow` refuse to send changes without an active device
      registration, closing the null-device bypass for queued mutations
- [x] Normal sign-out and local data reset now use `signOut({ scope: 'local' })`
      so ending this device's session no longer logs out every other device
- [x] Added `20261129050000_keeper_device_control.sql` — `keeper_register_device`
      accepts `p_device_id` (legacy label+platform fallback kept), new
      `keeper_restore_device` respects the active-device entitlement limit, and
      execute grants are limited to authenticated users
- [x] Verified with `npm run typecheck`, `npm run lint`, `npm test`, and
      `npm run build`; `20261129050000_keeper_device_control.sql` applied via
      `npx supabase db push`

## Real session revocation for devices (latest work)

- [x] Root cause: `keeper_devices` rows are device identities, not auth
      sessions — `keeper_revoke_device` only set `revoked_at`, so the target's
      Supabase Auth session (and its access token until JWT expiry) stayed
      alive, and the client ignored the RPC's boolean result so failures
      looked like silent no-ops
- [x] Added `20261130000000_device_session_revocation.sql` (applied to prod):
      `keeper_devices.session_id` records the caller's JWT `session_id` claim
      on every register/heartbeat; `keeper_revoke_device` now also deletes the
      matching `auth.sessions` row so the refresh token dies immediately; new
      `keeper_assert_session()` guard is invoked by `keeper_apply_mutations`,
      `keeper_pull_changes`, and `keeper_workspace_snapshot` so a revoked
      session's still-valid access token is rejected on the next privileged
      RPC instead of living out its JWT lifetime
- [x] Self-revoke now uses the "Sign out from this device?" confirmation,
      revokes the device, then runs `signOut({ scope: 'local' })` and returns
      the app to anonymous mode — no stale authenticated state remains
- [x] "Revoke other devices" reports partial failures instead of aborting on
      the first error; RPC boolean results are checked everywhere
- [x] `ensureDeviceRegistered` recovers from `device_id_conflict` (a different
      account previously signed in on the same browser) by re-keying the
      install id and retrying once
- [x] Verified: typecheck, lint, sync-engine tests (21/21); functions probed
      live — `keeper_assert_session`/`keeper_pull_changes` resolve and
      correctly deny anon callers (42501)

## Strict session enforcement on every request (latest work)

- [x] Added `20261130010000_strict_session_enforcement.sql` (applied to prod):
      `keeper_session_ok()` validates the JWT `session_id` against
      `auth.sessions` AND checks no `keeper_devices` row bound to that session
      is revoked, raising `session_revoked`/`device_revoked` loudly; a
      restrictive RLS policy `keeper_session_guard` was installed on every
      `public.keeper_*` table via `DO` block so direct PostgREST table
      reads/writes are checked on every call, not just RPCs;
      `keeper_assert_session()` now delegates to it and guards the remaining
      client RPCs (checkpoints, account deletion, entitlements, analytics)
- [x] `rpc()` in `client.ts` detects `session_revoked`/`device_revoked`
      errors and fires a one-shot local `signOut({ scope: 'local' })` —
      revoked sessions are forced back to anonymous mode automatically;
      `loadDevices` applies the same detection to `.from()` errors
- [x] JWT lifetime reduced 3600s → 900s via `config.jsonc` +
      `npx supabase config push` (verified: only `auth.jwt_expiry` changed)
- [x] Restored devices re-sync automatically: revoke deletes the auth session
      so refresh fails → auto sign-out; on next login `keeper_register_device`
      binds the new `session_id` and sync resumes
- [x] Verified: typecheck, lint, prettier, 84 feature/infra tests pass

## Session hardening + device UX (latest work)

- [x] Added `20261130020000_device_sessions_storage_guard.sql` (applied to
      prod): `keeper_sessions` table tracks every auth session (JWT
      session_id) per device with user-agent/IP metadata;
      `keeper_touch_session` upserts on each register heartbeat;
      `keeper_revoke_device` now kills ALL auth sessions ever bound to the
      device (not just the latest) and marks session rows revoked;
      `keeper_remove_device` hard-deletes revoked device records (session
      history kept via `on delete set null`); new-device sign-ins emit
      `keeper_notifications` ('security') + `keeper_activity_log` entries,
      as do revoke/restore/remove
- [x] Storage session guard: single restrictive policy
      `keeper_storage_session_guard` on `storage.objects` covers
      keeper-assets/profile-pictures/background-images (and future keeper
      buckets listed in the array) — revoked sessions can no longer
      upload/download assets
- [x] Device UX: labels are now friendly ("Chrome on Windows") via
      `describeDevice()`; device rows show an online dot (<2 min heartbeat),
      active session count, last IP (context menu "Copy IP address"), and a
      Remove action for revoked devices
- [x] Hygiene: `supabase/config.jsonc` converted to standard
      `supabase/config.toml` via `supabase config convert --to toml`
      (comments preserved, `config diff` clean); added
      `src/tests/infrastructure/supabase-client.test.ts` covering
      `isSessionRevokedError`
- [x] Verified: typecheck, lint, prettier, 205 tests pass; migration applied
      via `db push --remote`; `keeper_remove_device`/`keeper_sessions`
      probed live (42501 for anon = correct)
- [x] Fixed prod bug: `keeper_touch_updated_at` trigger was attached to
      `keeper_devices` (no `updated_at` column) so every UPDATE — heartbeat,
      revoke, restore — raised `record "new" has no field "updated_at"`;
      dropped the trigger on that table and hardened
      `keeper_set_updated_at()` (`20261130030000`, applied)
- [x] Settings → Data no longer shows the tool-picker overview; it opens
      Sync diagnostics (first subsection) directly like every other section
- [x] Device & session management moved out of Sync diagnostics into a new
      `DeviceManager` component rendered under Settings → Data → Account
      (revoke/restore/remove, revoke-others, sign-out-others, context menu,
      session counts, online dot, last IP all preserved)
- [x] Activity history retention (7 days): `20261201000000_activity_retention.sql`
      adds an AFTER INSERT trigger on `keeper_activity_log` that purges the
      user's entries older than 7 days server-side, plus a one-time backlog
      purge; `listActivity` also prunes opportunistically on read;
      ActivityPanel gains a "Clear history" button (confirm dialog) and a
      per-entry "Delete entry" context-menu action; service exports
      `deleteActivityEvent`/`clearActivity`/`ACTIVITY_RETENTION_DAYS`;
      fixed `clearActivity` (PostgREST rejects unfiltered DELETEs — now
      bounded by `created_at >= epoch`); added `errorMessage()` helper so
      plain-object PostgrestErrors surface real messages in toasts
- [x] Global sign-in prompt: `requestSignIn()` (shared/utilities/authPrompt)
      dispatches an event App listens for to open the auth modal — no prop
      drilling; `AuthRequired` component renders message + Sign in button and
      now gates Activity/Sync diagnostics/Checkpoints/account-section
      anonymous states; Toast supports an action button so quota-limit
      warnings (widgets/themes/collections/bookmarks/lists) get a "Sign in"
      action; BackgroundImagePicker anonymous hint has a Sign in button

## Vitest test suite (latest work)

- [x] Replaced the bundled `node:test` runner (`scripts/test.mjs` +
      `src/tests/core.test.ts`) with Vitest + Testing Library + jsdom +
      fake-indexeddb; `npm test` is now `vitest run` with `test:watch` and
      `test:coverage` scripts
- [x] Added `vitest.config.ts` and `src/tests/setup.ts` (GSAP stubs,
      matchMedia/ResizeObserver/scrollIntoView/createObjectURL shims, RTL
      cleanup)
- [x] Added 200 tests across unit, component, feature, and infrastructure
      suites covering utilities, validation, widgets, import/export, merge,
      notifications/activity/analytics, sync engine, writes, and overlays
- [x] Fixed entitlement limit mapping to skip unknown entitlement keys safely
- [x] Verified with `npm run lint`, `npm run typecheck`, `npm test` (200/200),
      and `npm run build`

## Gradient blend multi-stop presets (latest work)

- [x] Blend background mode supports 2–7 color stops: Settings → Appearance →
      Background shows Color 1/2 pickers plus "Add color" rows (up to 7 total);
      stops persist as `UserSettings.backgroundColors` and render as a
      multi-stop `linear-gradient`. Two-stop gradients still flow through
      backgroundColor1/2 so admin site defaults keep propagating.
- [x] Saved presets (renamed from pairs): the Saved presets section under the
      pickers has a dynamic 2–7 color draft editor, saves stop sequences as
      `user_data` (`appearance.gradient-presets`, legacy `gradient-pairs` key
      read as fallback), click applies, × removes; generic `saveUserData`/
      `deleteUserData` writers + shared `uuidFromKey` added
- [x] Sync/schema: new `background_colors` jsonb column on
      `keeper_user_settings` (2–7 hex check + sanitizer coercion);
      `keeper_apply_mutations` settings upsert extended (also now writes
      time_format/date_style, which the client already sent but the RPC
      dropped); engine sanitize + pull/snapshot mapping; themes capture/apply,
      import/export, and settingsSchema updated
- [x] Shared `GradientStopsEditor` (preview bar + per-stop pickers + add/remove,
      2–7 stops) now drives both the user Blend settings and the admin
      "Default colors & background" gradient mode; background pickers no
      longer offer the accent palette (generic presets instead)
- [x] Admin multi-stop defaults: `SiteConfig.defaultColors` plumbed through
      `keeper_site_config.default_colors` (new migration + edge-function
      sanitize with pre-migration retry tolerance); users inherit admin stops
      only while they haven't pinned their own background colors

## Admin dashboard section split (latest work)

- [x] Split the shared "Default app looks" panel into two full-width sections:
      "Default colors & background" (accent + background mode/colors/image)
      and "Default typography" (default font + size)

## Admin-managed starter workspace (latest work)

- [x] New "Starter workspace" editor in Admin → Website settings: admins can
      add/remove/reorder starter categories (name, description, color) and the
      websites inside each (name, URL, description), fully replacing the old
      fixed sample content; caps at 20 categories / 50 sites per category /
      200 sites total, sanitized on read and again server-side
- [x] `SiteConfig.starterWorkspace` plumbed through `keeper_site_config`
      (`starter_workspace` jsonb column, migration
      `20261202020000_keeper_starter_workspace.sql` — **needs `supabase db
push`**) and the `admin-site-config` edge function, which sanitizes and
      retries without the new column if the function deploys first
- [x] Anonymous visitors get the starter categories seeded into their empty
      local workspace once the public site config loads
      (`features/workspace/services/starterWorkspace.ts`): direct Dexie writes
      (never the sync outbox), capped by anonymous limits, deduped by URL,
      tracked via a `starterWorkspaceSeed` kv record
- [x] Registered accounts are seeded server-side by an `auth.users` insert
      trigger copying the same config into collections/bookmarks/memberships;
      anonymous starter rows are removed before sign-in merge evaluation so
      they never trigger a false merge prompt or leak into the mutation queue
- [x] Verified: `tsc`, oxlint, 214 vitest tests (5 new starter-workspace
      tests). NOTE: `vite build` currently fails on unrelated in-progress
      SettingsPanel/GradientPresets edits in the working tree

## Admin panel modernization + background palette (latest work)

- [x] Admin website settings now reuse the user-side customization
      components: `FontSelector`/`FontSizeSelector` (with admin quick-add row),
      shared `ColorPicker` via `AdminColorField`, `settings-choice` mode
      buttons, `WallpaperPicker`, and the shared `BlendBackgroundEditor`
      (multi-stop gradient + saved blends)
- [x] Blend editor shared with users: `shared/components/BlendBackgroundEditor.tsx`
      renders admin site presets (`SiteConfig.gradientPresets`) as read-only
      "Site" tiles in user settings; user presets stay private in Dexie
- [x] Background modes split into `features/admin/components/background/`
      (`SolidBackgroundEditor`, `BlendBackgroundEditor` wrapper,
      `ImageBackgroundEditor`); accent palette drag/add/remove extracted into
      reusable `ColorPaletteEditor`
- [x] New `SiteConfig.backgroundPalette` → `keeper_site_config
.background_palette` jsonb column (migration
      `20261203030000_site_config_background_palette.sql` — **needs
      `supabase db push`**) with edge-function sanitize + retry; the solid
      background editor manages its own palette (drag/add/remove + reset) and
      no longer offers accent colors as swatches
- [x] Admin status toasts use the shared `ToastProvider`/`useToast`
      (bottom-left); favicon upload detection locks the URL field and shows a
      single large preview with a trash remove button
- [x] Verified: `tsc`, oxlint, 214 vitest tests, `vite build`

## Collections → Categories rename (latest work)

- [x] Product terminology changed: "collection(s)" is now "category/categories"
      across the entire codebase — UI copy, CSS classes, component/file names,
      TS types (`Collection`→`Category`), Dexie tables, sync entity types,
      import/export manifests, docs (`docs/`, `README.md`, `AGENTS.md`)
- [x] `src/features/collections/` → `src/features/categories/` with all
      components renamed (`CategoryForm`, `CategoryGrid`, `CategoryModal`,
      `CategoryStylePanel`, `CategoryTab`, `CategoriesSidebar`)
- [x] New migration `20261205000000_rename_collections_to_categories.sql`
      (applied to production): renames `keeper_collections`→
      `keeper_categories`, `keeper_collection_bookmarks`→
      `keeper_category_bookmarks`, `collection_id`→`category_id`, indexes/
      constraints, entitlement key `collections`→`categories`, analytics event
      `collection_created`→`category_created`, change-log entity_type + data
      payloads, and recreates `keeper_apply_mutations`,
      `keeper_workspace_snapshot`, `keeper_rollup_analytics`,
      `keeper_seed_starter_workspace` (with a `collection_id`→`category_id`
      mdata shim for stale queued mutations) — **applied to production**
- [x] Dexie v3 upgrade migrates local `collections` rows → `categories`,
      rewrites `memberships.collectionId`→`categoryId` and stale
      `entityType: 'collection'` queue rows
- [x] Backward-compat reads: import manifests still accept legacy
      `collections`/`collection_id` keys; checkpoint snapshots normalize
      `collections`→`categories` on restore
- [x] Verified: `tsc`, oxlint, vitest, `vite build`

## Starter workspace rollout fix (latest work)

- [x] Root cause of new visitors receiving no starter workspace: production
      `admin-site-config` was still v9, which predates `starter_workspace`
      persistence, so admin saves never reached `keeper_site_config`
- [x] Deployed current `admin-site-config` as v10; verified the deployed source
      sanitizes and writes `starter_workspace` (remote config still needs one
      admin re-save to populate starter content)
- [x] Public site-config fetches now always use the remote `starterWorkspace`
      instead of preserving a previously cached empty copy, so browsers that
      loaded before starter content was configured can seed once it exists

## Visual refinement pass (latest work)

- [x] Design-token consolidation in `src/styles/tailwind.css`: new
      `--line-strong` (control borders), `--glass-hover`, `--glass-card` on
      `:root`; ~45 hardcoded `rgba(255,255,255,…)` border/background values
      mapped onto `--line`/`--line-strong`/`--surface`/`--glass-hover`/
      `--glass-card` (two-tier hairline vs control-border system)
- [x] Fixed `.field` height leak: the component-layer rule now sets
      `height: auto` + `min-height: 40px`, releasing the utility layer's
      fixed `height: 43px` so `.field` and `.input-field` render identically;
      `.auth-submit` aligned to 40px
- [x] Typography: eyebrow/label mono type bumped 8px→9px for legibility;
      `.btn` 12.5px→13px to match `.input-field`; `var(--font-scale)` fallbacks
      added everywhere it lacked one
- [x] Color consistency: `.sync-nav-trigger` status colors unified with the
      `sync-status-badge`/`data-sync-state` palette (was a divergent set);
      `.search-icon` uses `--muted`; segmented controls (`.settings-choice`,
      `.font-size-control`) share track + selected treatments
- [x] Radius/ proportion: `.modal` 12→14px (matches confirm/auth cards),
      `.modal.settings-modal` 16px, `.primary-button`/`.upload-button`/
      `.font-picker-trigger` aligned to the 7–9px control scale; input
      backdrop-filter unified with `.btn`
- [x] States: focus-visible ring coverage extended to topbar tabs, search
      results, widget picker, toasts, modals, auth, color/font pickers
      (accent-filled buttons get a `--text` ring); `.switch-toggle` gained a
      `:focus-within` ring (its input is visually hidden); disabled opacity
      standardized on actions that lacked it; `.modal-close` got radius +
      hover background
- [x] Motion: `.gradient-pair*`, `.sync-issue-copy`, `.wallpaper-select`,
      `.auth-switch`, `.admin-remove-button` added to the shared `--t-micro`
      transition list; `.drag-preview` easing unified to `--ease-out-expo`;
      `.btn`/`.panel` shadows calibrated slightly subtler
- [x] Verified: `tsc`, `vite build`, prettier

## Starter workspace editor UX (latest work)

- [x] Starter-workspace categories are now collapsed by default and expand to
      reveal their websites; expansion state follows categories through
      reorder/delete operations
- [x] Category and website ordering now uses dnd-kit drag handles with
      keyboard-sensor support; the old move-up/move-down buttons were removed

## Browser-driven responsive audit (latest work)

- [x] Dashboard widgets: added a ResizeObserver reflow in `DashboardWidgets` —
      px-positioned widgets (incl. the permanent search widget) are re-clamped
      into the container on viewport/container resize and the result is
      persisted (debounced); previously the search widget was pushed off-screen
      at ≤1024px
- [x] Category strip: `.categories-nav` switched from a fixed 7-column grid to
      flex with `max-width:160px` tabs so partial pages fill the strip instead
      of leaving empty cells; hidden page arrows no longer reserve space at
      ≤760px; strip is anchored left/right at ≤430px (was centered with a
      150px reservation that starved it); tab names drop to 11px at ≤430px
- [x] Compact pagination: `CATEGORIES_PER_PAGE` is 4 at ≤430px (was fixed 7)
      via matchMedia so tabs stay usable on phones
- [x] `.modal-actions` wraps so long button rows (e.g. onboarding "User
      guide" + "Start with default workspace") no longer overflow narrow
      modals
- [x] `.kb-desc` got `min-width:0` — keyboard-help "Customize" buttons no
      longer clip past the modal edge at 320px
- [x] `.dashboard-shortcuts-link` hides Ctrl+/ key hints at ≤760px (matches
      the existing `.search-wrap kbd` rule)
- [x] Verified in-browser at 320/360/375/390/430/768/1024/1280/1440/1920:
      no horizontal overflow, modals/menus/toasts/search/settings all fit;
      `tsc`, `oxlint`, `vitest` (216), `vite build` all pass

## GSAP motion audit & refinement (latest work)

- [x] `useGsap`/`Toast` GSAP tweens now respect `prefers-reduced-motion`
      (new `prefersReducedMotion()` guard in `src/shared/hooks/useGsap.ts`,
      applied to `useGsapEnter`, `useGsapOverlay`, and both toast tweens) —
      GSAP runs outside CSS so the base-layer media query never reached it
- [x] Calmed the playful CSS hover layer in `tailwind.css`: removed card
      tilt/rotation flourishes (favicon `rotate(-4deg)`, settings-fab
      `rotate(24deg)`), reduced overshoot scales (1.2→1.12, 1.18→1.1, etc.)
      and `--ease-spring` removed in favor of `--ease-out-expo`
- [x] Fixed reduced-motion block: added `animation-iteration-count: 1` so
      infinite animations (e.g. `spin`) freeze instead of strobing at 0.01ms
- [x] Verified in-browser: overlay fade+panel pop samples mid-tween, card
      grid staggered entrance, reduced-motion emulation produces instant
      final-state rendering, 6× rapid modal open/close leaves no stuck
      states; `tsc`, `oxlint`, `vitest` (216), `vite build` all pass

## Known gaps / next priorities

1. Live auth/sync smoke test against the linked Supabase project (schema is
   pushed; end-to-end verification remains).
2. E2E/integration tests for sync, conflicts, merge, and restore paths.
3. Entitlement-gated asset upload UI polish.
4. Analytics aggregation scheduling + admin surface for flags/entitlements/
   analytics (site-config admin dashboard done — see Phase 6).
5. Accessibility audit (Escape/ARIA/focus-trap pass done; screen-reader sweep
   remains; responsive breakpoint review done — see browser-driven audit).
6. V1→V2 migration tooling when spec §26 is activated.
7. ~~Site-card drag-to-reorder~~ — done (see Global context menus section).
