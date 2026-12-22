// Packaging for macOS and Windows. ESM here; the packaged package.json must
// not say "type": "module" (av-planner-skelett: the universal entry shim is
// CommonJS and dies otherwise) — extraMetadata fixes only the packaged copy.
//
// Die Signierung kommt aus scripts/signierung.cjs (lz-lizenz/docs/signierung.md)
// und greift nur mit gesetzten Secrets; der Baustein ist CommonJS, damit ihn
// jede electron-builder-Konfiguration laden kann - daher createRequire.
import { createRequire } from 'node:module';

const { anwenden } = createRequire(import.meta.url)('./scripts/signierung.cjs');

const basis = {
  appId: 'de.zumpelars.lzcamerasync',
  productName: 'LZ Camera Sync',
  copyright: `© ${new Date().getFullYear()} Lars Zumpe Medienproduktion`,
  directories: { output: 'release' },
  // App icon from larszu/lz-icons (camera with sync arrows, macOS grid).
  icon: 'build/icon.png',
  files: ['dist/**/*', 'electron/**/*', 'package.json'],
  extraMetadata: { type: 'commonjs' },
  // `usb` ships N-API prebuilds for every target (ABI-stable, valid in
  // Electron). Rebuilding from source failed on macOS and Linux runners
  // (node-addon-api needs C++17, usb's gyp asks for less).
  npmRebuild: false,
  publish: [{ provider: 'github', owner: 'larszu', repo: 'lz-camera-sync', releaseType: 'release' }],
  win: { target: ['nsis', 'portable'], icon: 'build/icon.ico' },
  portable: { artifactName: 'LZ-Camera-Sync-Portable-${version}.${ext}' },
  nsis: { oneClick: true, artifactName: 'LZ-Camera-Sync-Setup-${version}.${ext}' },
  mac: {
    icon: 'build/icon.icns',
    // zip next to dmg: latest-mac.yml points at it (update check on macOS).
    target: [
      { target: 'dmg', arch: ['x64', 'arm64'] },
      { target: 'zip', arch: ['x64', 'arm64'] },
    ],
    category: 'public.app-category.video',
    artifactName: 'LZ-Camera-Sync-${version}-${arch}.${ext}',
    // Ohne Zertifikat bleibt es bei der Ad-hoc-Signatur, damit Apple Silicon die
    // App nicht "damaged" nennt (wie cable-planner); mit Developer-ID-Secrets
    // entfernt anwenden() diese Zeile und signiert richtig.
    identity: '-',
    // macOS asks before an app reaches devices on the local network; this is
    // the reason it shows (Wi-Fi cameras).
    extendInfo: {
      NSLocalNetworkUsageDescription: 'LZ Camera Sync connects to your cameras over Wi-Fi to back up and align their settings.',
    },
  },
  linux: {
    icon: 'build/icon.png',
    target: ['AppImage'],
    category: 'Video',
    artifactName: 'LZ-Camera-Sync-${version}-${arch}.${ext}',
  },
}

export default anwenden(basis, { entitlements: 'build/entitlements.mac.plist' });
