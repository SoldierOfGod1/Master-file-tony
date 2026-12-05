/* ============================================================
   ArcCorePage — the command centre's landing screen.
   Ported from the ARC CORE design (Soldier Of God.dc.html).

   This route renders OUTSIDE AppLayout: the design is a full-bleed
   composition with its own wordmark and its own clock, so the sidebar
   and Header would duplicate both. Esc, or the chip bottom-left, enters
   the app shell at /overview.
   ============================================================ */

import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useCommandCentre } from '../context/CommandCentreContext';
import type { KpiEntry } from '../types/api';
import { useAudioEngine } from '../hooks/useAudioEngine';
import { useHudCanvas } from '../hooks/useHudCanvas';
import { useSeries } from '../hooks/useSeries';
import StatCard from '../components/arccore/StatCard';
import DiagnosticsRail, { type Diagnostic } from '../components/arccore/DiagnosticsRail';
import { clockColon, dateShort, utcOffset, compact, clamp } from '../lib/hud/format';
import styles from '../components/arccore/arccore.module.css';

/** Sensible ceilings for KPIs the backend does not give a usable `max`. */
const FALLBACK_MAX = { activeAgents: 12, tasksInFlight: 25 } as const;

/**
 * Turn a KPI into a 0..100 bar width.
 *
 * The backend sends `max: 0` for activeAgents when nothing is registered,
 * and `??` does not fall back on 0 — so the obvious `entry.max ?? FALLBACK`
 * divides by zero and yields NaN, which reaches the DOM as `width: NaN%`.
 * Any non-positive max is treated as absent.
 */
function barPct(entry: KpiEntry, fallbackMax: number): number {
  const max = entry.max && entry.max > 0 ? entry.max : fallbackMax;
  const pct = (entry.value / max) * 100;
  return Number.isFinite(pct) ? pct : 0;
}

const GATEWAY_PCT: Record<string, number> = {
  connected: 100,
  connecting: 50,
  disconnected: 0,
};

export default function ArcCorePage() {
  const { state } = useCommandCentre();
  const { kpis, gatewayStatus } = state;
  const navigate = useNavigate();

  const stageRef = useRef<HTMLDivElement>(null);
  const orbRef = useRef<HTMLCanvasElement>(null);
  const waveRef = useRef<HTMLCanvasElement>(null);

  const audio = useAudioEngine('/api/v1/voice/speak');
  useHudCanvas(stageRef, orbRef, waveRef, audio.engine);

  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(id);
  }, []);

  // Esc drops into the app shell. The chip bottom-left does the same for
  // anyone who never finds the key.
  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') navigate('/overview');
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [navigate]);

  const tokenSeries = useSeries(kpis?.tokensToday.value);
  const costSeries = useSeries(kpis?.costToday.value);

  const errorRate = kpis?.errorRate.value ?? 0;
  // The design's PWR readout, bound to something real: headroom left
  // after the last hour's error rate.
  const power = kpis ? Math.round(clamp(100 - errorRate, 0, 100)) : null;

  const diagnostics: readonly Diagnostic[] = kpis
    ? [
        {
          name: 'ACTIVE AGENTS',
          pct: barPct(kpis.activeAgents, FALLBACK_MAX.activeAgents),
          readout: String(kpis.activeAgents.value),
        },
        {
          name: 'TASKS IN FLIGHT',
          pct: barPct(kpis.tasksInFlight, FALLBACK_MAX.tasksInFlight),
          readout: String(kpis.tasksInFlight.value),
        },
        {
          name: 'ERROR RATE',
          pct: errorRate,
          readout: `${errorRate.toFixed(2)}%`,
          warn: errorRate > 5,
        },
        {
          name: 'GATEWAY',
          pct: GATEWAY_PCT[gatewayStatus] ?? 0,
          readout: gatewayStatus.toUpperCase(),
        },
      ]
    : [];

  const online = gatewayStatus === 'connected';

  return (
    <>
      <div ref={stageRef} className={styles.stage}>
        <div className={styles.grid} aria-hidden="true" />
        <div className={styles.scan} aria-hidden="true" />

        <header className={styles.top}>
          <div className={styles.brand}>
            <div className={styles.brandline}>
              <span className={`${styles.dot} ${online ? '' : styles.dotOffline}`} aria-hidden="true" />
              <span className={styles.wordmark}>SOLDIER OF GOD</span>
            </div>
            <span className={styles.substatus}>
              SYS.INTERFACE // {gatewayStatus.toUpperCase()}
            </span>
          </div>
          <div className={styles.time}>
            <span className={styles.clock}>{clockColon(now)}</span>
            <span className={styles.date}>{dateShort(now)}</span>
            <span className={styles.zone}>{utcOffset(now)} · GRID SYNC</span>
          </div>
        </header>

        <div className={styles.left}>
          <StatCard
            label="TOKENS TODAY"
            value={kpis ? compact(kpis.tokensToday.value) : '--'}
            trend={kpis?.tokensToday.trend}
            series={tokenSeries}
          />
          <StatCard
            label="COST TODAY"
            prefix="R"
            value={kpis ? kpis.costToday.value.toFixed(2) : '--'}
            trend={kpis?.costToday.trend}
            series={costSeries}
          />
        </div>

        <aside className={styles.right}>
          <DiagnosticsRail items={diagnostics} uptimeSeconds={kpis?.uptime.value ?? null} />
        </aside>

        <div className={styles.core}>
          <div className={`${styles.ring} ${styles.ring1}`} aria-hidden="true" />
          <div className={`${styles.ring} ${styles.ring2}`} aria-hidden="true" />
          <div className={`${styles.ring} ${styles.ring3}`} aria-hidden="true" />
          <div className={`${styles.sat} ${styles.sat1}`} aria-hidden="true" />
          <div className={`${styles.sat} ${styles.sat2}`} aria-hidden="true" />
          <canvas ref={orbRef} className={styles.orb} aria-hidden="true" />
          <div className={styles.coreLabel}>
            <div className={styles.coreTitle}>ARC CORE</div>
            <div className={styles.corePower}>{power == null ? '--' : `${power}%`} PWR</div>
          </div>
        </div>

        <footer className={styles.bottom}>
          <div className={styles.waveHead}>
            <span>AUDIO.STREAM // {audio.voiceMode === 'estimated' ? 'ESTIMATED' : audio.source === 'idle' ? 'IDLE' : 'ACTIVE'}</span>
            <span>48kHz · {audio.status}</span>
          </div>
          <canvas ref={waveRef} className={styles.wave} aria-hidden="true" />
        </footer>
      </div>

      <Link to="/overview" className={styles.enter}>ENTER CONSOLE · ESC</Link>

      <div className={styles.console}>
        <button
          type="button"
          className={styles.consoleBtn}
          aria-pressed={audio.source === 'mic'}
          onClick={() => { void audio.useMicrophone(); }}
        >
          MIC
        </button>
        <button
          type="button"
          className={styles.consoleBtn}
          aria-pressed={audio.source === 'system'}
          onClick={() => { void audio.useSystemAudio(); }}
        >
          SYSTEM
        </button>
        <button
          type="button"
          className={styles.consoleBtn}
          onClick={() => { void audio.speak('All systems online. What are we building today?'); }}
        >
          SPEAK
        </button>
        <button
          type="button"
          className={styles.consoleBtn}
          aria-pressed={audio.source === 'idle'}
          onClick={audio.useIdle}
        >
          IDLE
        </button>
        <div className={styles.consoleSep} aria-hidden="true" />
        <span className={styles.consoleStatus}>{audio.status}</span>
      </div>

      {/* TTS clips play through this so the AnalyserNode can see them. */}
      <audio ref={audio.audioRef} crossOrigin="anonymous" playsInline hidden />
    </>
  );
}
