// Electron 45 installs its executable on first use. Do that before launching tests
// so fresh installs follow the same registry policy as the platform packager.
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
if (process.argv[2] !== '--native-test' || process.env.SU7_ARCHIVE_NATIVE === '1') {
  const env = { ...process.env }
  if (!env.ELECTRON_MIRROR && /^https:\/\/registry\.npmmirror\.com\/?$/.test(env.npm_config_registry ?? ''))
    env.ELECTRON_MIRROR = 'https://cdn.npmmirror.com/binaries/electron/'
  // Keep the hashes bundled with the locked Electron version.
  delete env.electron_use_remote_checksums
  delete env.npm_config_electron_use_remote_checksums
  execFileSync(process.execPath, [require.resolve('electron/install.js')], { stdio: 'inherit', env })
}
