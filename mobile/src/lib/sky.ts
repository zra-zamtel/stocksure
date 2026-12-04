import type { AndroidSymbol } from 'expo-symbols';
import { skyColors } from '@/theme/sky-colors';

export type SkyStage = 'dawn' | 'day' | 'dusk' | 'night';

/** Which part of the day it is, used to colour the Home sky. */
export function skyStage(hour: number): SkyStage {
  if (hour >= 5 && hour < 8) return 'dawn';
  if (hour >= 8 && hour < 16) return 'day';
  if (hour >= 16 && hour < 19) return 'dusk';
  return 'night';
}

export interface SkyLook {
  /** Top-left to bottom-right. White text stays at least 4.5:1 on both stops. */
  from: string;
  to: string;
  orb: string;
  glow: string;
  icon: AndroidSymbol;
  clouds: boolean;
  stars: boolean;
}

export const SKY: Record<SkyStage, SkyLook> = {
  dawn: { ...skyColors.dawn, icon: 'wb_twilight', clouds: true, stars: false },
  day: { ...skyColors.day, icon: 'sunny', clouds: true, stars: false },
  dusk: { ...skyColors.dusk, icon: 'wb_twilight', clouds: false, stars: true },
  night: { ...skyColors.night, icon: 'bedtime', clouds: false, stars: true },
};

/** The hours (on the phone's clock) where the sky or greeting changes. */
const STAGE_STARTS = [5, 8, 12, 16, 17, 19];

/** Milliseconds from `now` until the phone's clock reaches the next part of the day. */
export function msUntilNextStage(now: Date): number {
  const next = new Date(now);
  const hour = STAGE_STARTS.find((start) => start > now.getHours());
  if (hour === undefined) next.setDate(next.getDate() + 1);
  next.setHours(hour ?? STAGE_STARTS[0], 0, 0, 0);
  return next.getTime() - now.getTime();
}

/** Whole-percent change from yesterday, or null when yesterday had no sales to compare with. */
export function changeFromYesterday(today: number, yesterday: number): number | null {
  if (yesterday <= 0) return null;
  return Math.round(((today - yesterday) / yesterday) * 100);
}

/** A fixed star field (x%, y%, size, delay ms, length ms), so the sky looks the same each visit. */
export function starField(count: number, seed = 7): [number, number, number, number, number][] {
  let s = seed;
  const rnd = () => {
    s = (s * 9301 + 49297) % 233280;
    return s / 233280;
  };
  return Array.from({ length: count }, () => [
    Math.round(rnd() * 100),
    Math.round(rnd() * 70),
    rnd() < 0.2 ? 2.6 : rnd() < 0.55 ? 1.8 : 1.2,
    Math.round(rnd() * 4000),
    2400 + Math.round(rnd() * 2800),
  ]);
}
