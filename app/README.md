# SmartTaxi app

- api/  : Node + TypeScript (Fastify), modular monolith. GET /health checks the DB.
- web/  : React + TypeScript + Tailwind PWA shell (RTL, responsive phone/desktop).
- docker-compose.yml : db (PostGIS), redis, api, web -> http://localhost:8080

## Database migrations (api/migrations)
- Files are named NNN_name.sql (001, 002, ...), applied in order at API start, one transaction each.
- Never edit an applied file; add a new one.
- Roles are granted in a scope (GLOBAL / REGION / ORGANIZATION / SHOP) via user_roles.
- A migration that adds permissions must also grant them to SUPER_ADMIN.

Run everything: `scripts\update.ps1` (install zip, test, build, docker up, health check, DB integration tests).
Legacy Apps Script code at the repo root is the reference for business logic.
