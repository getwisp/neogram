import { readFileSync } from 'node:fs';
import type { CapacitorConfig } from '@capacitor/cli';

const { dependencies } = JSON.parse(readFileSync('package.json', 'utf8')) as {
  dependencies: Record<string, string>;
};

// The Android and iOS apps wrap the Vite build: `npm run android:sync` / `npm run ios:sync` build
// dist/ in app mode (no Demo Mode) and copy it into the native project
const config: CapacitorConfig = {
  appId: 'io.github.getwisp.neogram',
  appName: 'Neogram',
  webDir: 'dist',
  android: {
    // Every plugin but this one, which brings in Google Play services. Only the iOS app uses it
    // (src/services/deviceLocation.ts)
    includePlugins: Object.keys(dependencies).filter((name) => name !== '@capacitor/geolocation'),
  },
};

export default config;
