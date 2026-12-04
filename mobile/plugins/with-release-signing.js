// Signs release builds with StockSure's own upload key instead of the debug
// key every Expo project shares. Google sign-in on Android only trusts apps
// whose signing SHA-1 is registered in Google Cloud, so the key must be stable
// and private.
//
// The key is read from Gradle properties, which CI sets through environment
// variables (ORG_GRADLE_PROJECT_STOCKSURE_UPLOAD_*). Without them (a local
// release build) the build falls back to the debug key, as before.
const { withAppBuildGradle } = require('expo/config-plugins');

const PROP = 'STOCKSURE_UPLOAD_STORE_FILE';

const RELEASE_CONFIG = `
        release {
            if (project.hasProperty('${PROP}')) {
                storeFile file(${PROP})
                storePassword STOCKSURE_UPLOAD_STORE_PASSWORD
                keyAlias STOCKSURE_UPLOAD_KEY_ALIAS
                keyPassword STOCKSURE_UPLOAD_KEY_PASSWORD
            }
        }`;

function addReleaseSigning(gradle) {
  if (gradle.includes(PROP)) return gradle;
  // Point the release build type at the release config (when the key is there).
  const releaseType = /(buildTypes\s*\{[\s\S]*?release\s*\{[\s\S]*?)signingConfig signingConfigs\.debug/;
  if (!releaseType.test(gradle)) throw new Error('with-release-signing: release buildType not found in app/build.gradle');
  let out = gradle.replace(
    releaseType,
    `$1signingConfig project.hasProperty('${PROP}') ? signingConfigs.release : signingConfigs.debug`,
  );
  // Declare the release signing config next to the debug one.
  if (!/signingConfigs\s*\{/.test(out)) throw new Error('with-release-signing: signingConfigs not found in app/build.gradle');
  out = out.replace(/signingConfigs\s*\{/, (m) => `${m}${RELEASE_CONFIG}`);
  return out;
}

module.exports = function withReleaseSigning(config) {
  return withAppBuildGradle(config, (mod) => {
    mod.modResults.contents = addReleaseSigning(mod.modResults.contents);
    return mod;
  });
};
module.exports.addReleaseSigning = addReleaseSigning;
