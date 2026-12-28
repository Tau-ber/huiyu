// Entry point for disposable test hosts only. Never included in the distributed app.
const electron = require('electron')
const { app, BrowserWindow, dialog } = electron
const { createRequire } = require('node:module')
const { readFileSync, realpathSync } = require('node:fs')
const { join, dirname, basename } = require('node:path')
const { compileFunction, constants } = require('node:vm')
const crypto = require('node:crypto')

function stop(message) {
  process.stderr.write('后台测试已终止 · ' + message + '\n')
  app.exit(1)
}
process.on('uncaughtException', (err) => stop(err.stack))
process.on('unhandledRejection', (err) => stop(err?.stack || String(err)))
if (process.platform === 'darwin') app.setActivationPolicy('accessory')

const config = require('./package.json').quiet
const profile = process.env.SU7_TEST_DIR
if (
  !profile ||
  profile !== realpathSync(profile) ||
  app.getPath('userData') !== profile ||
  config.staging !== __dirname ||
  !config.staging.includes('quiet-host-')
) {
  throw new Error('需要隔离测试目录')
}
if (process.platform === 'darwin') {
  // Test direct launch after Chromium has already been isolated at process start.
  if (process.env.SU7_TRIAL_ID) {
    if (!/^[a-f0-9]{12}$/.test(process.env.SU7_TRIAL_ID) || !config.packaged) stop('试用标识不正确')
    app.setPath('appData', profile)
    if (app.getPath('appData') !== profile) stop('试用资料目录不正确')
    app.commandLine.removeSwitch('user-data-dir')
  }
  const path = process.env.SU7_TEST_SESSION
  if (!path || path !== realpathSync(path) || !/^su7-companion-session-\w{6}$/.test(basename(path)))
    throw new Error('需要独立的临时页面缓存目录')
  app.setPath('sessionData', path)
  delete process.env.SU7_TEST_SESSION
}
const shortcuts = new Map()
globalThis.quiet = { shortcuts, created: 0, shown: 0, focused: 0 }
const refuse = (name) => () => stop('不允许 ' + name)
app.focus = refuse('激活应用')
app.on('browser-window-created', (_, win) => {
  globalThis.quiet.created++
  win.setIgnoreMouseEvents(true)
  win.once('show', () => {
    globalThis.quiet.shown++
    stop('测试窗口意外显示')
  })
  win.once('focus', () => {
    globalThis.quiet.focused++
    stop('测试窗口意外获焦')
  })
  for (const name of [
    'show',
    'focus',
    'showInactive',
    'restore',
    'moveTop',
    'setFocusable',
    'setAlwaysOnTop',
  ])
    win[name] = refuse(name)
  if (win.isVisible() || win.isFocused() || win.isFocusable()) stop('意外前台窗口')
})
dialog.showMessageBox = dialog.showMessageBoxSync = dialog.showErrorBox = refuse('系统弹窗')
dialog.showSaveDialog =
  dialog.showOpenDialog =
  dialog.showSaveDialogSync =
  dialog.showOpenDialogSync =
    refuse('未模拟文件选择器')
// The test page receives a fake clipboard and (where needed) a synthetic
// HID port. Also deny fallback to the underlying system session.
app.on('web-contents-created', (_, contents) => {
  const session = contents.session
  const denyCheck = () => false
  const denyRequest = (_source, _name, callback) => callback(false)
  session.setPermissionCheckHandler(denyCheck)
  session.setPermissionRequestHandler(denyRequest)
  session.setPermissionCheckHandler = session.setPermissionRequestHandler = () => {}
  session.prependOnceListener('select-hid-device', refuse('访问实体设备'))
  contents.setWindowOpenHandler(() => ({ action: 'deny' }))
})
const Window = new Proxy(BrowserWindow, {
  construct(Base, [opts]) {
    return new Base({
      ...opts,
      show: false,
      focusable: false,
      skipTaskbar: true,
      webPreferences: { ...opts.webPreferences, backgroundThrottling: false },
    })
  },
})

// Test OS integrations without touching the user's shortcuts or keychain.
const secret = Buffer.from(process.env.SU7_FIXTURE_KEY, 'hex')
delete process.env.SU7_FIXTURE_KEY
const safeStorage = {
  isEncryptionAvailable: () => true,
  getSelectedStorageBackend: () => 'test',
  encryptString(text) {
    const nonce = crypto.randomBytes(12)
    const cipher = crypto.createCipheriv('aes-256-gcm', secret, nonce)
    const body = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()])
    return Buffer.concat([nonce, cipher.getAuthTag(), body])
  },
  decryptString(data) {
    const cipher = crypto.createDecipheriv('aes-256-gcm', secret, data.subarray(0, 12))
    cipher.setAuthTag(data.subarray(12, 28))
    return Buffer.concat([cipher.update(data.subarray(28)), cipher.final()]).toString('utf8')
  },
}
const hotkeys = {
  register(accelerator, fn) {
    if (shortcuts.has(accelerator)) return false
    shortcuts.set(accelerator, fn)
    return true
  },
  unregister(accelerator) {
    shortcuts.delete(accelerator)
  },
}
const host = Object.create(electron, {
  BrowserWindow: { value: Window },
  globalShortcut: { value: hotkeys },
  safeStorage: { value: safeStorage },
})
const entry = config.packaged
  ? join(process.resourcesPath, 'subject.asar', config.entry)
  : process.env.SU7_IMAGE_CHECK || config.entry
const local = createRequire(entry)
const provide = (name) => (name === 'electron' ? host : local(name))
// Run the actual bundle with a test-only Electron interface, never a rewritten application file.
const run = compileFunction(
  readFileSync(entry, 'utf8'),
  ['exports', 'require', 'module', '__filename', '__dirname'],
  {
    filename: entry,
    importModuleDynamically: constants.USE_MAIN_CONTEXT_DEFAULT_LOADER,
  },
)
run(module.exports, provide, module, entry, dirname(entry))
