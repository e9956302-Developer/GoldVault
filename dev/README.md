# Local development (Docker)

Prerequisites: Docker Desktop (give it 6 GB+ RAM if you will also run the legacy SQL Server profile).

- `docker compose up --build` — PostgreSQL (localhost:5432), Redis, API (localhost:3001), web app (localhost:3000), all hot-reloading from `apps/api` and `apps/web`.
- Database GUI: DBeaver or pgAdmin -> host `localhost`, port `5432`, db `goldvault`, user `goldvault`, password from `.env` (copy `dev/.env.example` pattern: default `DevOnly@Passw0rd123`, local only).
- Phase 0 / migration work only: `docker compose --profile migration up db-legacy` adds SQL Server 2022 Express at localhost:1433 for restoring desktop `.bak` files (SSMS / Azure Data Studio connect there).
