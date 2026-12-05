import { useSyncExternalStore } from 'react';
import { Appearance } from 'react-native';
import Storage from 'expo-sqlite/kv-store';

// Design tokens. Screens must reference these, never raw hex or pixel values.
//
// Light and dark are designed together (warm charcoal, never pure black or an
// inverted light theme). Every text pair is checked for 4.5:1. `colors` and
// `chart` always answer for the active theme; module-level style sheets are
// wrapped in `themed()` so they are rebuilt for it.

const light = {
  // Brand: deep blue, clean white and fresh green on a cool, pale page.
  bg: '#F8F6F1', // warm white page
  surface: '#FFFEFB', // cards a shade lighter than the page
  surfaceAlt: '#EFEBE3',
  border: '#E4DED2',
  text: '#0F1B2D', // ink
  textMuted: '#5B6B80', // 5.2:1 on white
  primary: '#1F5FE0', // blue for fills (white text on it is 5.6:1)
  primaryInk: '#1A4FC0', // blue for text and icons on white (7.0:1)
  primarySoft: '#E6EEFD',
  primaryText: '#FFFFFF',
  charcoal: '#0F1B2D',
  sand: '#E4DED2',
  // Status roles, the same everywhere: green = healthy (stock fine, tax put
  // aside), amber = waiting on you (a day to close, a question), red =
  // a problem (low or out of stock, cash below zero, a sync error).
  danger: '#C0392B', // 5.3:1 on white
  dangerSoft: '#FCE9E6',
  warning: '#8A5A00', // amber ink for text; for a badge use warningFill
  warningSoft: '#FFF4DA',
  // A solid amber badge, with ink on it (9.0:1).
  warningFill: '#F2B33D',
  onWarningFill: '#0F1B2D',
  success: '#0F7A52', // green, 5.4:1 on white
  successSoft: '#E2F4EC',
  info: '#0B4A8F',
  infoSoft: '#E7F0FB',
  // The one deep surface: the card that answers "how is today going?".
  ink: '#0E2C5E',
  onInk: '#FFFFFF',
  onInkMuted: '#B8C7E0', // 8.6:1 on ink
  inkLine: '#27457D',
  successOnInk: '#6FE0A8',
  blueOnInk: '#9CC0FF',
  // Android press ripple, a faint ink so it reads on white and on the page.
  ripple: 'rgba(15, 27, 45, 0.08)',
  // A red button's fill; `danger` is tuned for text and icons.
  dangerFill: '#B3261E',
  // The opposite of the page, for a selected segment or chip: a fill and the
  // text on it. `charcoal` is brand ink (it flips), so never put text on it.
  inverse: '#0F1B2D',
  onInverse: '#FFFFFF',
  // Dims the page behind a sheet.
  scrim: 'rgba(10, 15, 22, 0.45)',
  // A pale disc behind an icon on a blue fill.
  onPrimaryTint: 'rgba(255, 255, 255, 0.18)',
};

export type Palette = { [K in keyof typeof light]: string };

const dark: Palette = {
  // Deep navy page, cards a step lighter, the border a dim blue rule.
  bg: '#0A0F16',
  surface: '#121A26',
  surfaceAlt: '#1A2433',
  border: '#25324A',
  text: '#EAF0F8',
  textMuted: '#9AA9BF', // 6.9:1 on surface
  primary: '#2A63F5', // fills; white on it is 5.0:1
  primaryInk: '#8FB1FF', // blue text and icons, 8.0:1 on surface
  primarySoft: '#16264A',
  primaryText: '#FFFFFF',
  charcoal: '#EAF0F8', // the brand ink flips to light so the mark still reads
  sand: '#25324A',
  danger: '#FF8F7F',
  dangerSoft: '#3A1D1A',
  warning: '#F0C063',
  warningSoft: '#33280F',
  warningFill: '#F0B429',
  onWarningFill: '#0A0F16',
  success: '#5FD4A6',
  successSoft: '#123026',
  info: '#94BCF2',
  infoSoft: '#172536',
  // The deep card stays the strongest surface by lifting it, not sinking it.
  ink: '#142748',
  onInk: '#FFFFFF',
  onInkMuted: '#B8C7E0',
  inkLine: '#27457D',
  successOnInk: '#6FE0A8',
  blueOnInk: '#9CC0FF',
  ripple: 'rgba(255, 255, 255, 0.10)',
  dangerFill: '#D93A33', // white on it is 4.6:1
  inverse: '#EAF0F8',
  onInverse: '#0A0F16', // 16:1 on inverse
  scrim: 'rgba(0, 0, 0, 0.6)',
  onPrimaryTint: 'rgba(255, 255, 255, 0.18)',
};

type ChartTokens = {
  accent: string;
  muted: string;
  grid: string;
  axis: string;
  series: readonly string[];
  seriesInk: readonly string[];
};

// Chart colours, checked with the dataviz palette validator against the card
// surface. Categorical slots are handed out in this fixed order, never cycled;
// the lighter blue is the "everything else" step beside the highlighted bar.
const chartLight: ChartTokens = {
  accent: '#1F5FE0',
  muted: '#6DA7EC',
  grid: '#ECE7DC',
  axis: '#D3CBBB',
  series: ['#1F5FE0', '#EB6834', '#1BAF7A', '#EDA100', '#E87BA4'],
  /** Ink for a label printed inside a series fill, by slot. */
  seriesInk: ['#FFFFFF', '#FFFFFF', '#FFFFFF', '#0F1B2D', '#FFFFFF'],
};

const chartDark: ChartTokens = {
  accent: '#4F82FF',
  muted: '#3F5F99',
  grid: '#222D3F',
  axis: '#3B4960',
  series: ['#4F82FF', '#F07A4A', '#2FC28B', '#F0B429', '#EE8FB3'],
  seriesInk: ['#0A0F16', '#0F1B2D', '#0F1B2D', '#0F1B2D', '#0F1B2D'],
};

/**
 * Tints for a product with no photo yet. Muted and kept apart from the status
 * colours (blue = act, green = fine, amber = check, red = problem), so a
 * product tile never reads as a warning. The icon on each is at least 4.5:1.
 */
export type TileTint = { bg: string; fg: string };

const tilesLight: readonly TileTint[] = [
  { bg: '#F1DCCB', fg: '#7A3E1D' }, // clay
  { bg: '#D3E8E3', fg: '#1F5C52' }, // teal
  { bg: '#E5DAED', fg: '#5B3473' }, // plum
  { bg: '#E2E5C8', fg: '#4A5214' }, // olive
  { bg: '#D6E3F3', fg: '#244A7A' }, // sky
  { bg: '#EEE2C3', fg: '#664F12' }, // sand
];

const tilesDark: readonly TileTint[] = [
  { bg: '#3A2A20', fg: '#F0B999' },
  { bg: '#1E3531', fg: '#8FD3C4' },
  { bg: '#33263B', fg: '#D3B2E6' },
  { bg: '#2F3220', fg: '#C9D18A' },
  { bg: '#1F2C3D', fg: '#9DBDE6' },
  { bg: '#3A321D', fg: '#E3C982' },
];

export type ThemePreference = 'system' | 'light' | 'dark';
export type Scheme = 'light' | 'dark';

const PREFERENCE_KEY = 'stocksure.theme';

function readPreference(): ThemePreference {
  try {
    const value = Storage.getItemSync(PREFERENCE_KEY);
    return value === 'light' || value === 'dark' || value === 'system' ? value : 'light';
  } catch {
    return 'light';
  }
}

let preference: ThemePreference = readPreference();
let scheme: Scheme = resolveScheme();
const listeners = new Set<(next: Scheme) => void>();

function resolveScheme(): Scheme {
  if (preference !== 'system') return preference;
  try {
    return Appearance.getColorScheme() === 'dark' ? 'dark' : 'light';
  } catch {
    return 'light';
  }
}

function applyScheme() {
  const next = resolveScheme();
  if (next === scheme) return;
  scheme = next;
  listeners.forEach((listener) => listener(next));
}

try {
  Appearance.addChangeListener(() => {
    if (preference === 'system') applyScheme();
  });
} catch {
  // No Appearance (tests): the theme stays light.
}

export function currentScheme(): Scheme {
  return scheme;
}

export function themePreference(): ThemePreference {
  return preference;
}

/** Saves the owner's choice and switches the whole app to it. */
export function setThemePreference(next: ThemePreference) {
  preference = next;
  try {
    Storage.setItemSync(PREFERENCE_KEY, next);
  } catch {
    // The choice still applies for this run.
  }
  applyScheme();
}

export function subscribeScheme(listener: (next: Scheme) => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** The active scheme, re-rendering when it changes. */
export function useScheme(): Scheme {
  return useSyncExternalStore(subscribeScheme, currentScheme, currentScheme);
}

const palettes: Record<Scheme, Palette> = { light, dark };
const charts: Record<Scheme, ChartTokens> = { light: chartLight, dark: chartDark };

/** The active palette. Read at render (or inside `themed`), never cached. */
export const colors: Palette = new Proxy({} as Palette, {
  get: (_target, key) => palettes[scheme][key as keyof Palette],
});

export const chart: ChartTokens = new Proxy({} as ChartTokens, {
  get: (_target, key) => charts[scheme][key as keyof ChartTokens],
});

/** Product tile tints for the active theme. */
export function tileTints(): readonly TileTint[] {
  return scheme === 'dark' ? tilesDark : tilesLight;
}

/**
 * Builds an object (usually a style sheet) once per theme from a factory that
 * reads `colors`, and answers for the active theme. Wrap every module-level
 * `StyleSheet.create` that uses colours: `themed(() => StyleSheet.create({...}))`.
 */
export function themed<T extends object>(factory: () => T): T {
  const cache: Partial<Record<Scheme, T>> = {};
  const current = () => (cache[scheme] ??= factory());
  return new Proxy({} as T, {
    get: (_target, key) => current()[key as keyof T],
    has: (_target, key) => key in current(),
    ownKeys: () => Reflect.ownKeys(current()),
    getOwnPropertyDescriptor: (_target, key) => Object.getOwnPropertyDescriptor(current(), key),
  });
}


// Swiss-style depth: one soft, low shadow for raised cards; nothing floats higher.
export const elevation = {
  card: {
    shadowColor: '#0F1B2D',
    shadowOpacity: 0.06,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 2 },
    elevation: 1,
  },
  raised: {
    shadowColor: '#0F1B2D',
    shadowOpacity: 0.12,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 6 },
    elevation: 4,
  },
} as const;

// The Home sky's own palette, kept framework-free so its contrast is tested.
export { skyColors } from './sky-colors';

export const iconSize = { sm: 16, md: 20, lg: 24, xl: 32 } as const;

// Space Grotesk is the brand face: titles and money. Body text stays on the
// system font, which is already tuned for small Android screens.
export const fonts = {
  display: 'SpaceGrotesk_700Bold',
} as const;



export const spacing = {
  xxs: 2,
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 24,
  xxl: 32,
} as const;

export const layout = {
  /**
   * Empty space under the last item of a scrolling screen, past the floating
   * footer button and the tab bar, so the last row always clears the fade
   * above them. With a footer the screen keeps at least `footerClear` of room
   * above the tab bar.
   */
  scrollTail: spacing.xxl + spacing.lg,
  footerClear: 88,
} as const;

export const radii = {
  sm: 6,
  md: 10,
  lg: 16,
  xl: 22,
  pill: 999,
} as const;

export const typeScale = {
  /** Money on a hero card: the one number the eye should land on. */
  money: 44,
  display: 28,
  title: 22,
  heading: 18,
  body: 16,
  label: 13,
  caption: 12,
} as const;

// Minimum touch target for a counter used one-handed on a cheap Android phone.
export const touch = {
  minHeight: 48,
  minWidth: 48,
  /** The picture-first screens: big enough for a thumb at a busy counter. */
  big: 56,
} as const;
