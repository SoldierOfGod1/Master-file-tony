/* DiagnosticsRail — the HUD's right-rail bars plus the uptime readout. */

import { uptimeClock } from '../../lib/hud/format';
import styles from './arccore.module.css';

export interface Diagnostic {
  readonly name: string;
  /** 0..100. */
  readonly pct: number;
  /** What to print on the right of the label, e.g. "34%" or "12". */
  readonly readout: string;
  /** Renders in amber — used where a high bar is bad news, like error rate. */
  readonly warn?: boolean;
}

export interface DiagnosticsRailProps {
  readonly items: readonly Diagnostic[];
  /** Seconds. Rendered as HHH:MM:SS without wrapping at 24h. */
  readonly uptimeSeconds: number | null;
}

export default function DiagnosticsRail({ items, uptimeSeconds }: DiagnosticsRailProps) {
  return (
    <>
      <div className={styles.panelLabel}>DIAGNOSTICS</div>

      <div className={styles.metrics}>
        {items.map((item) => (
          <div key={item.name}>
            <div className={styles.metricHead}>
              <span>{item.name}</span>
              <span className={styles.metricVal}>{item.readout}</span>
            </div>
            <div className={styles.metricTrack}>
              <div
                className={`${styles.metricFill} ${item.warn ? styles.metricFillWarn : ''}`}
                // Guard NaN as well as range: an invalid width silently
                // produces no style at all rather than a zero-length bar.
                style={{ width: `${Number.isFinite(item.pct) ? Math.max(0, Math.min(100, item.pct)) : 0}%` }}
              />
            </div>
          </div>
        ))}
      </div>

      <div className={styles.uptime}>
        <span>UPTIME</span>
        <span className={styles.uptimeVal}>
          {uptimeSeconds == null ? '--:--:--' : uptimeClock(uptimeSeconds)}
        </span>
      </div>
    </>
  );
}
