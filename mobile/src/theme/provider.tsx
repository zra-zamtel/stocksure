import Storage from 'expo-sqlite/kv-store';
import { Appearance, Platform } from 'react-native';
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';

export type ThemeMode = 'light' | 'dark';
type ThemeValue = { theme: ThemeMode; setTheme: (theme: ThemeMode) => void };
const THEME_KEY = 'stocksure.theme';
let savedTheme: string | null = null;
try {
  savedTheme = Storage.getItemSync(THEME_KEY);
} catch {
  // A storage failure falls back to the default light theme.
}
const initialTheme: ThemeMode = savedTheme === 'dark' ? 'dark' : 'light';

function applyNativeAppearance(theme: ThemeMode) {
  // Expo's web server renderer exposes Appearance but not this native method.
  if (Platform.OS !== 'web' && typeof Appearance.setColorScheme === 'function') {
    Appearance.setColorScheme(theme);
  }
}

applyNativeAppearance(initialTheme);

const ThemeContext = createContext<ThemeValue | null>(null);

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setThemeState] = useState<ThemeMode>(initialTheme);
  const setTheme = useCallback((next: ThemeMode) => {
    setThemeState(next);
    try {
      Storage.setItemSync(THEME_KEY, next);
    } catch {
      // The selected theme remains active for this session if storage is full.
    }
  }, []);
  useEffect(() => {
    applyNativeAppearance(theme);
    if (typeof document !== 'undefined') {
      document.documentElement.dataset.theme = theme;
      const dark = theme === 'dark';
      const palette: Record<string, string> = {
        colorBackground: dark ? '#17191D' : '#F5F0E6',
        colorSurface: dark ? '#22252B' : '#FBF8F2',
        colorSurfaceVariant: dark ? '#2C3038' : '#EDE5D6',
        colorOutline: dark ? '#3B414B' : '#D8CBB3',
        colorOnSurface: dark ? '#F2F3F5' : '#1E1E1C',
        colorOnSurfaceVariant: dark ? '#B3BAC4' : '#6B655B',
        colorPrimary: dark ? '#A8BDFF' : '#2559D9',
        colorPrimaryContainer: dark ? '#293653' : '#E4ECFF',
        colorOnPrimary: dark ? '#111827' : '#FFFFFF',
        colorError: dark ? '#FFB4AB' : '#B3261E',
        colorErrorContainer: dark ? '#4C2425' : '#FBEAE8',
        colorTertiary: dark ? '#F5C66E' : '#8A5A00',
        colorTertiaryContainer: dark ? '#40331A' : '#FFF4DA',
        colorSecondary: dark ? '#73D39A' : '#1E7A3C',
        colorSecondaryContainer: dark ? '#183727' : '#E6F4EA',
        grid: dark ? '#383D45' : '#E6DFD1',
        axis: dark ? '#515966' : '#C9BCA4',
      };
      for (const [name, color] of Object.entries(palette)) {
        document.documentElement.style.setProperty(`--stocksure-${name}`, color);
      }
      document.documentElement.style.colorScheme = theme;
    }
  }, [theme]);
  const value = useMemo(() => ({ theme, setTheme }), [theme, setTheme]);
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme() {
  const value = useContext(ThemeContext);
  if (!value) throw new Error('useTheme must be used inside ThemeProvider');
  return value;
}
