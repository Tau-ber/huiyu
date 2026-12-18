import type { BrowserWindow, GlobalShortcut } from 'electron'
import { accelerator } from '../shared/shortcut'

type ShortcutHost = Pick<GlobalShortcut, 'register' | 'unregister'>

// installShortcut is called only after app.whenReady(). Creating it never binds
// a key. It cannot see clipboard data, selections, prompt text or chat commands.
export function installShortcut(
  win: BrowserWindow,
  onWake: () => void,
  host: ShortcutHost = (require('electron') as typeof import('electron')).globalShortcut,
) {
  let active: (() => void) | undefined
  let disposed = false
  function set(enabled: boolean): boolean {
    if (typeof enabled !== 'boolean' || (enabled && (disposed || win.isDestroyed()))) return false
    if (enabled === !!active) return true
    try {
      if (!enabled) {
        host.unregister(accelerator)
        active = undefined
        return true
      }
      const wake = () => {
        if (active !== wake || disposed || win.isDestroyed()) return
        if (win.isMinimized()) win.restore()
        win.show()
        win.focus()
        onWake()
      }
      if (!host.register(accelerator, wake)) return false
      active = wake
      return true
    } catch {
      // A system restriction or an occupied key must not look like success.
      return false
    }
  }
  function dispose() {
    disposed = true
    set(false)
  }
  win.once('closed', dispose)
  return { set, dispose }
}
