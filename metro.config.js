const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);

// The app config (with extra.appVariant) is inlined into the bundle when files are transformed,
// but Metro's cache key does not include APP_VARIANT. With the passenger and captain dev servers
// sharing one cache, the captain app could get the passenger app's config (and the reverse).
// A separate cache version per variant keeps the two builds apart.
const variant = process.env.APP_VARIANT?.trim().toLowerCase() || 'all';
config.cacheVersion = `app-variant-${variant}`;

module.exports = config;
