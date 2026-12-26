// All data lives in the throwaway profile used by offlineWindow.
import assert from 'node:assert/strict'

// Only in the disposable Electron host. At deadline - 1 ms read the clocks
// without a resume, so a frozen clock cannot keep scheduling 1 ms timeouts.
export async function setMailTime({ page, app }, at, resume = true) {
  assert.ok(Number.isSafeInteger(at))
  await page.evaluate((t) => {
    Date.now = () => t
  }, at)
  await app.evaluate(
    ({ powerMonitor }, [t, wake]) => {
      Date.now = () => t
      if (wake) powerMonitor.emit('resume')
    },
    [at, resume],
  )
  assert.equal(await app.evaluate(() => Date.now()), at)
  assert.equal(await page.evaluate(() => Date.now()), at)
}

// Use after an isolated wake when the visible counts may stay unchanged.
// Wait for delivery, not just for the main process to enqueue a notification.
export async function wakeAndWait(ctx, at) {
  const { page } = ctx
  const baseline = await page.evaluate(async () => (await window.companion.socialBadge()).version)
  const signal = await page.evaluateHandle((version) => {
    const received = new Promise((resolve, reject) => {
      const off = window.companion.onSocial((counts) => {
        if (counts.version <= version) return
        off()
        clearTimeout(timer)
        requestAnimationFrame(() => requestAnimationFrame(() => resolve(true)))
      })
      const timer = setTimeout(() => {
        off()
        reject(Error('未收到唤醒更新'))
      }, 5000)
    })
    return { received }
  }, baseline)
  try {
    await setMailTime(ctx, at)
    await signal.evaluate((s) => s.received)
  } finally {
    await signal.dispose()
  }
}

// Delay the push channel separately from explicit inbox and badge reads.
export async function deferPush({ app, page }) {
  await app.evaluate(({ BrowserWindow }) => {
    const wc = BrowserWindow.getAllWindows()[0].webContents
    const send = wc.send
    const pending = (globalThis.delayedCount = {
      last: null,
      restore: () => {
        wc.send = send
      },
      flush: () => {
        pending.restore()
        wc.send('companion:social', pending.last)
      },
    })
    wc.send = function (name, ...args) {
      if (name === 'companion:social') {
        pending.last = args[0]
        return
      }
      return send.call(this, name, ...args)
    }
  })
  const until = async (version) => {
    const end = Date.now() + 5000
    while ((await app.evaluate(() => globalThis.delayedCount.last?.version)) !== version) {
      assert.ok(Date.now() < end, '没有截获指定版本的推送')
      await new Promise((r) => setTimeout(r, 20))
    }
    return app.evaluate(() => globalThis.delayedCount.last)
  }
  async function flush(version) {
    const listener = await page.evaluateHandle((version) => {
      const delivered = new Promise((resolve, reject) => {
        const off = window.companion.onSocial((c) => {
          if (c.version !== version) return
          off()
          clearTimeout(timer)
          requestAnimationFrame(() => requestAnimationFrame(() => resolve(true)))
        })
        const timer = setTimeout(() => {
          off()
          reject(Error('推送未抵达窗口'))
        }, 5000)
      })
      return { delivered }
    }, version)
    try {
      await app.evaluate(() => globalThis.delayedCount.flush())
      await listener.evaluate((s) => s.delivered)
    } finally {
      await listener.dispose()
    }
  }
  return { until, flush, restore: () => app.evaluate(() => globalThis.delayedCount.restore()) }
}

export function mailFixture(ctx) {
  const { page, app, q, visible, ipc, click, shot } = ctx
  const root = q('dialog.mail-dial[open]')
  const field = root.locator('input[type=search]')
  const platform = root.getByLabel('选信平台')
  const items = root.locator('[role=option]')
  const list = root.locator('[role=listbox]')
  const current = root.locator('[aria-selected=true]')
  const reader = q('dialog[aria-label="社交消息"]')
  const key = q('.keys button[data-action=inbox]')
  const tag = (name) => root.locator('.mail-dial-tabs button').filter({ hasText: name })
  const choice = (text) => visible(root.locator('.mail-dial-text p').filter({ hasText: text }))
  const opened = (text) => visible(reader.locator('.bot-bubble').filter({ hasText: text }))
  const read = () => page.evaluate(async () => (await window.companion.run({ op: 'read' })).state)
  const idle = () => root.waitFor({ state: 'hidden' })
  const device = () => q('.navfoot button').filter({ hasText: 'SU7 设备' }).click()
  const enable = page.getByLabel('启用虚拟九键与旋钮')
  const bind = async (n = 8) => {
    await q('.su7-device summary').click()
    await page.getByLabel('K0' + n + ' 映射', { exact: true }).selectOption('inbox')
    await visible(key)
    await q('.su7-device summary').click()
    assert.equal((await read()).mapping[n - 1], 'inbox')
  }
  const enter = async () => {
    await click('旋钮选信')
    await visible(field)
    assert.ok(await field.evaluate((e) => document.activeElement === e))
  }
  const escape = async () => {
    await page.keyboard.press('Escape')
    await idle()
  }
  const count = (n) =>
    page.waitForFunction((n) => document.querySelectorAll('.mail-dial [role=option]').length === n, n)
  const add = async (text, platform = 'qq', actor = '小禾', group = false) =>
    (await ipc({ op: 'example', platform, actor, text, group })).inbox.letters[0]
  const unknown = async (id, text) => {
    const { review } = await ipc({ op: 'reply', id, text, simulateUnknown: true })
    const { inbox } = await ipc({ op: 'confirm', id, token: review.token })
    assert.equal(inbox.letters.find((m) => m.id === id).state, 'unknown')
  }
  const tick = async (ms) => {
    await page.evaluate((delta) => {
      const old = Date.now
      Date.now = () => old() + delta
    }, ms)
    await app.evaluate(({ powerMonitor }, delta) => {
      const old = Date.now
      Date.now = () => old() + delta
      powerMonitor.emit('resume')
    }, ms)
  }
  const snap = async (name) => {
    if (!process.env.SU7_SHOTS) return
    await q('.toast').waitFor({ state: 'hidden' })
    await page.evaluate(async () => {
      await document.fonts.ready
      await Promise.allSettled(
        document
          .getAnimations()
          .filter((a) => a.playState === 'running' && a.effect?.getComputedTiming().endTime < 1000)
          .map((a) => a.finished),
      )
    })
    await shot('mail-' + name)
  }
  const replyFocus = () =>
    page.waitForFunction(() => document.activeElement?.matches('textarea[aria-label="回复内容"]'))
  return {
    root,
    field,
    items,
    platform,
    current,
    list,
    reader,
    tag,
    key,
    choice,
    opened,
    read,
    idle,
    device,
    enable,
    bind,
    enter,
    escape,
    count,
    add,
    unknown,
    tick,
    snap,
    replyFocus,
  }
}

export const mailSizes = [
  [720, 550],
  [720, 600],
  [720, 640],
  [720, 675],
  [720, 691],
  [720, 692],
  [720, 693],
  [720, 800],
  [760, 560],
  [800, 600],
  [829, 650],
  [830, 690],
  [831, 650],
  [900, 710],
  [1024, 768],
  [1440, 900],
]

// Delay reads, local drafts or either side of a cleanup in the temporary host.
// Keep the real sender checks and handler in place.
export async function inboxReadGate({ app, page }) {
  await app.evaluate(({ ipcMain }) => {
    const channel = 'companion:social'
    // Only in this disposable Electron process, with the project's pinned
    // runtime. Restore the original handler before the test process exits.
    const handler = ipcMain._invokeHandlers.get(channel)
    if (typeof handler !== 'function') throw Error('找不到收件箱处理函数')
    const gate = (globalThis.mailTest = {
      next: null,
      ops: [],
      calls: [],
      clears: [],
      reviews: new Map(),
      completed: [],
      confirmations: [],
      delayed: [],
      waiting: null,
      closed: [],
      badge: null,
      release: null,
      finished: 0,
      restore: () => ipcMain._invokeHandlers.set(channel, handler),
    })
    const hold = async () => {
      await new Promise((done) => {
        gate.release = done
      })
      gate.finished++
    }
    ipcMain._invokeHandlers.set(channel, async (event, c) => {
      gate.ops.push(c.op)
      if (c.op === 'clearDone') gate.clears.push({ ids: [...c.ids], version: c.version })
      // In-memory identifiers only. Never record credentials, tokens or text.
      if (['draft', 'confirm', 'reply', 'reviewReply', 'demoDrop', 'demo'].includes(c.op))
        gate.calls.push({ op: c.op, id: c.id, platform: c.platform, replace: c.replaceIds })
      if (c.op === 'cancel') gate.closed.push(c.id)
      // Hold reviews independently. 'result' commits before holding the response.
      const slot = c.op === 'reviewReply' && gate.reviews.get(c.id)
      if (slot && !slot.started) {
        slot.started = true
        const run = async () => {
          const response =
            slot.mode === 'fail'
              ? { ...(await handler(event, { op: 'read' })), error: '模拟保存前失败' }
              : await handler(event, c)
          gate.completed.push({ id: c.id, version: response.inbox.version, error: !!response.error })
          return response
        }
        const result = slot.mode === 'result' ? await run() : undefined
        await new Promise((resolve) => {
          slot.resume = resolve
        })
        try {
          return result ?? (await run())
        } finally {
          slot.done()
        }
      }
      const draft = gate.next === 'draft' || gate.next === 'draftError' || gate.next === 'draftRequest'
      const review = ['reviewRequest', 'reviewResult', 'reviewError'].includes(gate.next)
      const cleanup = gate.next === 'clearResult' || gate.next === 'clearRequest'
      const single = gate.next === 'discardRequest' || gate.next === 'discardResult'
      const reconnect = gate.next === 'reconnectRequest' || gate.next === 'reconnectResult'
      if (c.op === 'badge' && gate.next === 'secondBadge') {
        gate.next = 'badge'
        return handler(event, c)
      }
      const target =
        gate.next === 'badge' || gate.next === 'secondBadge'
          ? 'badge'
          : review
            ? 'reviewReply'
            : reconnect
              ? 'demo'
              : single
                ? 'discard'
                : cleanup
                  ? 'clearDone'
                  : draft
                    ? 'confirm'
                    : 'read'
      const gated = c.op === target && gate.next
      if (gated) gate.next = null
      if (gated === 'clearRequest' || gated === 'discardRequest' || gated === 'reconnectRequest') {
        await hold()
        return handler(event, c)
      }
      if (gated === 'reviewError') {
        // Simulate a local failure before recording anything. Keep a real snapshot.
        await hold()
        return { ...(await handler(event, { op: 'read' })), error: '本机测试未能保存核实结果' }
      }
      const before = gated === 'draftRequest' || gated === 'reviewRequest'
      const task = before ? hold().then(() => handler(event, c)) : handler(event, c)
      if (before) gate.waiting = task
      const response = await task
      if (c.op === 'confirm') gate.confirmations.push({ id: c.id, error: !!response.error })
      if (!gated) return response
      if (draft || review) {
        gate.delayed.push({
          op: c.op,
          id: c.id,
          version: response.inbox.version,
          error: !!response.error,
          draft: typeof response.draft === 'string',
        })
        if (before) return response
      }
      if (gated === 'badge') gate.badge = response
      if (draft && typeof response.draft !== 'string') throw Error('预期本地拟稿结果')
      if (gated === 'error') return { ...response, error: '本机测试读取失败' }
      if (gated.changeOutcome) {
        const row = response.inbox.letters.find((m) => m.id === gated.changeOutcome)
        if (row?.outcome !== 'seen') throw Error('预期已核实的模拟来信')
        row.outcome = 'missing'
        return response
      }
      if (gated.moveToWeixin) {
        // Corrupt a single test snapshot only. The real hub keeps the original QQ row.
        const row = response.inbox.letters.find((m) => m.id === gated.moveToWeixin)
        if (row?.platform !== 'qq') throw Error('预期模拟 QQ 来信')
        row.platform = 'weixin'
        if (gated.unknown) row.state = 'unknown'
        return response
      }
      if (gated === 'replace') {
        response.inbox.letters[0].peer = '另一个群'
        return response
      }
      await hold()
      if (gated === 'draftError') return { inbox: response.inbox, error: '上一封拟稿失败' }
      return response
    })
  })
  const gate = async (next = 'pause') => {
    const armed = await app.evaluate((_, next) => {
      const g = globalThis.mailTest
      if (g.release || g.next) return false
      g.next = next
      return true
    }, next)
    assert.ok(armed)
  }
  const ops = () => app.evaluate(() => [...globalThis.mailTest.ops])
  const held = async () => {
    const end = Date.now() + 5000
    while (!(await app.evaluate(() => !!globalThis.mailTest.release))) {
      assert.ok(Date.now() < end, '未等到延迟回包')
      await new Promise((done) => setTimeout(done, 20))
    }
  }
  const release = async () => {
    const ok = await app.evaluate(async () => {
      const g = globalThis.mailTest
      if (!g.release) return false
      const done = g.release
      g.release = null
      done()
      // A request held before execution must actually finish before UI checks.
      await g.waiting
      g.waiting = null
      return true
    })
    assert.ok(ok)
    await page.evaluate(
      () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
    )
  }

  const restore = () =>
    app.evaluate(() => {
      const g = globalThis.mailTest
      g.restore()
      return g.finished
    })
  const closedLetters = () => app.evaluate(() => [...globalThis.mailTest.closed])
  const heldBadge = () => app.evaluate(() => globalThis.mailTest.badge)
  const calls = () => app.evaluate(() => globalThis.mailTest.calls)
  const delayed = () => app.evaluate(() => globalThis.mailTest.delayed)
  const pauseReview = async (id, mode = 'request') => {
    assert.ok(['request', 'fail', 'result'].includes(mode))
    await app.evaluate(
      (_, { id, mode }) => {
        const slots = globalThis.mailTest.reviews
        if (slots.has(id)) throw Error('重复挂起')
        const slot = { mode }
        slot.finished = new Promise((resolve) => {
          slot.done = resolve
        })
        slots.set(id, slot)
      },
      { id, mode },
    )
    return {
      held: async () => {
        const end = Date.now() + 5000
        while (!(await app.evaluate((_, id) => !!globalThis.mailTest.reviews.get(id)?.resume, id))) {
          assert.ok(Date.now() < end, '没有收到原信核实请求')
          await new Promise((done) => setTimeout(done, 20))
        }
      },
      release: async () => {
        await app.evaluate(async (_, id) => {
          const slots = globalThis.mailTest.reviews
          const slot = slots.get(id)
          slot.resume()
          await slot.finished
          slots.delete(id)
        }, id)
        await page.evaluate(
          () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
        )
      },
    }
  }
  const completed = () => app.evaluate(() => globalThis.mailTest.completed)
  return {
    gate,
    ops,
    held,
    release,
    restore,
    closedLetters,
    heldBadge,
    calls,
    clears: () => app.evaluate(() => globalThis.mailTest.clears),
    delayed,
    pauseReview,
    completed,
    confirmations: () => app.evaluate(() => globalThis.mailTest.confirmations),
  }
}

export function mailControlFit(scope) {
  return scope.evaluate(async (host) => {
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))
    const problems = []
    let hits = 0
    const outer = host.getBoundingClientRect()
    if (outer.x < 0 || outer.y < 0 || outer.right > innerWidth + 1 || outer.bottom > innerHeight + 1)
      problems.push('窗口越界')
    for (const e of [host, ...host.querySelectorAll('*')]) {
      if (!(e instanceof HTMLElement) || !e.clientWidth || e.matches('option,.clip,input')) continue
      const scrollable = e.matches(
        '.mail-dial-list,.mail-dial-text,.dial-results,.dial-detail,.suggestion-text,.clear-preview,.replace-list',
      )
      if (e.scrollWidth > e.clientWidth + 2 || (!scrollable && e.scrollHeight > e.clientHeight + 2))
        problems.push([
          e.className || e.tagName,
          e.scrollWidth,
          e.clientWidth,
          e.scrollHeight,
          e.clientHeight,
        ])
    }
    for (const e of host.querySelectorAll('button:enabled,select:enabled,input:enabled')) {
      if (e.matches('[role=option]:not([aria-selected=true])')) continue
      const r = e.getBoundingClientRect()
      if (!e.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)))
        problems.push(['遮挡', e.textContent.slice(0, 20)])
      else hits++
    }
    return { problems, hits }
  })
}
