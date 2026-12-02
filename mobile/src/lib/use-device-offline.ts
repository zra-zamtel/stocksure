import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { AppState, Platform } from 'react-native';
import { API_BASE_URL } from './api';
import { probeInternetReachability } from './network';

const NATIVE_POLL_MS = 5_000;

function readBrowserOffline(): boolean {
  return typeof navigator !== 'undefined' && navigator.onLine === false;
}

/**
 * Detects whether the device currently appears to have no internet connection.
 * Uses browser online/offline events on web and lightweight health probes
 * (on focus, foreground resume, and a short interval) on native platforms.
 */
export function useDeviceOffline(): boolean {
  const [isOffline, setIsOffline] = useState<boolean>(() =>
    Platform.OS === 'web' ? readBrowserOffline() : false
  );

  useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined') return;
    const sync = () => setIsOffline(readBrowserOffline());
    sync();
    window.addEventListener('online', sync);
    window.addEventListener('offline', sync);
    return () => {
      window.removeEventListener('online', sync);
      window.removeEventListener('offline', sync);
    };
  }, []);

  useFocusEffect(
    useCallback(() => {
      if (Platform.OS === 'web') return;

      let active = true;
      const check = async () => {
        const reachable = await probeInternetReachability(API_BASE_URL);
        if (active) setIsOffline(!reachable);
      };

      void check();
      const interval = setInterval(() => void check(), NATIVE_POLL_MS);
      const sub = AppState.addEventListener('change', (nextState) => {
        if (nextState === 'active') void check();
      });

      return () => {
        active = false;
        clearInterval(interval);
        sub.remove();
      };
    }, [])
  );

  return isOffline;
}
