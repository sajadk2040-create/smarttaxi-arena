# SmartTaxi app (s001-foundation)

- api/  : Node + TypeScript (Fastify), modular monolith. GET /health checks the DB.
- web/  : React + TypeScript + Tailwind PWA shell (RTL, responsive phone/desktop).
- docker-compose.yml : db (PostGIS), redis, api, web -> http://localhost:8080

Run everything: `scripts\update.ps1` (installs, tests, builds, docker up, health check).
Legacy Apps Script code stays at the repo root as the reference for business logic.
