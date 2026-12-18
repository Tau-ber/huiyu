import type { BrowserWindow, HIDDevice, SelectHidDeviceDetails, WebContents } from 'electron'
import { board } from './protocol'

async function ask(win: BrowserWindow, devices: HIDDevice[]): Promise<string | undefined> {
  const { dialog } = require('electron') as typeof import('electron')
  const names = devices.map((d) => d.name + (d.serialNumber ? ' · …' + d.serialNumber.slice(-6) : ''))
  const { response } = await dialog.showMessageBox(win, {
    type: 'question',
    title: '连接 SU7',
    message: '允许读取哪台 SU7 的九键与旋钮？',
    detail: '仅访问厂商诊断接口。验证后需单独启用按键映射，不修改设备配置。',
    buttons: [...names, '取消'],
    defaultId: names.length,
    cancelId: names.length,
  })
  return devices[response]?.deviceId
}

// One local window. Retain Electron's in-memory grants, never grant an entire VID
// or automatically restore device access via setDevicePermissionHandler.
export function installHid(win: BrowserWindow, home: string, choose = ask) {
  const wc = win.webContents
  const session = wc.session
  function local(
    source: WebContents | null,
    permission: string,
    details: { isMainFrame: boolean; requestingUrl?: string },
  ) {
    return (
      source === wc &&
      !wc.isDestroyed() &&
      details.isMainFrame &&
      details.requestingUrl === home &&
      wc.getURL() === home &&
      (permission === 'hid' || permission === 'clipboard-sanitized-write')
    )
  }
  session.setPermissionCheckHandler((source, permission, _origin, details) =>
    local(source, permission, details),
  )
  session.setPermissionRequestHandler((source, permission, done, details) =>
    done(local(source, permission, details)),
  )

  function select(event: Electron.Event, details: SelectHidDeviceDetails, done: (id?: string) => void) {
    event.preventDefault()
    const current = () =>
      !wc.isDestroyed() &&
      details.frame === wc.mainFrame &&
      wc.getURL() === home &&
      details.frame.url === home
    if (!current()) return done()
    const devices = details.deviceList.filter(
      (d) =>
        board(d.vendorId, d.productId, d.name) &&
        d.collections?.some((c) => c.usagePage === 0xff00 && c.usage === 1),
    )
    if (!devices.length) return done()
    void choose(win, devices).then(
      (id) => {
        done(current() && devices.some((d) => d.deviceId === id) ? id : undefined)
      },
      () => done(),
    )
  }

  session.on('select-hid-device', select)
  win.once('closed', () => session.removeListener('select-hid-device', select))
}
