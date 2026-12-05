---
status: active
project: rain-axiom
type: guide
---
# State of the Network Dashboard

rain's own **State of the Network** operational dashboard — a read-only mirror of what Grafana isoc renders today, but built on rain's infra so it doesn't depend on Grafana auth, WARP routing, or the upstream isoc dashboard's uptime. It shows aggregate EPC procedure telemetry (fault rates, trust score, per-slice availability, top fault sources, live fault feed) over the last 24 hours, sliced by RAN type.

Lives inside the SoG command-centre app. Route `/network`, sidebar entry **State of the Network** (Radio icon), under the same nav group as rain Sales / Service / Dark NOC.

> **Source of truth for the data:** `default.cloududn_events` on the ClickHouse **houseofclicks** cluster — rain's big EPC procedure fact table (~50B rows/24h). Everything on this page is aggregate network telemetry; no customer PII, which is why it carries no `RAIN_SUPPORT_L2` gate. See [[Axiom Prod Catalogue]] for the wider rain data map (note: this dashboard reads ClickHouse directly via the Dark NOC adapter, not Axiom).

---

## Why it exists / the core design idea

**Operator-facing latency is decoupled from upstream latency.** A background poller refreshes an in-memory snapshot every 30s; every HTTP request serves that snapshot in one atomic pointer-load (zero locks, <100ms). ClickHouse can be slow or briefly down and the dashboard still paints instantly from the last good snapshot. This is the exact same architecture as the existing `internal/sales` poller.

First paint <500ms, refresh tick <100ms — the page feels instant even when the 24h ClickHouse scan is cold (8–15s).

---

## Architecture at a glance

```
ClickHouse (houseofclicks, default.cloududn_events)
platforms.Monitor (open incidents, in-memory)
        │  (5 parallel CH queries + 1 incident read per tick)
        ▼
networkstate.Poller ── 30s ticker ──► atomic.Pointer[Snapshot]
        │                                      │ one pointer-load, no locks
        │ append rolled-up KPIs                ▼
        ▼                             GET /api/v1/networkstate/snapshot
SQLite network_state_history          POST /api/v1/networkstate/refresh
(rolling 7-day trend buffer)          GET /api/v1/networkstate/history
                                               │
                                               ▼
                                      NetworkStatePage.tsx (polls snapshot every 15s)
```

---

## Backend

All Go, package `backend/internal/networkstate/`. Four files:

### `poller.go` (the worker)
- **Singleton** background poller, one per process. Mirrors `sales.Poller`.
- `Start(ctx)` fires an immediate first poll (so the dashboard has data without waiting a full interval), then ticks on `NewTicker(interval)`.
- **Single in-flight guard** (`pollInFly atomic.Bool`, CompareAndSwap): a tick that starts while the previous is still running is skipped and logged — no pile-ups. Refresh-button mashing collapses to one poll.
- **Snapshot stored in `atomic.Pointer[Snapshot]`** — reads are lock-free. An `EmptySnapshot()` is stored at construction so HTTP never sees nil before the first poll.
- **Fan-out:** the 5 ClickHouse queries run in parallel goroutines under one `sync.WaitGroup`; total tick time = max(query latency), not sum. Each records its own `SourceHealth` (name, status, latency, error).
- **Timeout:** per-tick budget `defaultTimeout = 20s` covers all parallel queries combined; interval `defaultInterval = 30s` leaves ~10s margin before the next tick.
- **Stale-snapshot semantics:** if every ClickHouse-driven section comes back empty *and* there's a previous good snapshot, `shouldKeepPrevious()` keeps the prior snapshot rather than blanking the dashboard, increments `StaleSinceTicks`, and surfaces the failing sources. Frontend reads `stale_since_ticks > 0` and shows a "stale N ticks" chip. On a good tick, stale counter resets to 0.
- **Trust score** (`trustScore()`): 0–100, penalty model on fault %, critical %, and SLA-breach %. Deliberately duplicated from `darknoc.trustScoreFromRates` so the gauge reads identically to the Dark NOC tile while keeping the package self-contained.
- **JSON coercion helpers** (`intOfRow`/`floatOf`/`strOf`): small private copies of the darknoc helpers, again to keep `networkstate` self-contained. ClickHouse `JSONEachRow` returns numbers as `json.Number`, strings as string, missing as nil.

### `queries.go` (the SQL)
Five `const` query strings, kept in their own file so the SQL can be iterated without touching Go logic. All target `default.cloududn_events`, all `FORMAT JSONEachRow`, all filter with `upper(operation_result)` for case-invariance (rain stores `SUCCESS`/`SUCCESSFUL_RESPONSE`/`OK` upper-case; the old lowercase filter silently leaked successes into the fault count — that bug is fixed here).

| Query | Window | Returns | Notes |
|---|---|---|---|
| `queryNetworkOverview` | 24h | per-`ran_type` + `WITH TOTALS` "all" row | KPI tiles + gauge. NULL ran_type → `unknown` |
| `queryFaultTrend` | 60 min | one row/minute, severity-bucketed | the stacked-area chart |
| `queryTopSources` | 24h | top-10 `ne_id` ranked by fault count | `HAVING faults > 0` |
| `querySliceAvailability` | 24h | (PLMN × ran_type) success% + breach | `HAVING total > 100` to drop noise |
| `queryLiveFaults` | 24h | last 50 non-success procedures | bottom-of-page live feed |

**Severity model** (used across the queries): `critical` = `procedure_delay_time > 5000ms`; `warning` = 1000–5000ms; `info` = ≤1000ms; **breaching SLA** = `procedure_delay_time > 10000ms`.

### `snapshot.go` (the types)
Defines `Snapshot` (the full bundle the frontend renders) and its parts: `Overview` (KPI rollup, one per RAN type + `all`), `TrendBucket`, `SourceStats`, `SliceStats`, `IncidentLite`, `FaultLite`, `SourceHealth`, `SourceError`. `EmptySnapshot()` returns a zero-value snapshot with non-nil slices/maps and `Window: "24h"`, `TimezoneTZ: "Africa/Johannesburg"`. Package doc comment lives here.

### `store.go` (the history buffer)
- `HistoryStore` persists the **rolled-up KPIs only** (not the per-minute trend) into SQLite table `network_state_history`, one row per poll tick, so the long-window trend survives a backend restart and comparisons don't re-hit ClickHouse.
- **Retention 7 days**, pruned on every `Append` (DELETE WHERE recorded_at < cutoff). ~2880 rows/day at 30s cadence, ~20k rows/week, ~1MB on disk.
- `Recent(limit)` returns ascending-time rows (queries DESC + reverses) for the chart; limit capped at 10000, default 2880 (~24h).
- Append failure is logged by the caller but never fails the tick — the live snapshot always wins.

### `network_state_history` table
Added to `backend/internal/store/migrations.go` (idempotent `CREATE TABLE IF NOT EXISTS` + index on `recorded_at DESC`). Columns: `id, recorded_at, total_events, faults, critical, breaching, active_slices, trust_score`.

### Routes — `backend/internal/server/networkstate_routes.go`
Read-only, registered by `RegisterNetworkStateRoutes(mux, api)` (called from `routes.go`, which also holds `API.NetworkState *networkstate.Poller`).

| Method + path | Handler | Behaviour |
|---|---|---|
| `GET /api/v1/networkstate/snapshot` | `handleNetworkStateSnapshot` | serves current in-memory snapshot |
| `POST /api/v1/networkstate/refresh` | `handleNetworkStateRefresh` | forces a poll (in-flight guard collapses concurrent calls) |
| `GET /api/v1/networkstate/history?limit=N` | `handleNetworkStateHistory` | returns persisted trend rows (`{points, limit, count}`) |

All three return `503` with a clear message if the poller isn't initialised (i.e. no ClickHouse configured at startup).

### ClickHouse dependency — `darknoc.ClickHouseAdapter.Query`
The poller calls a new public method `(*ClickHouseAdapter).Query(ctx, sql)` on the Dark NOC adapter (added in `darknoc/clickhouse.go`): same code path as the cached Dark NOC routes — same rate-limiter, same auth, same JSONEachRow parsing. Read-only is enforced by the upstream account grant (rain `service.neo` is read-only), not by SQL-string inspection. The adapter's HTTP client timeout was raised **8s → 20s** at the same time, because the 24h `cloududn_events` scans run 4–9s warm but 12–15s cold and were silently aborting under the old 8s ceiling. Per-request callers still stack a tighter context deadline (the poller's 20s tick budget).

### Wiring — `backend/cmd/server/main.go`
```
networkPoller := networkstate.NewPoller(darkNocAdapter, platformMon, dbMon, db.DB, log)
// optional NETWORKSTATE_INTERVAL override (e.g. "10s", "60s"), 5s floor
go networkPoller.Start(ctx)
defer networkPoller.Stop()
// ... API{ NetworkState: networkPoller, ... }
```
Any dependency may be nil and the dashboard degrades gracefully (nil ClickHouse → empty trend/KPI panels + a red data-source chip, nil platforms → no incident list) rather than crashing.

---

## Configuration

| Env var | Default | Effect |
|---|---|---|
| `NETWORKSTATE_INTERVAL` | `30s` | poll cadence; parsed as a Go duration; **5s floor** enforced internally to protect ClickHouse. `"10s"` = tighter refresh, `"60s"` = less CH load |

No env gate on the dashboard itself (read-only, aggregate-only). It only works if a ClickHouse connection is configured in **Settings → Connections** (the adapter looks for id `clickhouse-prod`, then falls back to any `driver=clickhouse` row — rain's operator row is `clickhouse-main`, and auto-discovery finds it without a rename).

---

## Frontend

`frontend-react/src/pages/NetworkStatePage.tsx` (page) + `frontend-react/src/api/networkstate.ts` (typed client). Route `/network` in `main.tsx`, nav in `Sidebar.tsx`. Visual language cribbed from rain Sales; uses the shared `HudPanel` / `HudSummaryStrip` / `HudChip` / `HudStatusLed` components.

- **Polls the snapshot every 15s** (half the backend cadence) so "as of" ticks over and stale state appears within a half-cycle. The **refresh** button calls the POST refresh endpoint for an on-demand poll.
- **Tabs: All · 5G · 4G · FWA · Loop.** Tab choice persists in `localStorage` (`networkStateTab`). The backend ships per-`ran_type` counts in `by_ran_type` (keyed lowercase, plus the `all` rollup) so tab switches don't re-filter thousands of rows for the KPI strip; slices and live faults are filtered client-side by `ran_type`.
- **Panels, top to bottom:** data-source health chip row → 4 KPI tiles (Total Events, Faults, Critical, Breaching SLA) → 60-min stacked-area fault trend (hand-rolled SVG, no chart lib) → Top Fault Sources (ne_id leaderboard) + Service Availability (PLMN×RAN success bars) side by side → Open Incidents (from the platforms monitor) → Live Faults terminal-style feed.
- **Trust-score gauge** in the summary strip, coloured electric red (`#ff3355`), fed by `overview.network_trust_score / 100`.
- **Severity colours** are a single source of truth exported from the API module (`SEVERITY_COLOURS`) so trend chart, fault rows and tiles agree.

---

## How to operate it

1. Backend must have a ClickHouse connection configured (Settings → Connections). Without it: `503` on the endpoints and a "No data" panel telling you to wire ClickHouse.
2. Open `/network`. First paint is the last snapshot; it refreshes itself.
3. The **data sources** chip row is the health tell — a green `clickhouse:overview · ok · 1200ms` means live; a red chip means that panel is empty for a real reason (upstream down), not a UI bug. A yellow "stale N ticks" chip in the subtitle means the poller is serving the last good snapshot because recent polls failed.
4. Use **refresh** to force a fresh poll (e.g. after a suspected incident) instead of waiting for the 30s tick.

---

## How to extend it (add a panel / query)

1. Add a `const query… = \`… FORMAT JSONEachRow\`` in `queries.go`.
2. Add its typed struct to `snapshot.go` and a field on `Snapshot` (+ init it in `EmptySnapshot()`).
3. In `poller.go` `tick()`: bump the `wg.Add(N)`, add a goroutine that runs the query, records `SourceHealth`, parses rows with a `…FromRows` helper, and writes the result under `mu.Lock()`.
4. Frontend: add the interface to `networkstate.ts`, then a panel component in `NetworkStatePage.tsx`.
   No new route needed — it all rides the existing snapshot.

Other reachable tables on the same adapter if a future tile needs them: `viavi_analytics_events`, `n4_events`.

---

## Troubleshooting

- **"network state poller not initialised" (503):** no ClickHouse connection at startup. Configure one and restart the backend. Look for the log line `network state poller starting`.
- **All panels empty, red data-source chip:** ClickHouse query failing — check the chip's tooltip for the error and the backend log `network state query failed`.
- **"stale N ticks":** poller is holding the last good snapshot because recent polls returned nothing. Usually a transient ClickHouse blip; the chip clears on the next good tick.
- **Trend empty but KPIs populated:** first poll may not have completed a full minute of buckets yet, or the 60-min window genuinely has no events.
- **Numbers differ from Grafana isoc:** expected around the edges — this reads `cloududn_events` directly with rain's own severity thresholds (5s critical / 10s breach); isoc may bucket differently.

---

## Files (for a future session)

Backend: `backend/internal/networkstate/{poller,queries,snapshot,store}.go`, `backend/internal/server/networkstate_routes.go`, migration in `backend/internal/store/migrations.go`, `Query` method in `backend/internal/darknoc/clickhouse.go`, wiring in `backend/cmd/server/main.go` + `backend/internal/server/routes.go`.
Frontend: `frontend-react/src/pages/NetworkStatePage.tsx`, `frontend-react/src/api/networkstate.ts`, route in `frontend-react/src/main.tsx`, nav in `frontend-react/src/components/layout/Sidebar.tsx`.

Related: [[Axiom Prod Catalogue]] · [[03 - Rain and Axiom]]
