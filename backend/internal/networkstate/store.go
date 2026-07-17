package networkstate

import (
	"context"
	"database/sql"
	"fmt"
	"time"
)

// HistoryStore persists the rolled-up KPIs from each poll tick into
// SQLite so the trend chart works after a backend restart and so we
// can render long-window comparisons ("yesterday at this hour", "same
// time last week") without re-running them against ClickHouse on
// every page load.
//
// Sized for the chosen retention (7 days at 30s cadence = ~20k rows,
// ~1MB on disk). Cleanup runs on every Append — one DELETE WHERE
// recorded_at < now() - retention. No partitioning needed at this
// volume.
type HistoryStore struct {
	db        *sql.DB
	retention time.Duration
}

// NewHistoryStore wires the store to the SQLite handle. Retention
// defaults to 7 days; pass 0 to use the default.
func NewHistoryStore(db *sql.DB, retention time.Duration) *HistoryStore {
	if retention <= 0 {
		retention = 7 * 24 * time.Hour
	}
	return &HistoryStore{db: db, retention: retention}
}

// Append writes one history row for the snapshot's "all" overview
// and prunes anything older than the retention window. Called once
// per poll tick. A failure here is logged by the caller but doesn't
// fail the tick — the live snapshot always wins.
func (s *HistoryStore) Append(ctx context.Context, ov Overview) error {
	if s == nil || s.db == nil {
		return nil
	}
	_, err := s.db.ExecContext(ctx, `
		INSERT INTO network_state_history
		  (total_events, faults, critical, breaching, active_slices, trust_score)
		VALUES (?, ?, ?, ?, ?, ?)`,
		ov.TotalEvents24h, ov.FaultsLast24h, ov.CriticalFaults24h,
		ov.SlicesBreachingSLA, ov.ActiveSlices, ov.NetworkTrustScore,
	)
	if err != nil {
		return fmt.Errorf("network_state_history insert: %w", err)
	}
	// Prune rows past retention. Cheap on an indexed column; runs
	// inside the same connection so we don't pile up locks.
	cutoff := time.Now().Add(-s.retention).UTC().Format("2006-01-02 15:04:05")
	if _, err := s.db.ExecContext(ctx,
		`DELETE FROM network_state_history WHERE recorded_at < ?`, cutoff,
	); err != nil {
		// Non-fatal — table just grows a bit until next tick.
		return fmt.Errorf("network_state_history prune: %w", err)
	}
	return nil
}

// HistoryPoint is one persisted row.
type HistoryPoint struct {
	RecordedAt   time.Time `json:"recorded_at"`
	TotalEvents  int64     `json:"total_events"`
	Faults       int64     `json:"faults"`
	Critical     int64     `json:"critical"`
	Breaching    int64     `json:"breaching"`
	ActiveSlices int64     `json:"active_slices"`
	TrustScore   int       `json:"trust_score"`
}

// Recent returns the last N history rows ordered ascending by time
// (so the chart reads left → right). N is capped at 10000 to bound
// the response size — at 30s cadence that's ~83 hours back.
func (s *HistoryStore) Recent(ctx context.Context, limit int) ([]HistoryPoint, error) {
	if s == nil || s.db == nil {
		return nil, nil
	}
	if limit <= 0 || limit > 10000 {
		limit = 2880 // ~24h at 30s cadence
	}
	// Order DESC + reverse so we honour the limit cleanly while still
	// returning ascending time to the caller.
	rows, err := s.db.QueryContext(ctx, `
		SELECT recorded_at, total_events, faults, critical, breaching,
		       active_slices, trust_score
		  FROM network_state_history
		 ORDER BY recorded_at DESC
		 LIMIT ?`, limit)
	if err != nil {
		return nil, fmt.Errorf("network_state_history select: %w", err)
	}
	defer rows.Close()
	var out []HistoryPoint
	for rows.Next() {
		var p HistoryPoint
		var ts string
		if err := rows.Scan(&ts, &p.TotalEvents, &p.Faults, &p.Critical,
			&p.Breaching, &p.ActiveSlices, &p.TrustScore); err != nil {
			continue
		}
		if t, perr := time.Parse("2006-01-02 15:04:05", ts); perr == nil {
			p.RecordedAt = t.UTC()
		}
		out = append(out, p)
	}
	// Reverse in place so the caller gets ascending time order.
	for i, j := 0, len(out)-1; i < j; i, j = i+1, j-1 {
		out[i], out[j] = out[j], out[i]
	}
	return out, rows.Err()
}
