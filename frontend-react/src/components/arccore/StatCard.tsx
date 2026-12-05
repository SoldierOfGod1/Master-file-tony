/* StatCard — the HUD's left-rail figure, ported from StatCard.dc.html.
 *
 * Corner marks are CSS pseudo-elements; the sparkline is an inline SVG
 * polyline rather than a chart library, which is both what the design
 * draws and about three orders of magnitude cheaper. */

import type { KpiEntry } from '../../types/api';
import { sparkPoints } from '../../lib/hud/format';
import styles from './arccore.module.css';

const TREND_CLASS: Record<KpiEntry['trend'], string> = {
  up: styles.trendUp,
  down: styles.trendDown,
  flat: styles.trendFlat,
};

const TREND_LABEL: Record<KpiEntry['trend'], string> = {
  up: '▲ TRENDING UP',
  down: '▼ TRENDING DOWN',
  flat: '— HOLDING',
};

export interface StatCardProps {
  readonly label: string;
  readonly prefix?: string;
  readonly value: string;
  readonly trend: KpiEntry['trend'] | undefined;
  /** Observed history for the sparkline; anything under 2 points is hidden. */
  readonly series: readonly number[];
}

export default function StatCard({ label, prefix = '', value, trend, series }: StatCardProps) {
  return (
    <div className={styles.card}>
      <div className={styles.cardLabel}>{label}</div>
      <div className={styles.cardFigure}>
        {prefix && <span className={styles.cardPrefix}>{prefix}</span>}
        <span className={styles.cardValue}>{value}</span>
      </div>
      <div className={styles.cardFoot}>
        <span className={`${styles.trend} ${trend ? TREND_CLASS[trend] : styles.trendFlat}`}>
          {trend ? TREND_LABEL[trend] : 'NO SIGNAL'}
        </span>
        {series.length > 1 && (
          <svg viewBox="0 0 90 24" width={90} height={24} className={styles.spark} aria-hidden="true">
            <polyline points={sparkPoints(series)} />
          </svg>
        )}
      </div>
    </div>
  );
}
