// Extends app.json at build time.
//
// Android versionCode: the release pipeline sets APP_VERSION_CODE to the CI
// run number, so every APK is newer than the last and installs over it without
// uninstalling. Local builds without it keep app.json's value.
//
// Google sign-in ("Save your shop" with Google) uses Android's Credential
// Manager through react-native-nitro-google-signin. Its config plugin insists
// on an iOS URL scheme even though it only edits the iOS project with it.
// StockSure ships Android only, so the reversed Web client ID stands in; when
// iOS ships, create an iOS OAuth client in the StockSure Google Cloud project
// and put its reversed client ID here instead.
//
// Web hosting: WEB_OUTPUT=single builds a static single-page site (Cloudflare
// Pages) instead of app.json's server output.
const GOOGLE_IOS_URL_SCHEME = 'com.googleusercontent.apps.710665168517-gs513tk7g35370l41pk9giu3ct27gcfa';

module.exports = ({ config }) => {
  const plugins = [
    ...(config.plugins ?? []),
    ['react-native-nitro-google-signin', { iosUrlScheme: GOOGLE_IOS_URL_SCHEME }],
    // Release builds sign with StockSure's own key when CI provides it.
    './plugins/with-release-signing',
  ];
  const web = process.env.WEB_OUTPUT ? { ...config.web, output: process.env.WEB_OUTPUT } : config.web;
  const versionCode = Number.parseInt(process.env.APP_VERSION_CODE ?? '', 10);
  if (!Number.isInteger(versionCode) || versionCode < 1) return { ...config, plugins, web };
  return { ...config, plugins, web, android: { ...config.android, versionCode } };
};
