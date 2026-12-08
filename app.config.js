const fs = require('fs');
const path = require('path');

// Restricted keys live in .env.local or EAS environment variables, never in git.
// Android key: "Android apps" restriction + Maps SDK for Android only.
// iOS key: "iOS apps" restriction (bundle id below) + Maps SDK for iOS only.
const androidMapsKey = process.env.GOOGLE_MAPS_ANDROID_API_KEY?.trim();
const iosMapsKey = process.env.GOOGLE_MAPS_IOS_API_KEY?.trim();

// Android push (FCM V1) needs Firebase's google-services.json in the project root. Builds without
// it still work; ride alerts just do not arrive on Android until it is added.
const googleServicesFile = fs.existsSync(path.join(__dirname, 'google-services.json'))
  ? './google-services.json'
  : undefined;

module.exports = ({ config }) => {
  const plugins = [
    ...(config.plugins ?? []),
    'expo-video',
    [
      'expo-notifications',
      {
        icon: './assets/android-icon-monochrome.png',
        color: '#00A84F',
        defaultChannel: 'rides',
      },
    ],
    [
      'expo-location',
      {
        locationWhenInUsePermission:
          'Allow MTUK Nagar Ride to use your location for pickup, maps, and live ride coordination.',
        // Drivers on a trip keep sharing their position while navigating in Google Maps. This uses
        // a location foreground service (with a notification), so "While using the app" permission
        // is enough: no ACCESS_BACKGROUND_LOCATION / "Allow all the time".
        isAndroidForegroundServiceEnabled: true,
        isIosBackgroundLocationEnabled: true,
      },
    ],
  ];

  if (androidMapsKey || iosMapsKey) {
    // Read keys inside the plugin so its options do not expose them in public app config.
    plugins.push('./plugins/with-google-maps');
  }

  return {
    ...config,
    android: {
      ...config.android,
      ...(googleServicesFile ? { googleServicesFile } : null),
    },
    plugins,
    extra: {
      ...config.extra,
      androidGoogleMaps: Boolean(androidMapsKey),
      iosGoogleMaps: Boolean(iosMapsKey),
    },
  };
};
