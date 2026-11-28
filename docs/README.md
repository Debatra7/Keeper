# Keeper V2 — Documentation

Keeper is a **local-first** bookmark/workspace web app: collections of website
shortcuts, a draggable widget dashboard, lists, themes, checkpoints, and
import/export — backed by Supabase for authenticated sync.

The authoritative product spec is `Keeper_V2_Final_Specification.md` (repo
root). `PROGRESS.md` tracks implementation status against it.

## Documents

| Doc                                     | Contents                                                                                                   |
| --------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| [Getting started](./getting-started.md) | Prerequisites, env vars, dev/build/test commands, deployment                                               |
| [Architecture](./architecture.md)       | Tech stack, local-first model, code layout, app shell                                                      |
| [Sync engine](./sync-engine.md)         | Mutation queue, pull/push, conflict handling, sync modes                                                   |
| [Database & security](./database.md)    | Tables, RLS, RPCs, migration workflow                                                                      |
| [Features](./features.md)               | Per-feature guide: collections, bookmarks, widgets, lists, themes, import/export, checkpoints, admin, etc. |

## Golden rules (from `AGENTS.md`)

1. Feature-based structure is mandatory — code lives under
   `src/features/<feature>/{components,hooks,services,schemas,types}`.
2. Local-first: the client works offline; IndexedDB (Dexie) is the canonical
   store for anonymous users and the cache + pending-mutation queue for
   authenticated users.
3. Server authority: limits, entitlements, feature flags, sync cursors and
   privileged operations are enforced server-side (RLS + RPC). Client checks
   are UX only.
4. No silent data loss: tombstone deletes, pending mutations are never
   discarded, and quota/entitlement pressure never auto-deletes user data.
5. Security: RLS on every user-owned table; composite `(id, user_id)` FKs
   prevent cross-user references; assets referenced by UUID, never by signed
   URL.
