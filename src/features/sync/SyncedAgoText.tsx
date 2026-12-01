import { memo, useEffect, useState } from 'react';

export interface SyncedAgoTextProps {
  lastSyncedAt: string | null;
  className?: string;
  'data-testid'?: string;
}

function formatRelativeSynced(iso: string | null, nowMs: number): string {
  if (!iso) return 'Never synced';
  const parsedMs = Date.parse(iso);
  if (Number.isNaN(parsedMs)) return 'Synced recently';

  const diffSec = Math.max(0, Math.floor((nowMs - parsedMs) / 1000));
  if (diffSec < 60) return 'Synced just now';

  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `Synced ${diffMin} min ago`;

  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `Synced ${diffHr} hr ago`;

  return new Date(parsedMs).toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
  });
}

/**
 * Isolated 60-second relative-time ticker ("Synced x min ago") so periodic
 * updates never re-render parent pages or entry lists.
 */
export const SyncedAgoText = memo(function SyncedAgoText({
  lastSyncedAt,
  className,
  'data-testid': testId,
}: SyncedAgoTextProps) {
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    if (!lastSyncedAt) return;
    const tick = () => setNowMs(Date.now());
    let intervalId: number | null = null;
    const msToNextMinute = 60_000 - (Date.now() % 60_000);
    const timeoutId = window.setTimeout(() => {
      tick();
      intervalId = window.setInterval(tick, 60_000);
    }, msToNextMinute);
    const onVis = () => {
      if (document.visibilityState === 'visible') tick();
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      window.clearTimeout(timeoutId);
      if (intervalId !== null) window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [lastSyncedAt]);

  return (
    <span data-testid={testId} className={className}>
      {formatRelativeSynced(lastSyncedAt, nowMs)}
    </span>
  );
});
