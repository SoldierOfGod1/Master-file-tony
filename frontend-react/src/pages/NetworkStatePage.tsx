/* ============================================================
   rain State of the Network — live operational dashboard.
   Mirrors what Grafana isoc renders today, but built on rain's
   own infra. Reads a cached snapshot from the backend poller
   (refreshed every 30s by default) — zero upstream blocking on
   the operator-facing path. Layout cribbed from rain Sales so
   the visual language stays consistent.
   ============================================================ */

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity, Wifi, Radio, Smartphone, Globe, Server,
  AlertTriangle, ShieldCheck, Clock,
} from 'lucide-react';
import HudPanel from '../components/shared/HudPanel';
import HudSummaryStrip from '../components/shared/HudSummaryStrip';
import { HudChip, HudStatusLed } from '../components/shared/HudChip';
import {
  getNetworkStateSnapshot,
  refreshNetworkStateSnapshot,
  RAN_FOR_TAB,
  SEVERITY_COLOURS,
  type NetworkStateSnapshot,
  type NetworkTab,
  type Overview,
  type TrendBucket,
  type SourceStats,
  type SliceStats,
  type IncidentLite,
  type FaultLite,
  type SourceHealth,
} from '../api/networkstate';
import hudStyles from '../theme/hud.module.css';

const ACCENT = '#ff3355'; // electric red — incident urgency framing

const TAB_META: Record<NetworkTab, { label: string; icon: React.ReactNode }> = {
  all:    { label: 'All',  icon: <Globe size={13} /> },
  fiveg:  { label: '5G',   icon: <Wifi size={13} /> },
  fourg:  { label: '4G',   icon: <Radio size={13} /> },
  fwa:    { label: 'FWA',  icon: <Server size={13} /> },
  loop:   { label: 'Loop', icon: <Smartphone size={13} /> },
};

export default function NetworkStatePage() {
  const [tab, setTab] = useState<NetworkTab>(
    () => (localStorage.getItem('networkStateTab') as NetworkTab) || 'all',
  );
  const [snap, setSnap] = useState<NetworkStateSnapshot | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  const refresh = useCallback(async () => {
    const s = await getNetworkStateSnapshot();
    setSnap(s);
    setLoaded(true);
  }, []);

  // Backend refreshes every 30s. Frontend polls the snapshot once
  // per 15s so the "as of" timestamp ticks over and stale state
  // appears within a half-cycle of becoming stale.
  useEffect(() => {
    void refresh();
    const t = window.setInterval(() => { void refresh(); }, 15_000);
    return () => window.clearInterval(t);
  }, [refresh]);

  const forceRefresh = useCallback(async () => {
    if (refreshing) return;
    setRefreshing(true);
    try {
      const s = await refreshNetworkStateSnapshot();
      if (s) setSnap(s);
    } finally {
      setRefreshing(false);
    }
  }, [refreshing]);

  const switchTab = useCallback((t: NetworkTab) => {
    setTab(t);
    localStorage.setItem('networkStateTab', t);
  }, []);

  const ranKey = RAN_FOR_TAB[tab];
  const overview: Overview | undefined = useMemo(() => {
    if (!snap) return undefined;
    if (ranKey === 'all') return snap.overview;
    return snap.by_ran_type?.[ranKey] ?? {
      total_events_24h: 0, faults_last_24h: 0, critical_faults_24h: 0,
      active_slices: 0, slices_breaching_sla: 0, network_trust_score: 100,
    };
  }, [snap, ranKey]);

  const slices = useMemo<SliceStats[]>(() => {
    if (!snap) return [];
    if (tab === 'all') return snap.slices;
    return snap.slices.filter((s) => s.ran_type.toLowerCase() === ranKey);
  }, [snap, tab, ranKey]);

  const liveFaults = useMemo<FaultLite[]>(() => {
    if (!snap) return [];
    if (tab === 'all') return snap.live_faults;
    return snap.live_faults.filter(
      (f) => (f.ran_type ?? '').toLowerCase() === ranKey,
    );
  }, [snap, tab, ranKey]);

  const asOf = snap?.as_of ? new Date(snap.as_of) : null;
  const fresh = asOf ? (Date.now() - asOf.getTime()) / 1000 < 90 : false;
  const stale = (snap?.stale_since_ticks ?? 0) > 0;

  return (
    <div className={hudStyles.page}>
      <HudSummaryStrip
        title="rain State of the Network"
        subtitle={
          loaded && asOf
            ? `last poll ${asOf.toLocaleTimeString('en-ZA', { hour: '2-digit', minute: '2-digit', second: '2-digit' })} SAST · ${snap?.poll_latency_ms}ms · ${snap?.poll_errors ?? 0} errors${stale ? ` · stale ${snap?.stale_since_ticks ?? 0} ticks` : ''}`
            : 'loading snapshot…'
        }
        gaugeValue={overview ? overview.network_trust_score / 100 : 0}
        gaugeReadout={overview ? `${overview.network_trust_score}` : '—'}
        gaugeLabel="TRUST SCORE"
        gaugeColor={ACCENT}
        segments={
          overview
            ? [
                { label: 'critical',  value: overview.critical_faults_24h,                                color: SEVERITY_COLOURS.critical },
                { label: 'faults',    value: Math.max(0, overview.faults_last_24h - overview.critical_faults_24h), color: SEVERITY_COLOURS.warning },
                { label: 'breaching', value: overview.slices_breaching_sla,                                color: '#c488ff' },
              ]
            : []
        }
        extra={
          <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
            <TabSwitch tab={tab} onChange={switchTab} />
            <button
              type="button"
              onClick={() => { void forceRefresh(); }}
              disabled={refreshing}
              title="Force a fresh poll against ClickHouse + the platforms monitor"
              style={{
                padding: '4px 10px', fontSize: 10, fontFamily: 'inherit',
                textTransform: 'uppercase', letterSpacing: '0.08em',
                color: '#7cc6ff', background: 'transparent',
                border: '1px solid #7cc6ff55', borderRadius: 4,
                cursor: refreshing ? 'not-allowed' : 'pointer',
                opacity: refreshing ? 0.4 : 1,
              }}
            >
              {refreshing ? 'polling…' : 'refresh'}
            </button>
            <HudStatusLed color={fresh ? '#6ff2a0' : '#ffaa00'} animate={!fresh} />
          </div>
        }
      />

      {!loaded ? (
        <HudPanel title="Loading" accent="#7cc6ff" leading={<HudStatusLed color="#7cc6ff" />}>
          <div style={{ padding: 12, fontSize: 11, opacity: 0.7 }}>// waiting for snapshot…</div>
        </HudPanel>
      ) : !snap ? (
        <HudPanel title="No data" accent="#ff7b7b" leading={<HudStatusLed color="#ff7b7b" />}>
          <div style={{ padding: 12, fontSize: 11 }}>
            Snapshot endpoint returned empty. Check backend logs for "network state poller starting" — if missing, wire ClickHouse in Settings → Connections.
          </div>
        </HudPanel>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <SourceHealthRow health={snap.source_health} />
          {overview && <KPIRow overview={overview} />}
          <TrendPanel trend={snap.trend} />
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(360px, 1fr))', gap: 12 }}>
            <TopSourcesPanel sources={snap.top_sources} />
            <SlicePanel slices={slices} tab={tab} />
          </div>
          <IncidentsPanel incidents={snap.open_incidents} />
          <LiveFaultsPanel faults={liveFaults} tab={tab} />
        </div>
      )}
    </div>
  );
}

/* ---- Tab switcher (All · 5G · 4G · FWA · Loop) ---- */
function TabSwitch({ tab, onChange }: { readonly tab: NetworkTab; readonly onChange: (t: NetworkTab) => void }) {
  return (
    <div style={{ display: 'inline-flex', gap: 4 }}>
      {(Object.keys(TAB_META) as NetworkTab[]).map((t) => {
        const active = tab === t;
        return (
          <button
            key={t}
            type="button"
            onClick={() => onChange(t)}
            title={`Filter to ${TAB_META[t].label} traffic`}
            style={{
              display: 'inline-flex', alignItems: 'center', gap: 5,
              padding: '4px 10px', fontSize: 10, fontFamily: 'inherit',
              textTransform: 'uppercase', letterSpacing: '0.08em',
              color: active ? '#0a0c12' : ACCENT,
              background: active ? ACCENT : 'transparent',
              border: `1px solid ${ACCENT}${active ? '' : '55'}`,
              borderRadius: 4, cursor: 'pointer',
            }}
          >
            {TAB_META[t].icon}
            {TAB_META[t].label}
          </button>
        );
      })}
    </div>
  );
}

/* ---- Source health chip row — operator-facing transparency on
   which upstream is up. Red chip = the panel below is empty for a
   real reason, not a bug. ---- */
function SourceHealthRow({ health }: { readonly health: readonly SourceHealth[] }) {
  if (!health || health.length === 0) return null;
  return (
    <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap', padding: '0 4px' }}>
      <span style={{ fontSize: 9, opacity: 0.5, textTransform: 'uppercase', letterSpacing: '0.08em' }}>data sources:</span>
      {health.map((h) => {
        const colour = h.status === 'ok' ? '#6ff2a0' : h.status === 'stale' ? '#ffaa00' : '#ff3355';
        return (
          <HudChip key={h.name} color={colour} title={h.error || `${h.latency_ms}ms`}>
            {h.name} · {h.status} · {h.latency_ms}ms
          </HudChip>
        );
      })}
    </div>
  );
}

/* ---- KPI tile row — the four big tiles below the strip ---- */
function KPIRow({ overview }: { readonly overview: Overview }) {
  return (
    <div style={{
      display: 'grid',
      gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
      gap: 8,
    }}>
      <KPITile
        label="Total Events 24h"
        value={fmtCount(overview.total_events_24h)}
        colour="#7cc6ff"
        tooltip="Total EPC procedures observed on default.cloududn_events in the last 24h."
        icon={<Activity size={16} />}
      />
      <KPITile
        label="Faults 24h"
        value={fmtCount(overview.faults_last_24h)}
        colour={SEVERITY_COLOURS.warning}
        tooltip="Procedures whose operation_result was non-success (excludes empty / unknown)."
        icon={<AlertTriangle size={16} />}
      />
      <KPITile
        label="Critical 24h"
        value={fmtCount(overview.critical_faults_24h)}
        colour={SEVERITY_COLOURS.critical}
        tooltip="Faults with procedure_delay_time > 5000ms — real degradation, not noise."
        icon={<AlertTriangle size={16} />}
      />
      <KPITile
        label="Breaching SLA"
        value={fmtCount(overview.slices_breaching_sla)}
        colour="#c488ff"
        tooltip="Procedures exceeding 10s round-trip — almost always a timed-out session."
        icon={<Clock size={16} />}
      />
    </div>
  );
}

function KPITile({ label, value, colour, tooltip, icon }: {
  readonly label: string;
  readonly value: string;
  readonly colour: string;
  readonly tooltip?: string;
  readonly icon?: React.ReactNode;
}) {
  return (
    <div
      title={tooltip}
      style={{
        padding: '14px 16px',
        background: `linear-gradient(135deg, ${colour}, ${colour}cc)`,
        borderRadius: 4,
        fontFamily: 'var(--font-mono, monospace)',
        minHeight: 92,
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'space-between',
        gap: 8,
      }}
    >
      <div style={{
        display: 'flex', alignItems: 'center', gap: 6,
        fontSize: 10, opacity: 0.85, color: '#fff',
        textTransform: 'capitalize', letterSpacing: '0.02em',
      }}>
        {icon}
        {label}
      </div>
      <div style={{
        fontSize: 30, lineHeight: 1.0,
        color: '#fff',
        fontFamily: 'var(--font-display, Orbitron, monospace)',
        textShadow: '0 1px 2px rgba(0,0,0,0.4)',
        fontWeight: 600,
      }}>
        {value}
      </div>
    </div>
  );
}

/* ---- 60-min fault trend (stacked area chart, SVG hand-rolled to
        avoid pulling in a chart lib for one panel) ---- */
function TrendPanel({ trend }: { readonly trend: readonly TrendBucket[] }) {
  return (
    <HudPanel
      title="Fault Trend · last 60 min"
      subtitle="severity-stacked, 1-min buckets"
      accent={ACCENT}
      leading={<HudStatusLed color={ACCENT} />}
      meta={<HudChip color={ACCENT}>{trend.length} buckets</HudChip>}
    >
      {trend.length === 0 ? (
        <div style={{ padding: 12, fontSize: 11, opacity: 0.7 }}>
          // no trend data yet — first poll has not completed.
        </div>
      ) : (
        <TrendChart trend={trend} />
      )}
    </HudPanel>
  );
}

function TrendChart({ trend }: { readonly trend: readonly TrendBucket[] }) {
  const w = 720, h = 140, pad = 8;
  const max = Math.max(1, ...trend.map((b) => b.info + b.warning + b.critical));
  const stepX = (w - 2 * pad) / Math.max(1, trend.length - 1);
  const yOf = (v: number) => h - pad - (v / max) * (h - 2 * pad);

  // Build cumulative paths for each severity layer.
  const buildLayer = (extract: (b: TrendBucket) => number, base: (b: TrendBucket) => number) => {
    const top = trend.map((b, i) => `${i === 0 ? 'M' : 'L'}${pad + i * stepX},${yOf(base(b) + extract(b))}`).join(' ');
    const bottom = trend.slice().reverse().map((b, i) => {
      const idx = trend.length - 1 - i;
      return `L${pad + idx * stepX},${yOf(base(b))}`;
    }).join(' ');
    return `${top} ${bottom} Z`;
  };

  const infoPath = buildLayer((b) => b.info, () => 0);
  const warnPath = buildLayer((b) => b.warning, (b) => b.info);
  const critPath = buildLayer((b) => b.critical, (b) => b.info + b.warning);

  return (
    <div style={{ padding: '6px 10px 10px' }}>
      <svg
        viewBox={`0 0 ${w} ${h}`}
        preserveAspectRatio="none"
        style={{ width: '100%', height: 140, display: 'block' }}
      >
        <path d={infoPath} fill={SEVERITY_COLOURS.info} fillOpacity={0.45} />
        <path d={warnPath} fill={SEVERITY_COLOURS.warning} fillOpacity={0.55} />
        <path d={critPath} fill={SEVERITY_COLOURS.critical} fillOpacity={0.7} />
      </svg>
      <div style={{
        display: 'flex', justifyContent: 'space-between',
        fontSize: 9, opacity: 0.55, fontFamily: 'var(--font-mono, monospace)',
        marginTop: 2,
      }}>
        <span>{trend[0]?.minute}</span>
        <span>peak: {fmtCount(max)} faults/min</span>
        <span>{trend[trend.length - 1]?.minute}</span>
      </div>
      <div style={{ display: 'flex', gap: 12, marginTop: 6, fontSize: 10, opacity: 0.8 }}>
        <LegendDot color={SEVERITY_COLOURS.info}     label="info" />
        <LegendDot color={SEVERITY_COLOURS.warning}  label="warning" />
        <LegendDot color={SEVERITY_COLOURS.critical} label="critical" />
      </div>
    </div>
  );
}

function LegendDot({ color, label }: { readonly color: string; readonly label: string }) {
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
      <span style={{ width: 8, height: 8, background: color, borderRadius: 2 }} />
      {label}
    </span>
  );
}

/* ---- Top fault sources (ne_id leaderboard) ---- */
function TopSourcesPanel({ sources }: { readonly sources: readonly SourceStats[] }) {
  return (
    <HudPanel
      title="Top Fault Sources · 24h"
      subtitle="ranked by fault count, top 10 ne_id"
      accent="#c488ff"
      leading={<HudStatusLed color="#c488ff" />}
      meta={<HudChip color="#c488ff">{sources.length}</HudChip>}
    >
      {sources.length === 0 ? (
        <div style={{ padding: 12, fontSize: 11, opacity: 0.7 }}>
          // no sources reporting faults right now.
        </div>
      ) : (
        <div style={{ padding: '0 8px 8px' }}>
          {sources.map((s) => (
            <div
              key={s.source}
              title={`${s.faults} faults / ${s.total} total · ${s.fault_rate_pct.toFixed(1)}% fault rate`}
              style={{
                display: 'grid',
                gridTemplateColumns: '1fr auto auto',
                gap: 10,
                padding: '5px 6px',
                borderBottom: '1px solid rgba(196,136,255,0.12)',
                fontSize: 11, fontFamily: 'var(--font-mono, monospace)',
              }}>
              <span style={{ color: '#c488ff', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {s.source}
              </span>
              <span style={{ opacity: 0.85 }}>{fmtCount(s.faults)} <span style={{ opacity: 0.5 }}>/ {fmtCount(s.total)}</span></span>
              <span style={{
                color: s.fault_rate_pct > 25 ? SEVERITY_COLOURS.critical
                     : s.fault_rate_pct > 5  ? SEVERITY_COLOURS.warning
                     :                          SEVERITY_COLOURS.info,
              }}>
                {s.fault_rate_pct.toFixed(1)}%
              </span>
            </div>
          ))}
        </div>
      )}
    </HudPanel>
  );
}

/* ---- Slice availability — (PLMN, ran_type) cross-tab ---- */
function SlicePanel({ slices, tab }: { readonly slices: readonly SliceStats[]; readonly tab: NetworkTab }) {
  return (
    <HudPanel
      title={`Service Availability · ${TAB_META[tab].label}`}
      subtitle="(PLMN × RAN) over 24h, success% + breach count"
      accent="#6ff2a0"
      leading={<HudStatusLed color="#6ff2a0" />}
      meta={<HudChip color="#6ff2a0">{slices.length} slice{slices.length === 1 ? '' : 's'}</HudChip>}
    >
      {slices.length === 0 ? (
        <div style={{ padding: 12, fontSize: 11, opacity: 0.7 }}>
          // no slices match this filter — try the All tab.
        </div>
      ) : (
        <div style={{ padding: '0 8px 8px' }}>
          {slices.map((s) => (
            <div
              key={`${s.plmn}::${s.ran_type}`}
              title={`${s.successes} ok / ${s.total} total · ${s.breaching} breaching SLA`}
              style={{
                display: 'grid',
                gridTemplateColumns: '90px 70px 1fr 60px',
                gap: 10,
                padding: '5px 6px',
                borderBottom: '1px solid rgba(111,242,160,0.12)',
                fontSize: 11, fontFamily: 'var(--font-mono, monospace)',
                alignItems: 'center',
              }}>
              <span style={{ color: '#6ff2a0' }}>{s.plmn}</span>
              <span style={{ opacity: 0.7 }}>{s.ran_type}</span>
              <div style={{
                height: 6, background: 'rgba(111,242,160,0.1)',
                borderRadius: 2, overflow: 'hidden',
                position: 'relative',
              }}>
                <div style={{
                  position: 'absolute', left: 0, top: 0, bottom: 0,
                  width: `${s.success_pct}%`,
                  background: s.success_pct > 99 ? SEVERITY_COLOURS.success
                             : s.success_pct > 95 ? SEVERITY_COLOURS.warning
                             : SEVERITY_COLOURS.critical,
                }} />
              </div>
              <span style={{
                textAlign: 'right',
                color: s.success_pct > 99 ? SEVERITY_COLOURS.success
                     : s.success_pct > 95 ? SEVERITY_COLOURS.warning
                     :                       SEVERITY_COLOURS.critical,
              }}>
                {s.success_pct.toFixed(2)}%
              </span>
            </div>
          ))}
        </div>
      )}
    </HudPanel>
  );
}

/* ---- Open incidents from the platforms monitor ---- */
function IncidentsPanel({ incidents }: { readonly incidents: readonly IncidentLite[] }) {
  return (
    <HudPanel
      title="Open Incidents"
      subtitle="from the platforms monitor — already cached, not a fresh poll"
      accent="#ffaa00"
      leading={<HudStatusLed color="#ffaa00" animate={incidents.length > 0} />}
      meta={<HudChip color="#ffaa00">{incidents.length}</HudChip>}
    >
      {incidents.length === 0 ? (
        <div style={{ padding: 12, fontSize: 11, opacity: 0.7, display: 'flex', alignItems: 'center', gap: 8 }}>
          <ShieldCheck size={14} color={SEVERITY_COLOURS.success} />
          no open incidents — quiet.
        </div>
      ) : (
        <div style={{ padding: '0 8px 8px' }}>
          {incidents.map((i) => (
            <div
              key={i.id}
              title={i.title}
              style={{
                display: 'grid',
                gridTemplateColumns: '90px 90px 1fr auto',
                gap: 10, padding: '5px 6px',
                borderBottom: '1px solid rgba(255,170,0,0.12)',
                fontSize: 11, fontFamily: 'var(--font-mono, monospace)',
              }}>
              <span style={{ color: severityColour(i.severity) }}>{i.severity}</span>
              <span style={{ opacity: 0.7 }}>{i.source}</span>
              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {i.title}
              </span>
              <span style={{ opacity: 0.5 }}>{relativeTime(i.opened_at)}</span>
            </div>
          ))}
        </div>
      )}
    </HudPanel>
  );
}

/* ---- Live fault feed — terminal-style strip at the bottom ---- */
function LiveFaultsPanel({ faults, tab }: { readonly faults: readonly FaultLite[]; readonly tab: NetworkTab }) {
  return (
    <HudPanel
      title={`Live Faults · ${TAB_META[tab].label}`}
      subtitle="last 50 non-success procedures · newest first"
      accent={ACCENT}
      leading={<HudStatusLed color={ACCENT} animate={faults.length > 0} />}
      meta={<HudChip color={ACCENT}>{faults.length}</HudChip>}
    >
      {faults.length === 0 ? (
        <div style={{ padding: 12, fontSize: 11, opacity: 0.7 }}>
          // nothing to show — either no faults match this filter or the live feed is empty.
        </div>
      ) : (
        <div style={{
          padding: '0 8px 8px', maxHeight: 360, overflowY: 'auto',
          fontFamily: 'var(--font-mono, monospace)', fontSize: 10.5,
        }}>
          {faults.map((f) => (
            <div
              key={f.id}
              title={f.detail}
              style={{
                display: 'grid',
                gridTemplateColumns: '70px 80px 130px 1fr',
                gap: 8, padding: '3px 4px',
                borderBottom: '1px dashed rgba(255,255,255,0.05)',
              }}>
              <span style={{ color: severityColour(f.severity) }}>{f.severity}</span>
              <span style={{ opacity: 0.6 }}>{shortTime(f.occurred_at)}</span>
              <span style={{ opacity: 0.85, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {f.source}
              </span>
              <span style={{ opacity: 0.85, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {f.title}
              </span>
            </div>
          ))}
        </div>
      )}
    </HudPanel>
  );
}

/* ---- Helpers ---- */

function fmtCount(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return '0';
  if (n < 1000) return String(n);
  if (n < 1_000_000) return `${(n / 1000).toFixed(1)}k`;
  if (n < 1_000_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  return `${(n / 1_000_000_000).toFixed(2)}B`;
}

function severityColour(sev: string): string {
  const s = sev.toLowerCase();
  if (s.includes('crit') || s === 'p1' || s === 'sev1') return SEVERITY_COLOURS.critical;
  if (s.includes('warn') || s === 'p2' || s === 'sev2') return SEVERITY_COLOURS.warning;
  return SEVERITY_COLOURS.info;
}

function shortTime(iso: string): string {
  if (!iso) return '';
  try {
    const d = new Date(iso);
    return d.toLocaleTimeString('en-ZA', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  } catch {
    return '';
  }
}

function relativeTime(iso: string): string {
  if (!iso) return '';
  try {
    const d = new Date(iso);
    const ageS = Math.max(0, (Date.now() - d.getTime()) / 1000);
    if (ageS < 60)    return `${Math.round(ageS)}s ago`;
    if (ageS < 3600)  return `${Math.round(ageS / 60)}m ago`;
    if (ageS < 86400) return `${Math.round(ageS / 3600)}h ago`;
    return `${Math.round(ageS / 86400)}d ago`;
  } catch {
    return '';
  }
}
