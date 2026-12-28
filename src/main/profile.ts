import { join } from 'node:path'
import { lstatSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { profileName } from '../shared/brand'
import { trialId } from '../shared/trial-id'
import type { App } from 'electron'

type ProfileApp = Pick<App, 'setName' | 'getPath' | 'setPath' | 'isPackaged' | 'commandLine'>

/** Pin the profile before taking the instance lock or opening any storage. */
export function setupProfile(app: ProfileApp, developmentDir?: string) {
  if (trialId) return setupTrialProfile(app, trialId)
  // Electron 45 captures the macOS keychain service and account from the
  // application name during PostCreateMainMessageLoop, before ready. Keep the
  // original identity until then, even with an explicit profile directory.
  app.setName(profileName)
  // Chromium has already parsed this switch. Preserve the caller's profile and
  // its associated session directory, including the isolated verification host.
  if (app.commandLine.hasSwitch('user-data-dir')) return app.getPath('userData')
  const path =
    !app.isPackaged && developmentDir ? developmentDir : join(app.getPath('appData'), profileName)
  app.setPath('userData', path)
  app.setPath('sessionData', path)
  return path
}

// The trial can be opened directly from Finder, without any launcher arguments.
// Select its own storage and keychain name before the instance lock and ready.
export function setupTrialProfile(app: ProfileApp, id: string) {
  const fail = (): never => {
    throw Error('不能确认试用资料目录，已停止启动。')
  }
  if (!app.isPackaged || !/^[a-f0-9]{12}$/.test(id)) fail()
  const name = 'Huiyu Trial ' + id
  const dir = join(app.getPath('appData'), name)
  if (app.commandLine.hasSwitch('user-data-dir')) fail()
  const marker = join(dir, '.huiyu-trial')
  const uid = process.getuid?.()
  const file = (path: string) => {
    const stat = lstatSync(path, { throwIfNoEntry: false })
    if (stat && (!stat.isFile() || stat.nlink !== 1 || stat.uid !== uid)) fail()
    return stat
  }
  const present = lstatSync(dir, { throwIfNoEntry: false })
  if (!present) {
    mkdirSync(dir, { mode: 0o700 })
    writeFileSync(marker, id, { flag: 'wx', mode: 0o600 })
  } else {
    if (!present.isDirectory() || present.uid !== uid || present.mode & 0o077) fail()
    if (file(marker)?.size !== id.length || readFileSync(marker, 'utf8') !== id) fail()
  }
  for (const suffix of ['', '-wal', '-shm', '-journal']) file(join(dir, 'companion.sqlite' + suffix))
  for (const sub of ['social', 'credentials', 'social/credentials']) {
    const folder = join(dir, sub)
    const stat = lstatSync(folder, { throwIfNoEntry: false })
    if (!stat) continue
    if (!stat.isDirectory() || stat.uid !== uid) fail()
    if (sub !== 'social') for (const entry of readdirSync(folder)) file(join(folder, entry))
  }
  app.setName(name)
  app.setPath('userData', dir)
  app.setPath('sessionData', dir)
  if (app.getPath('userData') !== dir || app.getPath('sessionData') !== dir) fail()
  return dir
}
