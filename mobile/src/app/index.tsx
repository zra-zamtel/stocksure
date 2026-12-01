import { Redirect } from 'expo-router';
import { useGateRoute } from '@/auth/gate';

/**
 * Every cold start lands here. The gate decides whether this phone needs an
 * account, a PIN, a new email login, the rest of setup, a waiting screen for
 * restored shop data, or the tabs.
 */
export default function Index() {
  const gate = useGateRoute();
  const previewMode = __DEV__ && process.env.EXPO_PUBLIC_TAXMATE_PREVIEW === '1';
  return <Redirect href={previewMode ? '/taxmate' : gate} />;
}
