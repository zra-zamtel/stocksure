/** Time of day, in the phone's own clock: dawn 5-8, day 8-16, dusk 16-19, night 19-5. */
export type SkyStage = 'dawn' | 'day' | 'dusk' | 'night';

export function skyStage(date: Date): SkyStage {
  const hour = date.getHours();
  if (hour >= 5 && hour < 8) return 'dawn';
  if (hour >= 8 && hour < 16) return 'day';
  if (hour >= 16 && hour < 19) return 'dusk';
  return 'night';
}
