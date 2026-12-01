# GoldVault API (NestJS, TypeScript)

Implements spec sections 11.2 (audit log), 15 (platform rules) and 16 (SaaS admin, TOTP gate).

## Run (dev)
1. Start the stack from `../../dev`: `docker compose up -d postgres redis`
2. Apply migrations + seed to the dev database, in order:
   `db/migrations/0001_foundation.sql`, `db/migrations/0002_auth_support.sql`, `db/seeds/0001_platform_seed.sql`
3. `cp .env.example .env`, then `npm install && npm run start:dev` (port 3001, prefix `/api`)
4. Create the first SaaS admin: `npm run build && BOOTSTRAP_ADMIN_EMAIL=you@example.com BOOTSTRAP_ADMIN_PASSWORD='...' npm run bootstrap-admin`
   First login requires TOTP enrollment before any other screen (spec section 16).

## Endpoints (batch 2)
- `POST /api/auth/login` (public; header `x-device-token` carries the browser's persistent device token)
- `POST /api/auth/logout`, `GET /api/auth/me`
- `POST /api/auth/totp/enroll`, `POST /api/auth/totp/confirm`
- `POST /api/auth/device/label` — name a machine ("Main Branch - Counter 1 PC")
- `GET /api/modules` — registry + company grants + caller's usable modules
- `GET/POST /api/admin/companies`, `POST /api/admin/companies/:id/modules` — SaaS admin only

## Design notes
- Every request is authenticated server-side (AuthGuard); the TOTP gate is enforced in the guard, not the UI.
- Tenant queries run inside `DbService.withTenant`, which sets `app.company_id` so PostgreSQL RLS scopes all tenant tables.
- The only pre-tenant read is the `auth_find_employee` SECURITY DEFINER function (migration 0002) — it returns one credential row by email.
- All writes that matter call `AuditService` inside the same transaction as the change.
