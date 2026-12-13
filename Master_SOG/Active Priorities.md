---
status: active
project: meta
type: plan
---
# Active Priorities

The single queue of open work across everything. Tag each item with its project where it isn't obvious. Add an item when work is parked; delete it when it's actually done (don't let it rot). This is the system of record for "what's still open" — a daily note's "In Progress" is a frozen snapshot that goes stale the moment something closes, so never treat an old daily note's open items as current truth.

### Open Tasks
- [ ] **[meta]** rain SOG 0.6.4 is cloned in WSL and linked under `/root/.claude`. The Grok key file is missing, and the Claude on PATH is the Windows app, so `/sog` does not load there yet. Rotate the GitLab token that hit a process listing during the clone. See [[Install rain SOG]].
- [ ] **[meta]** Today's rebuilt backend (`%TEMP%\sog-server.exe`, and a copy under `%LOCALAPPDATA%\sog\`) cannot be started or even read: Windows returns Access is denied. The command centre that is up is `bin\server.exe` from 1 Dec 2026, so uncommitted backend edits are not in the running process. See [[Launch the SOG Stack]].
- [ ] **[blacklist]** Confirm the Vault secret at `apps/vibe/the-blacklist-front/sit` is the client secret **value**, not the secret ID, and that it is unexpired. The SIT login redirect and client id already match the runbook (checked 1 Dec 2026). The FastAPI service is not in this repo. See [[The Blacklist]].
- [ ] **[meta]** (Optional, your call) Migrate the native Claude Code memory at `~/.claude/projects/<project>/memory/` into this vault, then point `MEMORY.md` at the vault so there's exactly one memory. SoG offered this — waiting on your yes.
- [ ] Add priorities here as they come up.

### Completed Tasks
- [x] **[meta]** Command centre is up on :8080 (`bin\server.exe`) and Vite on :5173. `/health` returned healthy. ARC CORE rendered at `http://localhost:5173/` with the gateway connected (2026-12-03). See [[Launch the SOG Stack]].
- [x] **[meta]** `HudChip` accepts `title`, so `npx tsc -b` in `frontend-react` exits 0 (2026-12-01).
- [x] **[meta]** Voice route `GET /api/v1/voice/speak` returns a Windows-speech WAV. ARC CORE calls it, and `sog-hud/data/metrics.json` points at it (2026-12-01). See [[SOG Console]].
- [x] **[meta]** Kept the `sog-hud/js/` audio engine. OBSERVATORY still runs there with no build step, so it cannot import the TypeScript port. The React port stays the command centre source of truth (2026-12-01). See [[SOG Console]].
- [x] **[meta]** Shell gateway dot follows Flint's rule: grey when online, amber while connecting, flat red when offline or in error. No glow. ARC CORE untouched (2026-11-30). See [[SOG Console]].
- [x] **[meta]** Wired ARC CORE in as the command centre's landing screen at `/`, full-bleed outside the app chrome, bound to live KPIs; hex deck moved to `/overview` unedited (2026-07-27). See [[SOG Console]].
- [x] **[meta]** Built the SOG Console — both dashboard designs as a standalone local web app with a real Web Audio analyser (2026-07-26). See [[SOG Console]].
- [x] **[meta]** Built the AI Memory Vault in `Master_SOG` (2026-07-15).
