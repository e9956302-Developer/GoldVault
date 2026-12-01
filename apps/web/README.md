# GoldVault Web (Next.js, React + TypeScript)

Implements the Phase 1 shell: login (+ TOTP code step), the server-enforced TOTP
enrollment gate surface, the app shell with company/branch header, the
first-login "name this machine" device labelling (spec section 11.2), and the
home module grid driven by the API's registry (company grant ∩ role right,
spec section 16).

## Run (dev)
1. API running on :3001 (see ../api/README.md).
2. `cp .env.example .env.local`, `npm install`, `npm run dev` → http://localhost:3000
