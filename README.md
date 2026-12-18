# Artisti Coffee Roasters — Sales Route Planner

Staff-only route planner and visit tracker. ~920 venues, Forster NSW to Gold Coast QLD and the New England Tablelands.

## Staff logins
- Everything (venues included) is behind login.
- On first start an admin is created: username `ADMIN_USERNAME` (default `luke`), password `ADMIN_PASSWORD`.
  If ADMIN_PASSWORD is not set, a random one is printed once in the Railway deploy logs.
- Admin: Team button -> create/disable staff, reset passwords, see the visit report, download CSV.
- Forgot the admin password? Set `ADMIN_RESET=true` and `ADMIN_PASSWORD=<new>`, redeploy, then remove ADMIN_RESET.

## Visit log
Each venue card has a Visit log: date visited, team member (their login), what was achieved, follow-up notes (+ optional follow-up date).

## Storage
JSON file in the Railway volume (`RAILWAY_VOLUME_MOUNT_PATH`, mount at /data). Without a volume, data is lost on redeploy.

## Data
Venues live in `venues.json` (served only after login). Keep the GitHub repo PRIVATE.
