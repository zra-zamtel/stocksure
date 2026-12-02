import { describe, expect, it } from 'vitest';
import en from '../i18n/en.json';
import ny from '../i18n/ny.json';
import { PROFILES } from '../core/profiles';
import { STARTER_ITEMS } from '../core/starter-items';
import { productIcon } from './product-visual';

const bundles = [en, ny] as Record<string, string>[];

describe('starter item icons', () => {
  it('gives each shop at least 4 different icons across its starter items, in both languages', () => {
    for (const profile of PROFILES) {
      for (const strings of bundles) {
        const icons = new Set(
          STARTER_ITEMS[profile.id].map((item) => productIcon(item.category, strings[item.nameKey]))
        );
        expect(icons.size, profile.id).toBeGreaterThanOrEqual(4);
      }
    }
  });

  it('matches the same icon in English and Nyanja', () => {
    for (const profile of PROFILES) {
      for (const item of STARTER_ITEMS[profile.id]) {
        const [english, nyanja] = bundles.map((strings) => productIcon(item.category, strings[item.nameKey]));
        expect(nyanja, `${profile.id}.${item.id}`).toBe(english);
      }
    }
  });
});
