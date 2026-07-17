// Package networkstate is the read-only "rain State of the Network"
// surface — operator-facing dashboard that mirrors what Grafana isoc
// renders today, but built on rain's own infra so it doesn't depend
// on Grafana auth, WARP routing, or the upstream isoc dashboard's
// uptime.
//
// Architecture is deliberately the same as internal/sales:
//
//   - A background poller fans out to upstreams (ClickHouse for fault
//     telemetry, the platforms monitor for incident counts, the
//     DBHealth probe for source liveness) on a fixed cadence.
//   - The latest snapshot is stored in atomic.Pointer[Snapshot] so
//     HTTP requests read it in one pointer-load, zero locks.
//   - A SQLite trend table persists a rolling 7-day window so the
//     trend chart works after a backend restart and so historical
//     comparisons don't require re-querying ClickHouse.
//
// Result: operator-facing latency is decoupled from upstream latency.
// First paint < 500ms, refresh tick < 100ms — the dashboard feels
// instant even when ClickHouse is slow.
package networkstate

import (
	"time"
)

// Snapshot is the full state-of-the-network bundle the frontend
// renders. One instance is published per poll; the frontend tabs
// (All / 5G / 4G / FWA / Loop) filter the per-RAN slices client-side.
type Snapshot struct {
	AsOf            time.Time `json:"as_of"`
	Window          string    `json:"window"`
	TimezoneTZ      string    `json:"timezone_tz"`
	PollLatencyMS   int64     `json:"poll_latency_ms"`
	PollErrors      int       `json:"poll_errors"`
	Errors          []SourceError `json:"errors,omitempty"`
	StaleSinceTicks int       `json:"stale_since_ticks,omitempty"` // 0 = fresh, >0 = N consecutive failed polls

	// Top-level KPI — drives the HudSummaryStrip gauge + segments.
	Overview Overview `json:"overview"`

	// Per-tab counts so the frontend tabs can render their own KPI
	// strip without re-filtering thousands of rows. Keyed by ran_type
	// lowercase: "5g", "4g", "fwa", "loop", and the special "all"
	// bucket for the "All" tab.
	ByRanType map[string]Overview `json:"by_ran_type"`

	// 60-minute fault trend — one row per minute.
	Trend []TrendBucket `json:"trend"`

	// Top fault sources (ne_id) over the last 24h — list is capped
	// at 10 server-side so the frontend never paginates this.
	TopSources []SourceStats `json:"top_sources"`

	// Per-slice availability over 24h. The frontend tabs filter on
	// ran_type. "Slice" here is the (PLMN, ran_type) pair which is
	// rain's working definition until 5G slicing data lands properly.
	Slices []SliceStats `json:"slices"`

	// Open incidents from the platforms monitor — already cached on
	// the backend, copied into the snapshot so the dashboard reads
	// from one place.
	OpenIncidents []IncidentLite `json:"open_incidents"`

	// Last 50 faults — same shape darknoc.Faults already exposes.
	// Bottom-of-page terminal-style strip in the UI.
	LiveFaults []FaultLite `json:"live_faults"`

	// Source-of-truth health: which upstreams responded, latency, and
	// any error each one returned. Drives the small "data sources"
	// chip row at the top of the page.
	SourceHealth []SourceHealth `json:"source_health"`
}

// Overview is the rolled-up KPI bundle. One instance for "all", one
// per RAN type. Mirrors the shape darknoc.Overview already exposes
// so the frontend can reuse the existing tile renderer.
type Overview struct {
	TotalEvents24h     int64 `json:"total_events_24h"`
	FaultsLast24h      int64 `json:"faults_last_24h"`
	CriticalFaults24h  int64 `json:"critical_faults_24h"`
	ActiveSlices       int64 `json:"active_slices"`
	SlicesBreachingSLA int64 `json:"slices_breaching_sla"`
	NetworkTrustScore  int   `json:"network_trust_score"` // 0-100
}

// TrendBucket is one minute of fault telemetry — buckets totalled by
// severity so the area chart can stack info / warning / critical.
type TrendBucket struct {
	Minute   string `json:"minute"`             // "HH:MM" SAST
	Total    int64  `json:"total"`              // total events in the minute
	Success  int64  `json:"success"`            // successful procedures
	Info     int64  `json:"info"`               // non-success, sub-second
	Warning  int64  `json:"warning"`            // non-success, 1-5s delay
	Critical int64  `json:"critical"`           // non-success, >5s delay
}

// SourceStats names a top-talker (ne_id) and the fault counts that
// got it onto the leaderboard.
type SourceStats struct {
	Source        string `json:"source"`         // ne_id
	Total         int64  `json:"total"`
	Faults        int64  `json:"faults"`
	Critical      int64  `json:"critical"`
	FaultRatePct  float64 `json:"fault_rate_pct"`
}

// SliceStats is one (PLMN, ran_type) pair's 24h availability.
type SliceStats struct {
	PLMN         string  `json:"plmn"`
	RanType      string  `json:"ran_type"`        // "5G" | "4G" | "FWA" | "Loop" | other
	Total        int64   `json:"total"`
	Successes    int64   `json:"successes"`
	SuccessPct   float64 `json:"success_pct"`
	Breaching    int64   `json:"breaching"`        // procedure_delay_time > 10s
}

// IncidentLite is a copy-into-snapshot subset of platforms.Incident —
// only the fields the dashboard renders. Keeps the snapshot small.
type IncidentLite struct {
	ID         string    `json:"id"`
	OpenedAt   time.Time `json:"opened_at"`
	Severity   string    `json:"severity"`
	Source     string    `json:"source"`
	Title      string    `json:"title"`
	Status     string    `json:"status"`
}

// FaultLite is the live-fault-feed row.
type FaultLite struct {
	ID         string    `json:"id"`
	OccurredAt time.Time `json:"occurred_at"`
	Severity   string    `json:"severity"`
	Source     string    `json:"source"`
	Region     string    `json:"region,omitempty"`
	RanType    string    `json:"ran_type,omitempty"`
	Title      string    `json:"title"`
	Detail     string    `json:"detail,omitempty"`
}

// SourceHealth is one row per upstream the poller touched this tick.
// Operator-facing transparency — when a tile is empty, the chip row
// at the top tells you which upstream let you down and how long it's
// been broken.
type SourceHealth struct {
	Name      string `json:"name"`      // "clickhouse" | "platforms" | "dbhealth"
	Status    string `json:"status"`    // "ok" | "stale" | "error"
	LatencyMS int64  `json:"latency_ms"`
	Error     string `json:"error,omitempty"`
}

// SourceError records one sub-query failure. Mirrors sales.SourceError.
type SourceError struct {
	Source string `json:"source"`
	Error  string `json:"error"`
}

// EmptySnapshot returns a zero-value snapshot the poller can store on
// startup so HTTP requests never see nil before the first poll. The
// frontend renders a "loading" state when AsOf is the zero value.
func EmptySnapshot() *Snapshot {
	return &Snapshot{
		Window:     "24h",
		TimezoneTZ: "Africa/Johannesburg",
		ByRanType:  map[string]Overview{},
		Trend:      []TrendBucket{},
		TopSources: []SourceStats{},
		Slices:     []SliceStats{},
		OpenIncidents: []IncidentLite{},
		LiveFaults: []FaultLite{},
		SourceHealth: []SourceHealth{},
	}
}
