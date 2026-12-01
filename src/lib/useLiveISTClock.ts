import { useEffect, useState } from 'react';
import {
  currentMonthKeyIST,
  daysAgoIST,
  formatTodayIST,
  greetingIST,
  todayIST,
  yesterdayIST,
} from './dates';

export interface LiveISTClock {
  today: string;
  yesterday: string;
  currentMonth: string;
  greeting: string;
  todayDisplay: string;
  cutoff30Days: string;
}

function readClockSnapshot(): LiveISTClock {
  const now = new Date();
  return {
    today: todayIST(now),
    yesterday: yesterdayIST(now),
    currentMonth: currentMonthKeyIST(now),
    greeting: greetingIST(now),
    todayDisplay: formatTodayIST(now),
    cutoff30Days: daysAgoIST(30, now),
  };
}

/**
 * Computes IST date/month/greeting synchronously on first render (zero flash),
 * then checks once per minute and on `visibilitychange` so long-lived tabs stay
 * accurate across midnight, new month, and morning/afternoon/evening boundaries.
 * Only triggers a re-render when a visible boundary actually changes.
 */
export function useLiveISTClock(): LiveISTClock {
  const [clock, setClock] = useState<LiveISTClock>(() => readClockSnapshot());

  useEffect(() => {
    const syncClock = () => {
      const next = readClockSnapshot();
      setClock((prev) =>
        prev.today === next.today &&
        prev.currentMonth === next.currentMonth &&
        prev.greeting === next.greeting
          ? prev
          : next
      );
    };

    let intervalId: number | null = null;
    const msToNextMinute = 60_000 - (Date.now() % 60_000);
    const boundaryTimeoutId = window.setTimeout(() => {
      syncClock();
      intervalId = window.setInterval(syncClock, 60_000);
    }, msToNextMinute);

    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        syncClock();
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);

    return () => {
      window.clearTimeout(boundaryTimeoutId);
      if (intervalId !== null) window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, []);

  return clock;
}
