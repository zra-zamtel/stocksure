import { describe, expect, it } from 'vitest';
import en from '../i18n/en.json';
import ny from '../i18n/ny.json';
import { PROFILES } from './profiles';
import { STARTER_ITEMS, starterItemsFor } from './starter-items';

const strings = en as Record<string, string>;
const nyStrings = ny as Record<string, string>;

describe('starter items', () => {
  it('gives every profile about 12 items with unique ids', () => {
    for (const profile of PROFILES) {
      const items = STARTER_ITEMS[profile.id];
      expect(items.length, profile.id).toBeGreaterThanOrEqual(10);
      expect(items.length, profile.id).toBeLessThanOrEqual(12);
      expect(new Set(items.map((item) => item.id)).size, profile.id).toBe(items.length);
    }
  });

  it("uses only the profile's own categories and units", () => {
    for (const profile of PROFILES) {
      for (const item of STARTER_ITEMS[profile.id]) {
        expect(profile.categories, `${profile.id}.${item.id}`).toContain(item.category);
        expect(profile.units, `${profile.id}.${item.id}`).toContain(item.unit);
      }
    }
  });

  it('names every item in English and Nyanja, with no two alike in one shop', () => {
    for (const profile of PROFILES) {
      for (const bundle of [strings, nyStrings]) {
        const names = STARTER_ITEMS[profile.id].map((item) => bundle[item.nameKey]);
        for (const name of names) expect(name, profile.id).toBeTruthy();
        // Added items are matched by name, so two alike would tick together.
        expect(new Set(names.map((name) => name.toLowerCase())).size, profile.id).toBe(names.length);
      }
    }
  });

  it('falls back to the general list for an unknown profile', () => {
    expect(starterItemsFor('nope' as never)).toBe(STARTER_ITEMS.general);
  });
});
