/* useSeries — a rolling window of the values a KPI has actually taken.
 *
 * The KPI endpoint returns a point-in-time figure with a trend flag, not
 * a history, so there is nothing to draw a sparkline from. Rather than
 * inventing a shape, this records what the page has genuinely observed
 * since it loaded. Until two readings exist the caller hides the spark
 * instead of drawing a straight line that implies data it does not have. */

import { useEffect, useRef, useState } from 'react';

const DEFAULT_LENGTH = 10;

export function useSeries(value: number | undefined, length = DEFAULT_LENGTH): number[] {
  const [series, setSeries] = useState<number[]>([]);
  const lastRef = useRef<number | undefined>(undefined);

  useEffect(() => {
    if (value == null || !Number.isFinite(value)) return;
    // Only record genuine changes; the KPI poll repeats the same figure
    // between updates and a flat run of duplicates is not a trend.
    if (lastRef.current === value) return;
    lastRef.current = value;
    setSeries((prev) => [...prev, value].slice(-length));
  }, [value, length]);

  return series;
}
