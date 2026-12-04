// The Home sky follows the time of day, the same in light and dark mode.
// Every text colour on it stays at least 4.5:1 on both gradient stops and on
// the chip (lib/sky.test.ts).
export const skyColors = {
  dawn: { from: '#3B2A6B', to: '#9A4560', orb: '#FFD9A0', glow: '#FFB88A' },
  day: { from: '#0A3D91', to: '#165EB8', orb: '#FFE27A', glow: '#FFD66B' },
  dusk: { from: '#2A2366', to: '#9C3E28', orb: '#FFC58A', glow: '#FF8A5B' },
  night: { from: '#070F2B', to: '#1B2A5C', orb: '#F4F7FF', glow: '#CFE0FF' },
  onSky: '#FFFFFF',
  onSkyMuted: 'rgba(255, 255, 255, 0.86)',
  // Profit and "up on yesterday" on the sky.
  upOnSky: '#B9F5CF',
  // A shaded chip on the sky, behind the change from yesterday.
  chipOnSky: 'rgba(0, 0, 0, 0.2)',
  // The card's edge.
  edgeOnSky: 'rgba(255, 255, 255, 0.16)',
} as const;
