import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.blocade.trainer',
  appName: 'Blocade',
  webDir: 'dist',
  android: {
    backgroundColor: '#0b1120',
    allowMixedContent: false,
    captureInput: true,
    webContentsDebuggingEnabled: false,
  },
};

export default config;
