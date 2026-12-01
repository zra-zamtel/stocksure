// Extends app.json at build time. The only dynamic value is the Android
// versionCode: the release pipeline sets APP_VERSION_CODE to the CI run number,
// so every APK is newer than the last and installs over it without
// uninstalling. Local builds without it keep app.json's values.
module.exports = ({ config }) => {
  const iosClientId = process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID?.trim();
  const versionCode = Number.parseInt(process.env.APP_VERSION_CODE ?? '', 10);
  const plugins = [...(config.plugins ?? [])];

  // Native Google Sign-In needs the reversed iOS OAuth client ID registered
  // as a URL scheme. Keep the plugin conditional so local/web builds still
  // work before Google OAuth IDs are configured.
  if (iosClientId && !plugins.some((plugin) => (
    Array.isArray(plugin) ? plugin[0] : plugin
  ) === '@react-native-google-signin/google-signin')) {
    const clientPart = iosClientId.split('.apps.googleusercontent.com')[0];
    if (clientPart && clientPart !== iosClientId) {
      plugins.push([
        '@react-native-google-signin/google-signin',
        { iosUrlScheme: `com.googleusercontent.apps.${clientPart}` },
      ]);
    }
  }

  const result = { ...config, plugins };
  if (Number.isInteger(versionCode) && versionCode > 0) {
    result.android = { ...config.android, versionCode };
  }
  return result;
};
