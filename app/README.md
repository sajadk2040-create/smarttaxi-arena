# SmartTaxi app

- api/  : Node + TypeScript (Fastify), modular monolith. GET /health checks the DB.
- web/  : React + TypeScript + Tailwind PWA shell (RTL, responsive phone/desktop).
- docker-compose.yml : db (PostGIS), redis, api, web -> http://localhost:8080

## Database migrations (api/migrations)
- Files are named NNN_name.sql (001, 002, ...), applied in order at API start, one transaction each.
- Never edit an applied file; add a new one.
- Roles are granted in a scope (GLOBAL / REGION / ORGANIZATION / SHOP) via user_roles.
- A migration that adds permissions must also grant them to SUPER_ADMIN.

## Auth (s003)
- Session token (random, stored hashed) in an HttpOnly cookie `st_session`; `Authorization: Bearer <token>` also works for API clients.
- POST /auth/register (creates a PASSENGER), POST /auth/login, POST /auth/logout, GET /auth/me, GET /admin/users (needs users.view).
- Login lock: 5 failures per mobile or 20 per IP in 15 minutes -> 429.
- Create the first admin: `scripts\create-admin.ps1`.
- Set COOKIE_SECURE=true when serving over HTTPS.

## Regions (s004)
- Tables: regions, region_boundaries (PostGIS MultiPolygon, SRID 4326). The database rejects invalid geometry
  and two ACTIVE boundaries of one region with overlapping effective periods.
- Boundary lifecycle: DRAFT -> publish (closes the previously open ACTIVE one at the new start) -> ARCHIVED.
- Region managers = role REGION_MANAGER granted in REGION scope (POST /regions/:id/managers).
- GET /regions/resolve?lat=&lng= returns the active regions covering a point (used later for dispatch and driver zones).
- Listing all users needs a GLOBAL users.view; a region-scoped grant does not unlock it.

Run everything: `scripts\update.ps1` (install zip, test, build, docker up, health check, DB integration tests).
Legacy Apps Script code at the repo root is the reference for business logic.
