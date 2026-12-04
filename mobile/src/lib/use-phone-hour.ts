import { useEffect, useState } from 'react';
import { AppState } from 'react-native';
import { msUntilNextStage } from '@/lib/sky';

/**
 * The hour on the phone's clock, kept current while Home is open: it moves on
 * when the next part of the day starts (so the sky turns at dusk without
 * leaving the screen), and again whenever the app comes back to the front,
 * since timers sleep while the phone is in a pocket.
 */
export function usePhoneHour(): number {
  const [hour, setHour] = useState(() => new Date().getHours());

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const schedule = () => {
      clearTimeout(timer);
      const now = new Date();
      setHour(now.getHours());
      // A second late, so the clock is past the boundary when it fires.
      timer = setTimeout(schedule, msUntilNextStage(now) + 1000);
    };
    schedule();
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') schedule();
    });
    return () => {
      clearTimeout(timer);
      sub.remove();
    };
  }, []);

  return hour;
}
