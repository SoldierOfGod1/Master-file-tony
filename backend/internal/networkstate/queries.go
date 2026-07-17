package networkstate

// All ClickHouse queries used by the network-state poller. Kept in
// their own file so the operator can iterate on the SQL without
// touching Go logic. Every query targets default.cloududn_events on
// the houseofclicks cluster — that's the single big fact table rain
// uses for EPC procedure telemetry, ~50B rows over 24h. Other tables
// (viavi_analytics_events, n4_events) are reachable via the same
// adapter if a future tile needs them.
//
// JSONEachRow format on every query so the existing
// darknoc.queryRows / queryOne helpers can parse the result without
// a driver. All filters use upper(operation_result) for case-
// invariance — rain stores SUCCESS / SUCCESSFUL_RESPONSE / OK in
// upper case but the older fault-stream code used lowercase, which
// silently leaked successful events into the fault count.

// queryNetworkOverview is the per-RAN-type breakdown the poller
// runs once per tick. Returns one row per ran_type plus a summary
// row keyed by the literal "all" so the frontend tabs map 1:1 to
// rows. ran_type can be NULL on legacy rows; coalesce to 'unknown'
// so we don't drop them on the floor.
const queryNetworkOverview = `
SELECT
  COALESCE(NULLIF(ran_type, ''), 'unknown') AS ran_type,
  count() AS total,
  countIf(upper(operation_result) NOT IN ('SUCCESS','SUCCESSFUL_RESPONSE','OK','')) AS faults,
  countIf(upper(operation_result) NOT IN ('SUCCESS','SUCCESSFUL_RESPONSE','OK','')
          AND procedure_delay_time > 5000) AS critical,
  uniqExact(plmn) AS slices,
  countIf(procedure_delay_time > 10000) AS breaching
FROM default.cloududn_events
WHERE record_time >= now() - INTERVAL 24 HOUR
GROUP BY ran_type
  WITH TOTALS
ORDER BY total DESC
FORMAT JSONEachRow
`

// queryFaultTrend returns one row per minute over the last 60
// minutes. Stack-area chart on the frontend reads this directly.
// Empty minutes are filled in by the Go side rather than by
// generate_series — ClickHouse's range function exists but the
// fill-in math is simpler in Go and lets the trend re-bucket if
// we change cadence.
const queryFaultTrend = `
SELECT
  formatDateTime(toStartOfMinute(record_time), '%H:%M') AS minute,
  count() AS total,
  countIf(upper(operation_result) IN ('SUCCESS','SUCCESSFUL_RESPONSE','OK','')) AS success,
  countIf(upper(operation_result) NOT IN ('SUCCESS','SUCCESSFUL_RESPONSE','OK','')
          AND procedure_delay_time <= 1000) AS info,
  countIf(upper(operation_result) NOT IN ('SUCCESS','SUCCESSFUL_RESPONSE','OK','')
          AND procedure_delay_time > 1000 AND procedure_delay_time <= 5000) AS warning,
  countIf(upper(operation_result) NOT IN ('SUCCESS','SUCCESSFUL_RESPONSE','OK','')
          AND procedure_delay_time > 5000) AS critical
FROM default.cloududn_events
WHERE record_time >= now() - INTERVAL 60 MINUTE
GROUP BY minute
ORDER BY minute
FORMAT JSONEachRow
`

// queryTopSources is the top-10 ne_id leaderboard for the last 24h.
// Filter ranks by fault count, not total — a noisy-but-healthy
// element shouldn't drown out a small element that's failing 100%.
// HAVING faults > 0 drops elements with zero failures so the panel
// is always operationally useful.
const queryTopSources = `
SELECT
  ne_id AS source,
  count() AS total,
  countIf(upper(operation_result) NOT IN ('SUCCESS','SUCCESSFUL_RESPONSE','OK','')) AS faults,
  countIf(upper(operation_result) NOT IN ('SUCCESS','SUCCESSFUL_RESPONSE','OK','')
          AND procedure_delay_time > 5000) AS critical
FROM default.cloududn_events
WHERE record_time >= now() - INTERVAL 24 HOUR
  AND ne_id != ''
GROUP BY source
HAVING faults > 0
ORDER BY faults DESC
LIMIT 10
FORMAT JSONEachRow
`

// querySliceAvailability is the (PLMN, ran_type) cross-tabulation —
// matches what Grafana isoc renders under "service availability".
// HAVING total > 100 drops vanishingly-small slices that would skew
// the success% column with noise (one failed procedure on a
// 50-event slice reads as "98% available" which isn't useful).
const querySliceAvailability = `
SELECT
  plmn,
  COALESCE(NULLIF(ran_type, ''), 'unknown') AS ran_type,
  count() AS total,
  countIf(upper(operation_result) IN ('SUCCESS','SUCCESSFUL_RESPONSE','OK','')) AS successes,
  round(100.0 * countIf(upper(operation_result) IN ('SUCCESS','SUCCESSFUL_RESPONSE','OK','')) / count(), 2) AS success_pct,
  countIf(procedure_delay_time > 10000) AS breaching
FROM default.cloududn_events
WHERE record_time >= now() - INTERVAL 24 HOUR
  AND plmn != ''
GROUP BY plmn, ran_type
HAVING total > 100
ORDER BY plmn, ran_type
FORMAT JSONEachRow
`

// queryLiveFaults is the bottom-of-page live feed. Identical shape to
// the existing darknoc.Faults query — re-implemented here so the
// poller can run it on its own cadence without having to coordinate
// with the darknoc cache TTL.
const queryLiveFaults = `
SELECT
  toString(sequence_no) AS id,
  toString(record_time) AS occurred_at,
  CASE
    WHEN procedure_delay_time > 5000 THEN 'critical'
    WHEN procedure_delay_time > 1000 THEN 'warning'
    ELSE 'info'
  END AS severity,
  ne_id AS source,
  plmn AS region,
  ran_type AS technology,
  concat(procedure_identification, ' \xc2\xb7 ', operation_result) AS title,
  concat('protocol_cause=', toString(protocol_cause), ' \xc2\xb7 delay=', toString(procedure_delay_time), 'ms') AS detail
FROM default.cloududn_events
WHERE record_time >= now() - INTERVAL 24 HOUR
  AND upper(operation_result) NOT IN ('SUCCESS','SUCCESSFUL_RESPONSE','OK','')
ORDER BY record_time DESC
LIMIT 50
FORMAT JSONEachRow
`
