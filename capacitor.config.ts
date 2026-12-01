import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.maanfa.wetravel.mobile',
  appName: 'WeTravel',
  webDir: 'dist',
  // Pairing links contain a token; do not log bridge payloads in debug builds.
  loggingBehavior: 'none',
  // Keep fetch/XHR unpatched. The Android API client calls CapacitorHttp directly.
  plugins: {
    CapacitorHttp: { enabled: false },
  },
};

export default config;
