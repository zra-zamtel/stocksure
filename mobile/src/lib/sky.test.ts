import { describe, expect, it } from 'vitest';
import { skyColors } from '@/theme/sky-colors';
import { changeFromYesterday, msUntilNextStage, SKY, skyStage, starField } from './sky';

type Rgba = [number, number, number, number];

function parse(colour: string): Rgba {
  if (colour.startsWith('#')) {
    return [1, 3, 5].map((i) => parseInt(colour.slice(i, i + 2), 16)).concat(1) as Rgba;
  }
  const [r, g, b, a] = colour.replace(/[^\d.,]/g, '').split(',').map(Number);
  return [r, g, b, a];
}

/** `top` drawn over the solid `under`. */
function over(top: string, under: [number, number, number]): [number, number, number] {
  const [r, g, b, a] = parse(top);
  return [r * a + under[0] * (1 - a), g * a + under[1] * (1 - a), b * a + under[2] * (1 - a)];
}

function luminance([r, g, b]: [number, number, number]): number {
  const channel = (v: number) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

function contrast(a: [number, number, number], b: [number, number, number]): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

describe('skyStage', () => {
  it('follows the shop day', () => {
    expect(skyStage(4)).toBe('night');
    expect(skyStage(5)).toBe('dawn');
    expect(skyStage(8)).toBe('day');
    expect(skyStage(15)).toBe('day');
    expect(skyStage(16)).toBe('dusk');
    expect(skyStage(19)).toBe('night');
    expect(skyStage(0)).toBe('night');
  });

  it('keeps every text colour readable on every sky, chip included', () => {
    for (const look of Object.values(SKY)) {
      for (const stop of [look.from, look.to]) {
        const sky = parse(stop).slice(0, 3) as [number, number, number];
        const chip = over(skyColors.chipOnSky, sky);
        for (const background of [sky, chip]) {
          for (const text of [skyColors.onSky, skyColors.onSkyMuted, skyColors.upOnSky]) {
            expect(contrast(over(text, background), background), `${text} on ${stop}`).toBeGreaterThanOrEqual(4.5);
          }
        }
      }
    }
  });
});

describe('msUntilNextStage', () => {
  const minutes = (ms: number) => ms / 60_000;
  it('counts to the next change on the phone clock', () => {
    expect(minutes(msUntilNextStage(new Date(2026, 11, 4, 15, 30)))).toBe(30);
    expect(minutes(msUntilNextStage(new Date(2026, 11, 4, 11, 30)))).toBe(30);
    expect(minutes(msUntilNextStage(new Date(2026, 11, 4, 16, 30)))).toBe(30);
    expect(minutes(msUntilNextStage(new Date(2026, 11, 4, 7, 0)))).toBe(60);
    expect(minutes(msUntilNextStage(new Date(2026, 11, 4, 4, 59)))).toBe(1);
  });

  it('carries past midnight to dawn', () => {
    expect(minutes(msUntilNextStage(new Date(2026, 11, 4, 22, 0)))).toBe(7 * 60);
    expect(minutes(msUntilNextStage(new Date(2026, 11, 31, 23, 0)))).toBe(6 * 60);
  });
});

describe('changeFromYesterday', () => {
  it('rounds to whole percent', () => {
    expect(changeFromYesterday(11200, 10000)).toBe(12);
    expect(changeFromYesterday(5000, 10000)).toBe(-50);
  });

  it('has nothing to say without sales yesterday', () => {
    expect(changeFromYesterday(5000, 0)).toBeNull();
  });
});

describe('starField', () => {
  it('is the same every time', () => {
    expect(starField(5)).toEqual(starField(5));
    expect(starField(5)).toHaveLength(5);
  });
});
