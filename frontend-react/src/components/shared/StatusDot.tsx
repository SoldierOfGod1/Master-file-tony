import type { CSSProperties } from 'react';

type StatusType = 'online' | 'offline' | 'idle' | 'active' | 'warning' | 'error';

interface StatusDotProps {
  readonly status: StatusType;
}

const baseStyle: CSSProperties = {
  display: 'inline-block',
  width: 8,
  height: 8,
  borderRadius: '50%',
  flexShrink: 0,
};

function statusColor(status: StatusType): string {
  if (status === 'warning') return 'var(--status-warn)';
  if (status === 'error') return 'var(--status-bad)';
  return 'var(--status-quiet)';
}

export default function StatusDot({ status }: StatusDotProps) {
  return (
    <span
      role="status"
      aria-label={status}
      style={{ ...baseStyle, background: statusColor(status) }}
    />
  );
}
