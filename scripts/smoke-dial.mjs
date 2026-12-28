// Test the virtual controls against the same dispatcher used by the SU7, in a throwaway profile.
import assert from 'node:assert/strict'
import { offlineWindow } from './offline-window.mjs'

await offlineWindow('dial', async (ctx) => {
  const { q, visible, click, btn, size, shot } = ctx
  let { page } = ctx
  const run = async (cmd) => {
    const result = await page.evaluate((c) => window.companion.run(c), cmd)
    assert.equal(result.error, undefined)
    return result.state
  }
  const read = () => run({ op: 'read' })
  const draft = () => q('.composer textarea')
  const key = (n) => q('.keys button').nth(n - 1)
  const panel = () => q('.su7-device')
  const device = async () => {
    await q('.navfoot button').filter({ hasText: 'SU7 设备' }).click()
    await visible(panel())
  }
  const picker = () => q('dialog[open]:has(.dial-picker)')
  const choices = () => picker().locator('.dial-choice[role="option"]')
  const search = () => picker().locator('input[type="search"]')
  const selected = (text) =>
    visible(picker().locator('.dial-choice[aria-selected=true]').filter({ hasText: text }))
  const dial = (title) => picker().getByTitle(title, { exact: true }).click()
  const open = async (n) => {
    await key(n).click()
    await visible(picker())
    assert.equal(await picker().getAttribute('aria-label'), n === 3 ? '聊天常用语' : '续聊清单')
  }
  const closed = async () => {
    await picker().waitFor({ state: 'hidden' })
    await panel().waitFor({ state: 'hidden' })
    await page.waitForFunction(() => document.activeElement?.matches('.composer textarea'))
  }
  const mapping = ['continue', 'stop', 'phrases', 'prev', 'confirm', 'next', 'resume', 'none', 'none']
  const before = '周六去看展，'
  const replace = '待补充'
  const after = ' 🌿'
  const original = before + replace + after
  const phrase = '推荐一个适合慢慢逛的展。\n  顺便说说怎么走。'
  const inserted = before + phrase + after
  const select = () =>
    draft().evaluate(
      (el, [a, b]) => {
        el.focus()
        el.setSelectionRange(a, b)
      },
      [before.length, before.length + replace.length],
    )
  await size(1180, 800)
  const initial = await read()
  assert.equal(initial.service, 'demo')
  await draft().fill(original)
  await device()
  await page.getByLabel('启用虚拟九键与旋钮').click()
  await visible(panel().locator('.keys button[data-action=continue]:enabled'))
  await panel().locator('summary').click()
  for (const n of [3, 7]) {
    await page.getByLabel('K0' + n + ' 映射', { exact: true }).selectOption(mapping[n - 1])
    await visible(panel().locator('button[data-action="' + mapping[n - 1] + '"]'))
  }
  await panel().locator('summary').click()
  assert.deepEqual((await read()).mapping, mapping)
  assert.ok((await key(8).isDisabled()) && (await key(9).isDisabled()))
  // Dispatch without transferring focus, as a physical button would do during composition.
  await select()
  await draft().dispatchEvent('compositionstart')
  for (const n of [3, 7, 1]) await key(n).dispatchEvent('click')
  await draft().dispatchEvent('compositionend')
  assert.equal(await q('dialog[open]').count(), 0)
  assert.equal((await read()).lines.length, 0)
  await open(7)
  await visible(picker().locator('.dial-empty'))
  await search().press('Enter')
  await visible(picker())
  await page.keyboard.press('Escape')
  await picker().waitFor({ state: 'hidden' })
  await visible(panel())
  assert.equal(await draft().inputValue(), original)
  console.log('通过 · 自定义 K03、K07，保留 K08、K09，模拟中文组字不唤起或发送，空清单回车与 Esc 取消')

  const save = (scope, title, text) =>
    run({ op: 'phrases', action: 'save', person: initial.person, scope, title, text, pinned: true })
  await save('chat', '看展路线', phrase)
  await save('reply', '约好时间', '我会准时到。')
  await select()
  await open(3)
  await selected('看展路线')
  assert.equal(await choices().count(), 5)
  assert.doesNotMatch(await picker().innerText(), /约好时间|我会准时到/)
  await dial('顺时针旋转')
  await selected('帮我理一理')
  await dial('逆时针旋转')
  await selected('看展路线')
  // The underlying panel is inert to the mouse. Exercise its mapped events without changing focus.
  await key(6).dispatchEvent('click')
  await selected('帮我理一理')
  await key(4).dispatchEvent('click')
  await selected('看展路线')
  await key(1).dispatchEvent('click')
  assert.equal((await read()).lines.length, 0)
  assert.equal(await draft().inputValue(), original)
  await shot('dial-phrases')
  await search().fill('没有这个词')
  await visible(picker().locator('.dial-empty'))
  await key(5).dispatchEvent('click')
  await visible(picker())
  await picker().getByRole('button', { name: '取消', exact: true }).click()
  await picker().waitFor({ state: 'hidden' })
  assert.equal(await draft().inputValue(), original)
  await select()
  await open(3)
  await search().fill('看展')
  await selected('看展路线')
  await search().dispatchEvent('compositionstart')
  await key(5).dispatchEvent('click')
  await search().press('Enter')
  await visible(picker())
  assert.equal(await draft().inputValue(), original)
  await search().dispatchEvent('compositionend')
  await dial('按下旋钮')
  await closed()
  assert.equal(await draft().inputValue(), inserted)
  const caret = before.length + phrase.length
  assert.deepEqual(await draft().evaluate((el) => [el.selectionStart, el.selectionEnd]), [caret, caret])
  await draft().press('ControlOrMeta+z')
  assert.equal(await draft().inputValue(), original)
  assert.deepEqual(await draft().evaluate((el) => [el.selectionStart, el.selectionEnd]), [
    before.length,
    before.length + replace.length,
  ])
  assert.equal((await read()).lines.length, 0)
  console.log(
    '通过 · 旋钮和 K04、K06 预选，社交回复隔离，空搜索与组字保护，确认替换选区，撤销恢复原文及选区',
  )

  const full = '长'.repeat(100000)
  await draft().fill(full)
  await device()
  await open(3)
  await selected('看展路线')
  await search().press('Enter')
  await visible(picker().getByText(/插入后超过/))
  assert.equal(await draft().inputValue(), full)
  await search().fill('路线')
  await search().press('Escape')
  await picker().waitFor({ state: 'hidden' })
  await open(3)
  await selected('看展路线')
  await key(3).dispatchEvent('click')
  await picker().waitFor({ state: 'hidden' })
  await page.getByTitle('关闭面板', { exact: true }).click()
  assert.equal(await draft().inputValue(), full)
  console.log('通过 · 十万字草稿拒绝超长插入，带筛选词按 Esc 或再次按下映射键取消，无消息发送')

  const send = async (text) => {
    await draft().fill(text)
    await page.getByTitle('发送', { exact: true }).click()
    const question = q('article.mine').filter({ hasText: text })
    await visible(question)
    await visible(q('article.theirs[data-status=done]'))
    const state = await read()
    assert.equal(state.lines.length, 2)
    assert.equal(state.lines[0].content, text)
    return state
  }
  const first = await send('周末看展怎么安排？')
  await click('留到下次')
  await page.getByLabel('续聊便签', { exact: true }).fill('带上学生证')
  await click('保存到续聊')
  await visible(btn('已留存'))
  const personalDraft = '下午四点前要到家。'
  const codeDraft = '还需要补一个测试。'
  await draft().fill(personalDraft)
  await click('编程')
  await visible(q('.modes button[aria-pressed=true]').filter({ hasText: '编程' }))
  const code = await send('怎么处理数组越界？')
  await draft().fill(codeDraft)
  await size(720, 550)
  await device()
  await open(7)
  await selected('周末看展')
  assert.equal(await choices().count(), 2)
  await size(720, 550)
  await shot('dial-resume-small')
  await search().press('ArrowDown')
  await selected('数组越界')
  await search().press('ArrowUp')
  await selected('周末看展')
  assert.equal((await read()).room, code.room)
  assert.equal(await draft().inputValue(), codeDraft)
  await key(5).dispatchEvent('click')
  await closed()
  await visible(q('#line-' + first.lines[0].id + '.mine.found'))
  assert.equal((await read()).room, first.room)
  assert.deepEqual((await read()).lines, first.lines)
  assert.equal(await draft().inputValue(), personalDraft)
  await click('编程')
  await visible(q('.modes button[aria-pressed=true]').filter({ hasText: '编程' }))
  assert.equal(await draft().inputValue(), codeDraft)
  assert.deepEqual((await read()).lines, code.lines)
  console.log('通过 · 720 × 550 标记与最近会话去重，方向键预选，K05 回到原提问，双方草稿和原问答不变')

  page = await ctx.restart()
  const restarted = await read()
  assert.deepEqual(restarted.mapping, mapping)
  assert.equal(restarted.virtual, true)
  assert.equal(restarted.dial, initial.dial)
  assert.equal(restarted.room, code.room)
  await device()
  await open(3)
  await selected('看展路线')
  await visible(choices().filter({ hasText: '检查边界' }))
  await search().fill('看展路线')
  await search().press('Enter')
  await closed()
  assert.equal(await draft().inputValue(), phrase)
  assert.deepEqual((await read()).lines, code.lines)
  await q('.person[title="澄海"]').click()
  await visible(q('.person.active[title="澄海"]'))
  await device()
  await open(7)
  await visible(picker().locator('.dial-empty'))
  assert.doesNotMatch(await picker().innerText(), /周末看展|数组越界|学生证/)
  await page.keyboard.press('Escape')
  await picker().waitFor({ state: 'hidden' })
  await open(3)
  await visible(choices().first())
  assert.equal(await choices().count(), 4)
  assert.doesNotMatch(await picker().innerText(), /看展路线/)
  assert.equal((await read()).lines.length, 0)
  console.log('通过 · 重启恢复自定义键位与旋钮设置，回车仅插入草稿，切换角色隔离短语和续聊，无网络请求')

  await page.keyboard.press('Escape')
  await picker().waitFor({ state: 'hidden' })
  // Keep both replies open until the picker is ready. Only synthesize these
  // requests in memory. offlineWindow still rejects all other network access.
  const questions = ['帮我排查这一段代码的边界问题', '我想再看看这个程序的错误，请说明完整的排查步骤']
  const prefix = '先确认'
  const suffix = '空数组和末尾元素的下标。'
  const baseUrl = 'http://127.0.0.1:0/v1'
  await ctx.app.evaluate(
    (_, { baseUrl, questions, prefix }) => {
      const blocked = globalThis.fetch
      const wire = (globalThis.dialStream = { count: 0 })
      const packet = (content) =>
        Buffer.from('data: ' + JSON.stringify({ choices: [{ delta: { content } }] }) + '\n\n')
      globalThis.fetch = async (url, init) => {
        if (
          url !== baseUrl + '/chat/completions' ||
          init?.method !== 'POST' ||
          wire.count >= questions.length
        )
          return blocked(url, init)
        const { messages, stream, model } = JSON.parse(init.body)
        if (!stream || model !== 'dial-test' || messages.at(-1).content !== questions[wire.count])
          return blocked(url, init)
        wire.count++
        wire.signal = init.signal
        const body = new ReadableStream({
          start(controller) {
            controller.enqueue(packet(prefix))
            wire.finish = (text) => {
              controller.enqueue(packet(text))
              controller.enqueue(Buffer.from('data: [DONE]\n\n'))
              controller.close()
            }
            init.signal.addEventListener('abort', () => controller.error(init.signal.reason), {
              once: true,
            })
          },
        })
        return new Response(body, { headers: { 'Content-Type': 'text/event-stream' } })
      }
    },
    { baseUrl, questions, prefix },
  )
  await run({ op: 'saveService', form: { name: '拨盘测试', model: 'dial-test', baseUrl } })
  await page.reload()
  await visible(q('.model').getByText('dial-test', { exact: true }))
  const ask = async (index) => {
    const question = questions[index]
    await draft().fill(question)
    await page.getByTitle('发送', { exact: true }).click()
    if (index === 0) await click('带入上下文发送')
    await visible(q('article.theirs[data-status=stream]').filter({ hasText: prefix }))
    await device()
    await open(7)
    await selected(question)
    assert.ok(await picker().getByRole('button', { name: '回到原文' }).isDisabled())
  }
  await ask(0)
  await ctx.app.evaluate((_, text) => globalThis.dialStream.finish(text), suffix)
  await visible(q('article.theirs[data-status=done]'))
  const fresh = (await read()).lines.at(-1).content
  assert.equal(fresh, prefix + suffix)
  assert.ok(fresh.length > 2)
  await visible(picker().locator('.dial-detail').filter({ hasText: fresh }))
  assert.ok(await picker().getByRole('button', { name: '回到原文' }).isEnabled())
  await search().fill(fresh)
  await selected('帮我排查')
  await visible(picker().locator('.dial-detail').filter({ hasText: fresh }))
  await search().press('Escape')
  await picker().waitFor({ state: 'hidden' })
  await page.getByTitle('关闭面板', { exact: true }).click()
  await ask(1)
  await picker().getByRole('button', { name: '停止生成' }).click()
  await visible(q('article.theirs[data-status=stopped]'))
  await visible(picker())
  assert.equal((await read()).lines.length, 4)
  assert.equal(await ctx.app.evaluate(() => globalThis.dialStream.count), 2)
  assert.ok(await ctx.app.evaluate(() => globalThis.dialStream.signal.aborted))
  console.log('通过 · 生成时禁止切换，完成后清单自动刷新可检索回答，使用弹窗内停止按钮可中止回复')
})
