import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import type { BrowserWindow } from 'electron'
import { installShortcut } from '../src/main/shortcut'
import { accelerator, shortcutLabel } from '../src/shared/shortcut'

function fixture() {
  const calls: string[] = []
  const callbacks: (() => void)[] = []
  const settings = { minimized: false, destroyed: false, deny: false, error: false }
  const window = Object.assign(new EventEmitter(), {
    isMinimized: () => settings.minimized,
    isDestroyed: () => settings.destroyed,
    restore: () => {
      settings.minimized = false
      calls.push('restore')
    },
    show: () => calls.push('show'),
    focus: () => calls.push('focus'),
  })
  const control = installShortcut(window as unknown as BrowserWindow, () => calls.push('wake'), {
    register(key, wake) {
      calls.push('register ' + key)
      callbacks.push(wake)
      if (settings.error) throw Error()
      return !settings.deny
    },
    unregister(key) {
      calls.push('unregister ' + key)
    },
  })
  return { calls, callbacks, settings, window, ...control }
}

test('未授权不注册快捷键，用户启用后仅还原、显示、聚焦并唤醒本窗口', () => {
  const { set, calls, callbacks, settings } = fixture()
  assert.equal(shortcutLabel(true), '⌘ + Shift + Y')
  assert.equal(shortcutLabel(false), 'Ctrl + Shift + Y')
  assert.equal(set(false), true)
  assert.deepEqual(calls, [])
  assert.equal(set(true), true)
  assert.equal(set(true), true)
  settings.minimized = true
  callbacks[0]()
  callbacks[0]()
  assert.deepEqual(calls, [
    'register ' + accelerator,
    'restore',
    'show',
    'focus',
    'wake',
    'show',
    'focus',
    'wake',
  ])
})

test('快捷键被占用或系统拒绝时返回失败，不解注册其他应用，之后允许重试', () => {
  const { set, calls, settings, callbacks } = fixture()
  settings.deny = true
  assert.equal(set(true), false)
  settings.error = true
  assert.equal(set(true), false)
  assert.equal(set(false), true)
  callbacks[0]()
  assert.deepEqual(calls, ['register ' + accelerator, 'register ' + accelerator])
  settings.error = settings.deny = false
  assert.equal(set(true), true)
  callbacks[2]()
  assert.deepEqual(calls.slice(-3), ['show', 'focus', 'wake'])
})

test('关闭再开启不会响应旧回调，窗口关闭或销毁时只释放已持有的快捷键', () => {
  const { set, calls, settings, callbacks, window, dispose } = fixture()
  set(true)
  set(false)
  callbacks[0]()
  set(true)
  callbacks[0]()
  settings.destroyed = true
  callbacks[1]()
  window.emit('closed')
  dispose()
  callbacks[1]()
  assert.equal(set(true), false)
  assert.deepEqual(calls, [
    'register ' + accelerator,
    'unregister ' + accelerator,
    'register ' + accelerator,
    'unregister ' + accelerator,
  ])
})
