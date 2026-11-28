# Sync engine

Implementation: `src/infrastructure/sync-engine/engine.ts` +
`src/infrastructure/local-store/` (Dexie store and write bridge).
Diagnostics UI: `src/features/sync/components/SyncDiagnostics.tsx`.

## Model

- Every local write goes through `writes.ts`, which persists to Dexie and
  appends a **pending mutation** to the `mutations` table. Mutations carry a
  stable `mutationId`, monotonic `seq` ordering, `entityType`, payload, and
  attempt/`lastError` metadata.
- The engine supports three modes: **auto**, **manual**, and **off** (kv flag
  `AUTOMATED_SYNC_KEY` gates auto push/interval/online triggers; Sync Now
  always works manually).

## Push (local → server)

- Mutations drain in `seq` order in batches of up to **500** (the server-side
  batch size), preserving ordering.
- Payloads are **sanitized** before send: image refs, hex colors, enums,
  widget geometry, and null-vs-empty strings are normalized so old queued
  mutations can't fail server validation.
- Retries are idempotent — the server applies mutations atomically via the
  `keeper_apply_mutations` RPC with a per-user serialized cursor, so a retried
  batch is safe.
- Per-mutation server errors are retained and surfaced in Sync Diagnostics.

## Pull (server → local)

- Changes are read via cursor (`sync_state` / `change_log`) in batches of up
  to 5,000 rows. If a batch is truncated, the cursor resumes at the last
  applied change.
- Hydration reconciles the server snapshot **without** overwriting pending
  local mutations or leaking a previous account's local rows; tombstoned
  (`deletedAt`) rows are excluded from live queries.

## Conflicts & deletes

- Conflict detection records `SyncConflict` rows (Dexie `conflicts` table,
  schema v2) for manual resolution.
- Deletes are **tombstones** — never hard deletes — so pending mutations and
  offline clients stay consistent. Cascade deletes enqueue child tombstones:
  collection→memberships, list→items, widget→widget_data,
  bookmark→list items.

## Safety guarantees

- Pending mutations are **never discarded** on quota/entitlement pressure,
  sign-out, or hydration.
- A server-side trigger (`20261129000000_keeper_user_settings_sanitize.sql`)
  coerces invalid `user_settings` values to null as a safety net.

## Status surface

`SyncStatusBadge` (topbar) reflects live engine state via `useSyncEngine` +
kv flags. `SyncDiagnostics` shows sync mode, backlog size/bytes, last errors,
queued mutation details, and device info. Devices register with a stable
client-generated id (`deviceInstallId` → `keeper_devices.id`), support
revoke/restore, and can be paired with Supabase `signOut({ scope: 'others' })`
to end other account sessions.
