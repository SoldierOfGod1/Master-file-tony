/* State of the Network — typed client over the backend snapshot
   endpoint. The backend poller refreshes every 30s and serves the
   result from an in-memory atomic pointer; this client just reads
   that snapshot. No upstream blocking — calls return in <100ms. */

import { apiGet, apiPost } from './client';

export interface Overview {
  readonly total_events_24h: number;
  readonly faults_last_24h: number;
  readonly critical_faults_24h: number;
  readonly active_slices: number;
  readonly slices_breaching_sla: number;
  readonly network_trust_score: number;
}

export interface TrendBucket {
  readonly minute: string;
  readonly total: number;
  readonly success: number;
  readonly info: number;
  readonly warning: number;
  readonly critical: number;
}

export interface SourceStats {
  readonly source: string;
  readonly total: number;
  readonly faults: number;
  readonly critical: number;
  readonly fault_rate_pct: number;
}

export interface SliceStats {
  readonly plmn: string;
  readonly ran_type: string;
  readonly total: number;
  readonly successes: number;
  readonly success_pct: number;
  readonly breaching: number;
}

export interface IncidentLite {
  readonly id: string;
  readonly opened_at: string;
  readonly severity: string;
  readonly source: string;
  readonly title: string;
  readonly status: string;
}

export interface FaultLite {
  readonly id: string;
  readonly occurred_at: string;
  readonly severity: string;
  readonly source: string;
  readonly region?: string;
  readonly ran_type?: string;
  readonly title: string;
  readonly detail?: string;
}

export interface SourceHealth {
  readonly name: string;
  readonly status: 'ok' | 'stale' | 'error' | 'unavailable' | string;
  readonly latency_ms: number;
  readonly error?: string;
}

export interface SourceError {
  readonly source: string;
  readonly error: string;
}

export interface NetworkStateSnapshot {
  readonly as_of: string;
  readonly window: string;
  readonly timezone_tz: string;
  readonly poll_latency_ms: number;
  readonly poll_errors: number;
  readonly errors?: SourceError[];
  readonly stale_since_ticks?: number;
  readonly overview: Overview;
  readonly by_ran_type: Record<string, Overview>;
  readonly trend: TrendBucket[];
  readonly top_sources: SourceStats[];
  readonly slices: SliceStats[];
  readonly open_incidents: IncidentLite[];
  readonly live_faults: FaultLite[];
  readonly source_health: SourceHealth[];
}

export interface HistoryPoint {
  readonly recorded_at: string;
  readonly total_events: number;
  readonly faults: number;
  readonly critical: number;
  readonly breaching: number;
  readonly active_slices: number;
  readonly trust_score: number;
}

export interface HistoryResponse {
  readonly points: HistoryPoint[];
  readonly limit: number;
  readonly count: number;
}

export async function getNetworkStateSnapshot(): Promise<NetworkStateSnapshot | null> {
  return apiGet<NetworkStateSnapshot>('/networkstate/snapshot');
}

export async function refreshNetworkStateSnapshot(): Promise<NetworkStateSnapshot | null> {
  return apiPost<NetworkStateSnapshot>('/networkstate/refresh', {});
}

export async function getNetworkStateHistory(limit = 2880): Promise<HistoryResponse | null> {
  return apiGet<HistoryResponse>(`/networkstate/history?limit=${limit}`);
}

/* Tab → ran_type filter mapping. Backend stores ran_type lowercase
   in the by_ran_type map; the All tab reads the rolled-up "all" key. */
export const RAN_FOR_TAB: Record<NetworkTab, string> = {
  all: 'all',
  fiveg: '5g',
  fourg: '4g',
  fwa: 'fwa',
  loop: 'loop',
};

export type NetworkTab = 'all' | 'fiveg' | 'fourg' | 'fwa' | 'loop';

/* Severity → colour map used across the page. Single source of truth
   so trend chart, fault rows and KPI tiles agree. */
export const SEVERITY_COLOURS = {
  success:  '#6ff2a0',
  info:     '#7cc6ff',
  warning:  '#ffaa00',
  critical: '#ff3355',
} as const;
