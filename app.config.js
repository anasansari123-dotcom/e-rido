const fs = require('fs');
const path = require('path');

// Restricted keys live in .env.local or EAS environment variables, never in git.
// Android key: "Android apps" restriction + Maps SDK for Android only.
// iOS key: "iOS apps" restriction (bundle id below) + Maps SDK for iOS only.
const androidMapsKey = process.env.GOOGLE_MAPS_ANDROID_API_KEY?.trim();
const iosMapsKey = process.env.GOOGLE_MAPS_IOS_API_KEY?.trim();

// Which app to build from this one codebase (set per profile in eas.json):
//   (unset)   -> combined app, passenger + service provider, exactly as before
//   passenger -> "MTUK Nagar Ride", passenger only, same package as today
//   driver    -> "MTUK Captain", service provider only, its own package
const rawVariant = process.env.APP_VARIANT?.trim().toLowerCase();
const appVariant = rawVariant === 'passenger' || rawVariant === 'driver' ? rawVariant : 'all';
const isCaptain = appVariant === 'driver';
const CAPTAIN_PACKAGE = 'com.mohdanas786.eride.captain';

// Android push (FCM V1) needs Firebase's google-services.json in the project root, and it must list
// this build's package name (Gradle fails otherwise). The captain app can use the same file once
// its Android app is added in Firebase, or its own google-services.captain.json. Builds without a
// matching file still work; ride alerts just do not arrive on Android until it is added.
function findGoogleServicesFile(packageName) {
  const candidates = isCaptain
    ? ['google-services.captain.json', 'google-services.json']
    : ['google-services.json'];
  for (const name of candidates) {
    const file = path.join(__dirname, name);
    if (!fs.existsSync(file)) continue;
    try {
      const json = JSON.parse(fs.readFileSync(file, 'utf8'));
      const listed = (json.client ?? []).some(
        (client) => client?.client_info?.android_client_info?.package_name === packageName,
      );
      if (listed) return `./${name}`;
    } catch {
      // Unreadable file: treat as missing.
    }
  }
  return undefined;
}

module.exports = ({ config }) => {
  const name = isCaptain ? 'MTUK Captain' : config.name;
  const androidPackage = isCaptain ? CAPTAIN_PACKAGE : config.android?.package;
  const iosBundle = isCaptain ? CAPTAIN_PACKAGE : config.ios?.bundleIdentifier;
  const googleServicesFile = findGoogleServicesFile(androidPackage);
  if (!googleServicesFile) {
    // Without it the build has no FCM: no push token, so no notifications while the app is
    // closed or in the background (in-app alerts still work through Supabase realtime).
    console.warn(
      `[app.config] WARNING: no google-services file lists "${androidPackage}". ` +
        'This build will NOT receive push notifications outside the app. ' +
        'Add this package as an Android app in Firebase and download google-services.json again.',
    );
  }

  const plugins = [
    ...(config.plugins ?? []),
    'expo-video',
    [
      // Captain partner application: live selfie + document photos. No microphone needed.
      'expo-image-picker',
      {
        cameraPermission: `Allow ${name} to use the camera for your live photo and document photos.`,
        photosPermission: `Allow ${name} to pick document photos from your gallery.`,
        microphonePermission: false,
      },
    ],
    [
      'expo-notifications',
      {
        icon: './assets/android-icon-monochrome.png',
        color: '#00A84F',
        defaultChannel: 'rides',
        // Alarm-style tone for new ride requests (Android "ride_requests" channel, iOS push sound).
        sounds: ['./assets/sounds/ride_request.wav'],
      },
    ],
    [
      'expo-location',
      {
        locationWhenInUsePermission: `Allow ${name} to use your location for pickup, maps, and live ride coordination.`,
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
    name,
    // Its own scheme, so links do not ask which of the two installed apps should open them.
    scheme: isCaptain ? 'mtukcaptain' : config.scheme,
    icon: isCaptain ? './assets/captain-icon.png' : config.icon,
    ios: {
      ...config.ios,
      bundleIdentifier: iosBundle,
    },
    android: {
      ...config.android,
      package: androidPackage,
      ...(isCaptain
        ? {
            adaptiveIcon: {
              ...config.android?.adaptiveIcon,
              backgroundColor: '#063F78',
              foregroundImage: './assets/captain-icon-foreground.png',
            },
          }
        : null),
      ...(googleServicesFile ? { googleServicesFile } : null),
    },
    plugins,
    extra: {
      ...config.extra,
      appVariant,
      androidGoogleMaps: Boolean(androidMapsKey),
      iosGoogleMaps: Boolean(iosMapsKey),
    },
  };
};
