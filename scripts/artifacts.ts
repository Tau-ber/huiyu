import { appFileName, profileName } from '../src/shared/brand.ts'

// Keep release lookup independent of the checkout name. The first 24 versions
// shipped under a different executable and ZIP prefix.
export function productFor(version: string) {
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw Error('版本号无效')
  const [major, minor] = version.split('.').map(Number)
  return major === 0 && minor < 25 ? profileName : appFileName
}

export function archiveName(version: string, platform: string) {
  if (!['darwin-arm64', 'win32-x64', 'source'].includes(platform)) throw Error('打包目标无效')
  return productFor(version).replaceAll(' ', '-') + '-' + version + '-' + platform + '.zip'
}

export function binaryFor(version: string, platform: string = process.platform) {
  const name = productFor(version)
  if (platform === 'win32') return `${name}-win32-x64/${name}.exe`
  if (platform === 'darwin') return `${name}-darwin-arm64/${name}.app/Contents/MacOS/${name}`
  throw Error('成品验收需要 macOS 或 Windows')
}
