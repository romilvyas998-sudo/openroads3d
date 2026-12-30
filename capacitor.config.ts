import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.romilvyas.openroads3d',
  appName: 'OpenRoads3D',
  webDir: 'dist',
  backgroundColor: '#0b1220',
  server: {
    androidScheme: 'https',
    cleartext: false,
  },
  android: {
    allowMixedContent: false,
    backgroundColor: '#0b1220',
    webContentsDebuggingEnabled: false,
  },
};

export default config;
