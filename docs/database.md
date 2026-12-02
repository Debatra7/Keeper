# Database & security

Canonical schema: `supabase/migrations/20261128000000_keeper_v2_schema.sql`.
**Do not edit applied migrations — add new ones.**

## Tables

User-owned entities (all RLS-protected, composite `(id, user_id)` FKs prevent
cross-user references):

| Group           | Tables                                                                                                            |
| --------------- | ----------------------------------------------------------------------------------------------------------------- |
| Identity        | `profiles`, `user_settings`, `devices`                                                                            |
| Workspace       | `categories`, `bookmarks`, `category_bookmarks` (memberships), `widgets`, `widget_data`, `lists`, `list_items` |
| Personalization | `themes`, `assets`                                                                                                |
| Sync            | `sync_state`, `change_log`, `checkpoints`                                                                         |
| Product         | `notifications`, `activity_log`, `analytics_events`, `analytics_daily`, `analytics_event_types`, `analytics_actor_days`, `analytics_identity_links`, `ops_events` |
| Platform        | `site_config`, `feature_flags`, `entitlements`                                                                    |

`category_bookmarks` is the membership join (a bookmark can live in many
categories, with `is_pinned`/`sort_order`). `widget_data` stores per-widget
JSONB key/value rows.

## RLS & grants

- RLS is enabled on every user-owned table; grants are scoped accordingly.
- Server-authoritative checks (limits, entitlements, feature flags, sync
  cursors, privileged ops) live in RPCs — client checks are UX only.
- Assets are referenced by UUID; `keeper_assets` storage policies govern the
  `keeper-assets` bucket.

## Key RPCs

- `keeper_apply_mutations` — serialized per-user cursor, idempotent,
  transactional mutation application.
- Pull-changes RPC — cursor-based `change_log` reads.
- `keeper_effective_entitlements`, `keeper_within_limit` — limit/entitlement
  enforcement.
- `keeper_submit_analytics` — taxonomy-validated (`keeper_analytics_event_types`,
  `kind='product'`), authenticated product-event ingestion; upserts
  `analytics_actor_days` and `analytics_identity_links` inline.
- `keeper_submit_telemetry` — ops-telemetry ingestion (`kind='ops'` events only)
  into `keeper_ops_events` (duration_ms / error_code / small dimensions).
- `keeper_rollup_analytics` / `keeper_purge_analytics` — service-role-only
  daily aggregation into `analytics_daily` and retention purge (events 90d,
  ops 30d, actor-days 400d). Scheduled via pg_cron
  (`20261202010000_keeper_analytics_jobs`) or the `admin-analytics`
  `run-rollup` action as fallback.
- Checkpoint RPCs — create/retention/restore; per-checkpoint delete with a
  hard 10-checkpoint cap (`20261129010000`).
- Account deletion RPCs — grace period, idempotent; clear-data RPC.
- Admin edge functions (`supabase/functions/`): `admin-auth` (HMAC session
  token), `admin-site-config`, `admin-favicon-upload`.

## Later migrations

| Migration                                             | Purpose                                       |
| ----------------------------------------------------- | --------------------------------------------- |
| `20261127130000_reset_public_schema`                  | Drops the V1 public schema before V2 creation |
| `20261128000000_keeper_v2_schema`                     | Canonical V2 schema, RLS, seeds, RPCs         |
| `20261129000000_keeper_user_settings_sanitize`        | Trigger sanitizing invalid settings values    |
| `20261129010000_keeper_checkpoint_limit_delete`       | 10-checkpoint retention cap + delete RPC      |
| `20261129020000_keeper_settings_region`               | Region/l10n settings field                    |
| `20261129030000_keeper_ui_size_xlarge`                | Adds `xlarge` UI size option                  |
| `20261129040000_keeper_user_settings_sanitize_xlarge` | Extends settings sanitize trigger to `xlarge` |
| `20261129050000_keeper_device_control`                | Device registration limits + restore RPC      |
| `20261130000000_device_session_revocation`           | Device session revocation                      |
| `20261130010000_strict_session_enforcement`          | Strict device session enforcement              |
| `20261130020000_device_sessions_storage_guard`       | Storage guard for device sessions              |
| `20261130030000_fix_devices_updated_at_trigger`      | Fixes devices `updated_at` trigger             |
| `20261201000000_activity_retention`                   | 7-day activity_log retention trigger          |
| `20261202000000_keeper_analytics_expansion`           | Event taxonomy, actor-days, identity links, ops telemetry, rollup + purge RPCs |
| `20261202010000_keeper_analytics_jobs`                | pg_cron daily rollup/purge + weekly backfill (no-op without pg_cron) |

## Migration workflow

```sh
npx supabase link --project-ref <ref>
npx supabase db push
```

CI (`ci.yml`) validates migration filename conventions; `deploy.yml` applies
pending migrations on deploy when Supabase secrets are configured.
