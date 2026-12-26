import { inboxUpdates } from './social/updates'
import { SocialHub } from './social/hub'
import { qq } from './social/qq'
import { weixin } from './social/weixin'
import { telegram } from './social/telegram'
import type { SocialCommand } from '../shared/social'
import { archiveBusy, handleArchive } from './archive'
import { handleLayoutFile } from './layout-file'
import { installShortcut } from './shortcut'
import { app, BrowserWindow, dialog, ipcMain, safeStorage, Menu, powerMonitor } from 'electron'
import { writeFile, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { installHid } from '../device/permissions'
import { Store } from './store'
import { Engine } from './engine'
import { Vault } from './vault'
import type { Command } from '../shared/api'
import { displayName } from '../shared/brand'
import { setupProfile } from './profile'

const dir = setupProfile(app, process.env.SU7_TEST_DIR)
const home = pathToFileURL(join(__dirname, 'index.html')).href
let win: BrowserWindow | undefined
let engine: Engine
let hub: SocialHub
const updates = inboxUpdates((count) => {
  if (win && !win.isDestroyed() && !win.webContents.isDestroyed())
    win.webContents.send('companion:social', count)
})
let shortcut: ReturnType<typeof installShortcut> | undefined
let notice: string | undefined
if (!app.requestSingleInstanceLock()) app.quit()
else {
  app.on('second-instance', () => {
    win?.restore()
    win?.focus()
  })
  app
    .whenReady()
    .then(async () => {
      // setupProfile kept the storage identity stable through native startup.
      app.setName(displayName)
      await mkdir(dir, { recursive: true, mode: 0o700 })
      const vault = new Vault(dir, safeStorage)
      engine = new Engine(
        new Store(join(dir, 'companion.sqlite')),
        vault,
        (state) => {
          if (win && !win.isDestroyed() && !win.webContents.isDestroyed())
            win.webContents.send('companion:state', state)
        },
        (enabled) => shortcut?.set(enabled) ?? false,
      )
      hub = new SocialHub(
        engine.store,
        vault,
        new Vault(join(dir, 'social'), safeStorage),
        { qq, weixin, telegram },
        updates.push,
      )
      powerMonitor.on('resume', () => hub.resume())
      ipcMain.handle('companion:social', (event, c: SocialCommand | { op: 'badge' }) => {
        if (
          !win ||
          event.sender !== win.webContents ||
          event.senderFrame !== win.webContents.mainFrame ||
          event.senderFrame.url !== home
        )
          throw Error('无效来源')
        if (c.op === 'badge') return hub.windowBadge()
        if (archiveBusy(engine.store) && ['draft', 'confirm'].includes(c.op))
          return { inbox: hub.snapshot(), error: '备份处理中，请稍后重试。' }
        return hub.run(c)
      })
      ipcMain.handle('companion:run', async (event, c: Command) => {
        if (
          !win ||
          event.sender !== win.webContents ||
          event.senderFrame !== win.webContents.mainFrame ||
          event.senderFrame.url !== home
        )
          throw Error('无效来源')
        if (c.op === 'archive') return handleArchive(win, engine, c)
        const frozen = archiveBusy(engine.store)
        if (frozen) return { state: frozen, error: '备份处理中，请稍后再试。' }
        if (c.op === 'layoutFile') return handleLayoutFile(win, engine, c, dialog)
        if (c.op === 'read' && notice) {
          const message = notice
          notice = undefined
          return { state: engine.state(), message }
        }
        if (c.op === 'export') {
          try {
            const data = engine.store.export(c.id)
            const choice = await dialog.showSaveDialog(win, {
              title: '导出人格卡',
              defaultPath: 'Huiyu-persona.json',
              filters: [{ name: '人格卡', extensions: ['json'] }],
            })
            if (choice.canceled || !choice.filePath) return { state: engine.state() }
            if (!choice.filePath.toLowerCase().endsWith('.json')) throw Error()
            await writeFile(choice.filePath, data, 'utf8')
            return { state: engine.state(), message: '已导出人格卡。' }
          } catch {
            return { state: engine.state(), error: '无法保存，请选择可写的 JSON 文件。' }
          }
        }
        return engine.run(c)
      })
      Menu.setApplicationMenu(
        Menu.buildFromTemplate([
          ...(process.platform === 'darwin' ? [{ role: 'appMenu' as const }] : []),
          {
            label: '编辑',
            submenu: [
              { role: 'undo' },
              { role: 'redo' },
              { type: 'separator' },
              { role: 'cut' },
              { role: 'copy' },
              { role: 'paste' },
              { role: 'selectAll' },
            ],
          },
          {
            label: '窗口',
            submenu: [{ role: 'minimize' }, { role: 'togglefullscreen' }, { role: 'close' }],
          },
        ]),
      )
      win = new BrowserWindow({
        title: displayName,
        width: 1180,
        height: 800,
        minWidth: 720,
        minHeight: 550,
        backgroundColor: '#fcfdfc',
        autoHideMenuBar: true,
        webPreferences: {
          preload: join(__dirname, 'preload.cjs'),
          contextIsolation: true,
          nodeIntegration: false,
          sandbox: true,
          webviewTag: false,
          spellcheck: false,
        },
      })
      installHid(win, home)
      shortcut = installShortcut(win, () => win?.webContents.send('companion:wake'))
      if (engine.store.profile.shortcut === true && !shortcut.set(true)) {
        engine.store.profile.shortcut = false
        engine.store.save()
        notice = '快捷键被占用或不可用，已停用。'
      }
      win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
      win.webContents.on('will-navigate', (e) => e.preventDefault())
      win.webContents.on('will-attach-webview', (e) => e.preventDefault())
      win.on('closed', () => {
        win = undefined
        app.quit()
      })
      await win.loadURL(home)
    })
    .catch(() => {
      dialog.showErrorBox(displayName, '启动失败，请检查应用文件和用户数据目录的读写权限。')
      app.quit()
    })
  app.on('will-quit', () => {
    shortcut?.dispose()
    hub?.close()
    updates.close()
    engine?.close()
  })
}
