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
