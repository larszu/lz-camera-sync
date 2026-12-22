import type { CapacitorConfig } from '@capacitor/cli'

// iOS / Android shell around the same web build. The native camera transport
// (USB host on Android, PTP/IP over Wi-Fi) is the plugin in native/lz-host,
// it provides window.lzHost — see docs/mobile.md for what exists.
const config: CapacitorConfig = {
  appId: 'de.zumpelars.lzcamerasync',
  appName: 'LZ Camera Sync',
  webDir: 'dist',
  backgroundColor: '#132040',
  // Android 15 draws apps under the status bar unless the margins make room.
  android: { adjustMarginsForEdgeToEdge: 'auto' },
}

export default config
