const { getDefaultConfig } = require('expo/metro-config');

/** @type {import('expo/metro-config').MetroConfig} */
const config = getDefaultConfig(__dirname);

// Enable SQLite .wasm file resolution on web
config.resolver.assetExts.push('wasm');

module.exports = config;
