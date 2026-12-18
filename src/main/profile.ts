import { join } from 'node:path'
import { profileName } from '../shared/brand'
import type { App } from 'electron'

type ProfileApp = Pick<App, 'setName' | 'getPath' | 'setPath' | 'isPackaged' | 'commandLine'>

/** Pin the profile before taking the instance lock or opening any storage. */
export function setupProfile(app: ProfileApp, developmentDir?: string) {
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
