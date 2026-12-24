import type { ConfigContext, ExpoConfig } from 'expo/config';

/**
 * Adds what app.json cannot hold: values read from the environment at build time.
 *
 * Maps (sell wizard location step) use react-native-maps: Apple Maps on iOS (no key) and Google
 * Maps on Android, which needs an API key in release builds (Expo Go brings its own). The key is
 * read from GOOGLE_MAPS_ANDROID_API_KEY and never stored in the repository.
 * TODO(Step 24): create a Google Maps SDK for Android key restricted to the release package name
 * and signing certificate, and set it as an EAS environment variable.
 */
export default function appConfig({ config }: ConfigContext): ExpoConfig {
  const googleMapsKey = process.env.GOOGLE_MAPS_ANDROID_API_KEY?.trim();
  return {
    ...config,
    name: config.name ?? 'Bhavbol',
    slug: config.slug ?? 'bhavbol',
    plugins: [
      ...(config.plugins ?? []),
      [
        'react-native-maps',
        googleMapsKey === undefined || googleMapsKey === ''
          ? {}
          : { androidGoogleMapsApiKey: googleMapsKey },
      ],
    ],
  };
}
