# Database & security

Canonical schema: `supabase/migrations/20261128000000_keeper_v2_schema.sql`.
**Do not edit applied migrations — add new ones.**

## Tables

User-owned entities (all RLS-protected, composite `(id, user_id)` FKs prevent
cross-user references):

| Group           | Tables                                                                                                            |
| --------------- | ----------------------------------------------------------------------------------------------------------------- |
| Identity        | `profiles`, `user_settings`, `devices`                                                                            |
| Workspace       | `collections`, `bookmarks`, `collection_bookmarks` (memberships), `widgets`, `widget_data`, `lists`, `list_items` |
| Personalization | `themes`, `assets`                                                                                                |
| Sync            | `sync_state`, `change_log`, `checkpoints`                                                                         |
| Product         | `notifications`, `activity_log`, `analytics_events`, `analytics_daily`                                            |
| Platform        | `site_config`, `feature_flags`, `entitlements`                                                                    |

`collection_bookmarks` is the membership join (a bookmark can live in many
collections, with `is_pinned`/`sort_order`). `widget_data` stores per-widget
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
- `keeper_submit_analytics` — allowlisted, authenticated event ingestion.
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

## Migration workflow

```sh
npx supabase link --project-ref <ref>
npx supabase db push
```

CI (`ci.yml`) validates migration filename conventions; `deploy.yml` applies
pending migrations on deploy when Supabase secrets are configured.
