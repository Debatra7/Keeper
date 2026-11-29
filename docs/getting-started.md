# Getting started

## Prerequisites

- Node.js (Vite 8 / TypeScript 6 toolchain)
- A Supabase project (for auth + sync). The schema is applied via migrations
  in `supabase/migrations/`.

## Install

```sh
npm install
```

## Environment variables

Copy `.env.example` to `.env.local`:

| Variable                        | Purpose                         |
| ------------------------------- | ------------------------------- |
| `VITE_SUPABASE_URL`             | Supabase project URL            |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | Supabase publishable (anon) key |

The client reads `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`, and
`VITE_SUPABASE_ANON_KEY` (fallback). These are public client keys — never put
service-role secrets in `VITE_*` variables.

## Commands

```sh
npm run dev          # Vite dev server
npm run typecheck    # tsc --noEmit
npm run lint         # oxlint --deny-warnings
npm run lint:fix     # oxlint --fix
npm run format       # prettier --write .
npm run format:check # prettier --check .
npm test             # Vitest suite (vitest run)
npm run test:watch   # Vitest in watch mode
npm run test:coverage# Vitest with v8 coverage report
npm run build        # typecheck + vite build
npm run ci           # full pipeline: format:check, lint, typecheck, test, build
npm run preview      # preview the production build
```

## Database setup

Migrations live in `supabase/migrations/` and are named
`YYYYMMDDHHMMSS_name.sql`. The V2 schema is
`20261128000000_keeper_v2_schema.sql`; later migrations add sanitization
triggers, checkpoint limits, and region settings.

```sh
npx supabase link --project-ref <ref>
npx supabase db push
```

Edge functions in `supabase/functions/` (`admin-auth`, `admin-favicon-upload`,
`admin-site-config`) back the admin dashboard — deploy with
`npx supabase functions deploy <name>`.

## Deployment

The app deploys to Vercel (`vercel.json` present). CI/CD lives in
`.github/workflows/`:

- `ci.yml` — format, lint, typecheck, tests, build, migration-name checks
- `deploy.yml` — Vercel preview per PR, production on `main`, Supabase
  migration sync
- `security.yml` — CodeQL + dependency audit; Dependabot keeps deps updated

Required GitHub secrets are listed in the root `README.md` (`VERCEL_TOKEN`,
`VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`, etc.).
