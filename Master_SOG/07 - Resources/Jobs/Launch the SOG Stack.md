---
status: active
project: meta
type: guide
---
# Launch the SOG Stack

**The job:** Bring up the full local Soldier of God stack — Go backend on `:8080`, Vite frontend on `:5173`, and pop the browser — with one action, whenever Baptista wants to run or demo SOG.

## Boot chain (read these, in order, and you have the skill)
1. This note, end to end.
2. `Start SOG.cmd` and `start-sog.ps1` at the repo root — the launcher; `backend/run.ps1` — the backend launcher it calls.
3. `backend/.env` — the env the backend needs (loaded automatically; do not print secret values).

## The procedure
1. **Just run the launcher:** double-click **`Start SOG.cmd`** at the repo root (or run `start-sog.ps1`). It is idempotent and does everything below.
   - Pre-flights Go + Node/npm on PATH.
   - First run only: `npm install` in `frontend-react/`.
   - Calls `backend/run.ps1`: loads `.env` (falls back to `.env.example`), kills any prior `:8080` listener, builds to `%TEMP%\sog-server.exe` with `GOWORK=off` (dodges the Windows ACL exec quirk + stray parent `go.work`), starts it detached → logs to `backend/server.log` / `server.err`.
   - Kills any prior Vite on `:5173`, then starts `npm run dev` in a new window.
   - Waits for Vite, runs a backend health check, opens `http://localhost:5173`.
2. **Verify it came up:**
   - Backend: `http://127.0.0.1:8080/health` → `{ status: "healthy", ... }`.
   - Frontend: `http://localhost:5173` renders (don't just trust the type-check — see the page).
3. Leave the launcher window and the Vite window open; Ctrl+C in either stops that service independently.

## Quality bar
- Backend health returns `healthy` before declaring success.
- Frontend actually renders in the browser — a blank/erroring page is not "up."
- Exactly one Vite instance (the launcher kills strays so Vite can't silently pick 5174/5175).
- Never print secret values from `.env` into chat, logs, or notes.

## Environment it depends on (verified 2026-12-03)
- Go 1.27.4, Node 22.23.5 / npm 10.9.9 on PATH.
- `frontend-react/node_modules` present (skips the first-run install).
- `backend/.env` present with `RAIN_SUPPORT_L2` and `SALES_POLLER_CONNECTION_ID=axiom-prod` (loaded by `run.ps1`).

## Lessons (fold corrections in here over time)
- Build goes to `%TEMP%`, not the repo dir — a Windows ACL quirk blocks freshly-built binaries from executing in place.
- `GOWORK=off` is required — a sibling project's `go.work` would otherwise reject `./cmd/server` as "not one of the workspace modules."
- **The cold Go build takes 2–4 min** (clickhouse, grafana, etc.). Any wrapper that waits on it inline will blow a 2-minute tool timeout — start the backend detached/in the background and poll `/health` separately, don't wait inline.
- **Don't run `start-sog.ps1` as a reaped background job.** It spawns Vite (and the backend) as child processes; when the launcher process is later reaped/killed, Windows tears those children down with it — the stack dies seconds after "coming up." Run `Start SOG.cmd` interactively (double-click), OR launch the two services as *separate independent* processes: `backend/run.ps1` (starts the server truly detached, survives) and `npm run dev` in `frontend-react` (its own window/task).
- **`/api/v1/*` all returning 404 is almost always port thrash, not a code bug.** If multiple backend instances have been fighting over :8080 (stale `go run` + a fresh build), the wrong/half-dead one can be bound and 404 everything — even `/health` flips 200→404. Fix: kill everything on :8080 and 5173, relaunch one clean instance. After a clean single-instance launch, all endpoints served 200 with real data.
- The frontend API client uses a **relative** base (`/api/v1`, see `src/api/client.ts`) and relies on Vite's dev proxy → the backend on :8080. The frontend's own port (5173 vs 5177) doesn't matter for reaching the backend, but the canonical port is 5173; the launcher force-kills strays on 5173 to keep it.
- **Do not let a local launch span the databases (2026-12-03).** Global rule: Axiom stays read-only, and a running command centre must not probe the fleet on its own. `SALES_POLL_ENABLED` and `PLATFORM_MONITOR_ENABLED` default on, so the sales poller hits `axiom-prod` immediately and the DB monitor pings every filled Postgres connection (Axiom and GaussDB every 90s). The network-state poller has no off switch in `bin\server.exe`; it fires five ClickHouse queries on startup and then every 30s. Safe local start, after loading `.env` and without printing it: set `SALES_POLL_ENABLED=false`, `PLATFORM_MONITOR_ENABLED=false`, and `NETWORKSTATE_INTERVAL=24h`, then start `bin\server.exe`. Confirmed on pid 29264: no sockets left on `:5433` or ClickHouse `:8123`. `Start SOG.cmd` does not set these yet.
- **A fresh build can compile and still be unstartable (2026-12-03).** `run.ps1` wrote `%TEMP%\sog-server.exe`, then `Start-Process` returned Access is denied. A copy under `%LOCALAPPDATA%\sog\` failed the same way, and the temp file then could not even be read. This is not the agent sandbox: a normal PowerShell started with `Shell.Application` ShellExecute hit the same denial. `bin\server.exe` (built 2026-12-01) starts. Working method: load `backend\.env` in that PowerShell (do not print it), `Set-Location` to `backend`, then `Start-Process` `bin\server.exe` with **no** stdout/stderr redirect. Redirecting the log also surfaces as Access is denied. Vite is separate: `npm run dev` in `frontend-react`. Do not treat a green `go build` as a running server.
