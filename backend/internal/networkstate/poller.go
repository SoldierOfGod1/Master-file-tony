package networkstate

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"log/slog"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/SoldierOfGod1/command-centre/internal/darknoc"
	"github.com/SoldierOfGod1/command-centre/internal/platforms"
)

// Poller is the singleton background worker that refreshes the
// state-of-the-network snapshot. Same shape as sales.Poller — one
// per process, single in-flight guard, snapshot stored in
// atomic.Pointer for zero-lock reads.
type Poller struct {
	ch        *darknoc.ClickHouseAdapter
	platforms *platforms.Monitor
	dbHealth  *platforms.DBMonitor
	db        *sql.DB
	history   *HistoryStore

	log      *slog.Logger
	interval time.Duration
	timeout  time.Duration

	snap         atomic.Pointer[Snapshot]
	pollInFly    atomic.Bool
	stopOnce     sync.Once
	stopCh       chan struct{}
	staleTicks   atomic.Int32
}

// Defaults — tuned to "30s freshness, never blocks operator click."
// Interval can be tightened via NETWORKSTATE_INTERVAL env var, but
// going below 10s starts to pressure ClickHouse on the 24h scan.
//
// Timeout is the per-tick budget for ALL parallel queries combined.
// On the rain houseofclicks cluster the slowest 24h scan lands at
// 8-9s cold and 1-2s warm — 20s gives generous headroom for cold
// starts without burning into the next tick (30 - 20 = 10s margin).
const (
	defaultInterval = 30 * time.Second
	defaultTimeout  = 20 * time.Second
)

// NewPoller wires the poller. Any dependency may be nil — a nil
// ClickHouse adapter just means the trend / KPI panels stay empty,
// nil platforms means no incident list. Operator-facing tiles
// degrade gracefully instead of crashing.
func NewPoller(
	ch *darknoc.ClickHouseAdapter,
	platformsMon *platforms.Monitor,
	dbHealth *platforms.DBMonitor,
	db *sql.DB,
	log *slog.Logger,
) *Poller {
	p := &Poller{
		ch:        ch,
		platforms: platformsMon,
		dbHealth:  dbHealth,
		db:        db,
		history:   NewHistoryStore(db, 7*24*time.Hour),
		log:       log.With("component", "networkstate.poller"),
		interval:  defaultInterval,
		timeout:   defaultTimeout,
		stopCh:    make(chan struct{}),
	}
	p.snap.Store(EmptySnapshot())
	return p
}

// SetInterval overrides the default 30s cadence. Called from main.go
// when NETWORKSTATE_INTERVAL is set.
func (p *Poller) SetInterval(d time.Duration) {
	if d < 5*time.Second {
		d = 5 * time.Second // floor to protect ClickHouse
	}
	p.interval = d
}

// Start kicks off the background loop. First poll fires immediately
// so the dashboard has data without waiting for the first ticker.
func (p *Poller) Start(ctx context.Context) {
	p.log.Info("network state poller starting", "interval", p.interval.String())
	p.tick(ctx)
	t := time.NewTicker(p.interval)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			p.log.Info("network state poller stopped by context")
			return
		case <-p.stopCh:
			p.log.Info("network state poller stopped")
			return
		case <-t.C:
			p.tick(ctx)
		}
	}
}

// Stop signals the run loop to exit.
func (p *Poller) Stop() {
	p.stopOnce.Do(func() { close(p.stopCh) })
}

// Snapshot returns the most recently completed snapshot. Always
// non-nil — the poller stores an EmptySnapshot at construction time.
func (p *Poller) Snapshot() *Snapshot {
	return p.snap.Load()
}

// Refresh runs one poll cycle on demand. Honours the in-flight guard
// so a tide of refresh-button mashes collapses into one poll.
func (p *Poller) Refresh(ctx context.Context) *Snapshot {
	p.tick(ctx)
	return p.snap.Load()
}

// History exposes the persisted long-window trend the frontend reads
// for "yesterday vs today" / "last week" comparisons.
func (p *Poller) History(ctx context.Context, limit int) ([]HistoryPoint, error) {
	return p.history.Recent(ctx, limit)
}

// tick runs all queries for one poll cycle. Skips if a previous tick
// is still in flight — no piling up. Never blocks the goroutine for
// longer than (timeout × number of fan-outs).
func (p *Poller) tick(parent context.Context) {
	if !p.pollInFly.CompareAndSwap(false, true) {
		p.log.Warn("network state poll skipped — previous still running")
		return
	}
	defer p.pollInFly.Store(false)

	start := time.Now()
	ctx, cancel := context.WithTimeout(parent, p.timeout)
	defer cancel()

	snap := EmptySnapshot()
	snap.AsOf = time.Now().UTC()
	snap.SourceHealth = []SourceHealth{}

	var (
		mu         sync.Mutex
		recordErr  = func(source string, err error) {
			mu.Lock()
			defer mu.Unlock()
			if err == nil {
				return
			}
			snap.Errors = append(snap.Errors, SourceError{Source: source, Error: err.Error()})
			p.log.Warn("network state query failed", "source", source, "error", err)
		}
		recordHealth = func(name, status string, latency time.Duration, err error) {
			mu.Lock()
			defer mu.Unlock()
			h := SourceHealth{Name: name, Status: status, LatencyMS: latency.Milliseconds()}
			if err != nil {
				h.Error = err.Error()
			}
			snap.SourceHealth = append(snap.SourceHealth, h)
		}
	)

	// Fan out the ClickHouse queries in parallel — total tick time =
	// max(query latency), not sum(query latency). 5 queries × ~2s
	// per query land inside a 12s timeout comfortably.
	if p.ch != nil {
		var wg sync.WaitGroup
		wg.Add(5)
		go func() {
			defer wg.Done()
			t0 := time.Now()
			rows, err := p.ch.Query(ctx, queryNetworkOverview)
			recordHealth("clickhouse:overview", statusOf(err), time.Since(t0), err)
			if err != nil {
				recordErr("overview", err)
				return
			}
			byRan, all := overviewFromRows(rows)
			mu.Lock()
			snap.Overview = all
			snap.ByRanType = byRan
			mu.Unlock()
		}()
		go func() {
			defer wg.Done()
			t0 := time.Now()
			rows, err := p.ch.Query(ctx, queryFaultTrend)
			recordHealth("clickhouse:trend", statusOf(err), time.Since(t0), err)
			if err != nil {
				recordErr("trend", err)
				return
			}
			trend := trendFromRows(rows)
			mu.Lock()
			snap.Trend = trend
			mu.Unlock()
		}()
		go func() {
			defer wg.Done()
			t0 := time.Now()
			rows, err := p.ch.Query(ctx, queryTopSources)
			recordHealth("clickhouse:top_sources", statusOf(err), time.Since(t0), err)
			if err != nil {
				recordErr("top_sources", err)
				return
			}
			top := topSourcesFromRows(rows)
			mu.Lock()
			snap.TopSources = top
			mu.Unlock()
		}()
		go func() {
			defer wg.Done()
			t0 := time.Now()
			rows, err := p.ch.Query(ctx, querySliceAvailability)
			recordHealth("clickhouse:slices", statusOf(err), time.Since(t0), err)
			if err != nil {
				recordErr("slices", err)
				return
			}
			slices := slicesFromRows(rows)
			mu.Lock()
			snap.Slices = slices
			mu.Unlock()
		}()
		go func() {
			defer wg.Done()
			t0 := time.Now()
			rows, err := p.ch.Query(ctx, queryLiveFaults)
			recordHealth("clickhouse:live_faults", statusOf(err), time.Since(t0), err)
			if err != nil {
				recordErr("live_faults", err)
				return
			}
			faults := liveFaultsFromRows(rows)
			mu.Lock()
			snap.LiveFaults = faults
			mu.Unlock()
		}()
		wg.Wait()
	} else {
		recordHealth("clickhouse", "unavailable", 0, fmt.Errorf("clickhouse adapter not configured"))
	}

	// Open incidents — read from the in-memory platforms monitor.
	// No upstream call, sub-millisecond.
	if p.db != nil {
		t0 := time.Now()
		incs, err := platforms.ListIncidents(ctx, p.db, 20)
		recordHealth("platforms:incidents", statusOf(err), time.Since(t0), err)
		if err != nil {
			recordErr("incidents", err)
		} else {
			snap.OpenIncidents = make([]IncidentLite, 0, len(incs))
			for _, i := range incs {
				if i.State == "resolved" {
					continue
				}
				snap.OpenIncidents = append(snap.OpenIncidents, IncidentLite{
					ID:       fmt.Sprintf("%d", i.ID),
					OpenedAt: i.OpenedAt,
					Severity: string(i.Severity),
					Source:   i.ServiceID,
					Title:    i.Title,
					Status:   i.State,
				})
			}
		}
	}

	snap.PollLatencyMS = time.Since(start).Milliseconds()
	snap.PollErrors = len(snap.Errors)

	// Stale-snapshot semantics — if every ClickHouse query failed
	// (and the platforms read can't backfill the network panels),
	// keep the previous good snapshot rather than blanking the
	// dashboard. Frontend reads stale_since_ticks > 0 and shows the
	// "stale" chip with the age.
	prev := p.snap.Load()
	if shouldKeepPrevious(snap, prev) {
		stale := p.staleTicks.Add(1)
		degraded := *prev
		degraded.AsOf = prev.AsOf // preserve original AsOf
		degraded.PollErrors = snap.PollErrors
		degraded.Errors = snap.Errors
		degraded.SourceHealth = snap.SourceHealth
		degraded.StaleSinceTicks = int(stale)
		p.snap.Store(&degraded)
		p.log.Warn("network state poll: keeping prior snapshot",
			"stale_ticks", stale, "errors", snap.PollErrors)
		return
	}

	p.staleTicks.Store(0)
	p.snap.Store(snap)

	// Persist the rolled-up KPIs for the trend table. Failure here
	// is logged but doesn't fail the tick — live snapshot wins.
	if err := p.history.Append(parent, snap.Overview); err != nil {
		p.log.Warn("network state history append", "error", err)
	}

	p.log.Info("network state poll complete",
		"latency_ms", snap.PollLatencyMS,
		"errors", snap.PollErrors,
		"events_24h", snap.Overview.TotalEvents24h,
		"trust_score", snap.Overview.NetworkTrustScore)
}

func statusOf(err error) string {
	if err != nil {
		return "error"
	}
	return "ok"
}

// shouldKeepPrevious returns true when the new tick failed badly
// enough that showing it would be worse than showing the prior good
// one. Today: any ClickHouse-driven section is empty AND we have a
// previous non-empty snapshot.
func shouldKeepPrevious(now *Snapshot, prev *Snapshot) bool {
	if prev == nil || prev.AsOf.IsZero() {
		return false
	}
	if prev.Overview.TotalEvents24h == 0 {
		return false
	}
	if now.Overview.TotalEvents24h > 0 {
		return false
	}
	if len(now.Trend) > 0 || len(now.TopSources) > 0 || len(now.Slices) > 0 {
		return false
	}
	return true
}

// ----- JSONEachRow → typed parsers ---------------------------------

// overviewFromRows splits the JSONEachRow result of queryNetworkOverview
// into the per-RAN map plus the "all" rollup. ClickHouse's WITH TOTALS
// emits a final row with empty-string ran_type which we route to "all";
// per-row sums build the same answer if WITH TOTALS isn't honoured by
// a future client (defence in depth).
func overviewFromRows(rows []map[string]any) (map[string]Overview, Overview) {
	byRan := map[string]Overview{}
	var all Overview
	for _, r := range rows {
		ranType := strings.ToLower(strOf(r["ran_type"]))
		ov := Overview{
			TotalEvents24h:     intOfRow(r["total"]),
			FaultsLast24h:      intOfRow(r["faults"]),
			CriticalFaults24h:  intOfRow(r["critical"]),
			ActiveSlices:       intOfRow(r["slices"]),
			SlicesBreachingSLA: intOfRow(r["breaching"]),
		}
		ov.NetworkTrustScore = trustScore(ov.TotalEvents24h, ov.FaultsLast24h, ov.CriticalFaults24h, ov.SlicesBreachingSLA)
		if ranType == "" {
			// WITH TOTALS row — treat as "all"
			all = ov
			continue
		}
		byRan[ranType] = ov
		all.TotalEvents24h += ov.TotalEvents24h
		all.FaultsLast24h += ov.FaultsLast24h
		all.CriticalFaults24h += ov.CriticalFaults24h
		all.SlicesBreachingSLA += ov.SlicesBreachingSLA
		if ov.ActiveSlices > all.ActiveSlices {
			all.ActiveSlices = ov.ActiveSlices
		}
	}
	all.NetworkTrustScore = trustScore(all.TotalEvents24h, all.FaultsLast24h, all.CriticalFaults24h, all.SlicesBreachingSLA)
	byRan["all"] = all
	return byRan, all
}

func trendFromRows(rows []map[string]any) []TrendBucket {
	out := make([]TrendBucket, 0, len(rows))
	for _, r := range rows {
		out = append(out, TrendBucket{
			Minute:   strOf(r["minute"]),
			Total:    intOfRow(r["total"]),
			Success:  intOfRow(r["success"]),
			Info:     intOfRow(r["info"]),
			Warning:  intOfRow(r["warning"]),
			Critical: intOfRow(r["critical"]),
		})
	}
	return out
}

func topSourcesFromRows(rows []map[string]any) []SourceStats {
	out := make([]SourceStats, 0, len(rows))
	for _, r := range rows {
		total := intOfRow(r["total"])
		faults := intOfRow(r["faults"])
		var pct float64
		if total > 0 {
			pct = 100 * float64(faults) / float64(total)
		}
		out = append(out, SourceStats{
			Source:       strOf(r["source"]),
			Total:        total,
			Faults:       faults,
			Critical:     intOfRow(r["critical"]),
			FaultRatePct: pct,
		})
	}
	return out
}

func slicesFromRows(rows []map[string]any) []SliceStats {
	out := make([]SliceStats, 0, len(rows))
	for _, r := range rows {
		out = append(out, SliceStats{
			PLMN:       strOf(r["plmn"]),
			RanType:    strOf(r["ran_type"]),
			Total:      intOfRow(r["total"]),
			Successes:  intOfRow(r["successes"]),
			SuccessPct: floatOf(r["success_pct"]),
			Breaching:  intOfRow(r["breaching"]),
		})
	}
	return out
}

func liveFaultsFromRows(rows []map[string]any) []FaultLite {
	out := make([]FaultLite, 0, len(rows))
	for _, r := range rows {
		f := FaultLite{
			ID:       strOf(r["id"]),
			Severity: strOf(r["severity"]),
			Source:   strOf(r["source"]),
			Region:   strOf(r["region"]),
			RanType:  strOf(r["technology"]),
			Title:    strOf(r["title"]),
			Detail:   strOf(r["detail"]),
		}
		if t, err := time.Parse("2006-01-02 15:04:05", strOf(r["occurred_at"])); err == nil {
			f.OccurredAt = t.UTC()
		}
		out = append(out, f)
	}
	return out
}

// trustScore mirrors darknoc.trustScoreFromRates so the Network State
// gauge reads identically to the Dark NOC tile. Duplicating the small
// function here keeps networkstate self-contained — the alternative
// is exporting it from darknoc, which dirties darknoc's surface for
// one caller.
func trustScore(total, faults, critical, breaching int64) int {
	if total <= 0 {
		return 100
	}
	tf := float64(total)
	faultPct := 100 * float64(faults) / tf
	critPct := 100 * float64(critical) / tf
	breachPct := 100 * float64(breaching) / tf
	penalty := 0.0
	if faultPct > 5 {
		penalty += (faultPct - 5) * 0.7
	}
	if critPct > 0.5 {
		penalty += (critPct - 0.5) * 4
	}
	if breachPct > 2 {
		penalty += (breachPct - 2) * 2.5
	}
	score := 100 - int(penalty+0.5)
	if score < 0 {
		return 0
	}
	if score > 100 {
		return 100
	}
	return score
}

// JSON-row coercion helpers — ClickHouse JSONEachRow returns numbers
// as json.Number, strings as string, missing fields as nil. The
// existing darknoc helpers (intOf / strOf) are package-private; we
// keep small copies here so the package stays self-contained.

func intOfRow(v any) int64 {
	switch x := v.(type) {
	case nil:
		return 0
	case float64:
		return int64(x)
	case int:
		return int64(x)
	case int64:
		return x
	case json.Number:
		if i, err := x.Int64(); err == nil {
			return i
		}
		if f, err := x.Float64(); err == nil {
			return int64(f)
		}
	case string:
		i, _ := strconv.ParseInt(x, 10, 64)
		return i
	}
	return 0
}

func floatOf(v any) float64 {
	switch x := v.(type) {
	case nil:
		return 0
	case float64:
		return x
	case int:
		return float64(x)
	case int64:
		return float64(x)
	case json.Number:
		if f, err := x.Float64(); err == nil {
			return f
		}
	case string:
		f, _ := strconv.ParseFloat(x, 64)
		return f
	}
	return 0
}

func strOf(v any) string {
	if v == nil {
		return ""
	}
	if s, ok := v.(string); ok {
		return s
	}
	return fmt.Sprintf("%v", v)
}
