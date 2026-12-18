// Isolated desktop chat. Confirm the editor cannot send to a model or another application.
import assert from 'node:assert/strict'
import { offlineWindow } from './offline-window.mjs'

await offlineWindow('phrases', async ({ page, q, click, btn, visible, shot, size }) => {
  const draft = q('.composer textarea')
  const search = page.getByLabel('搜索常用语', { exact: true })
  const label = (name) => page.getByLabel(name, { exact: true })
  const drawer = q('dialog[aria-label="聊天常用语"]')
  const open = async () => {
    await q('.tools .phrase-trigger').click()
    await visible(btn('新建常用语'))
    await page.waitForFunction(() => !!document.querySelector('.phrase-list .phrase-insert'))
  }
  const close = async () => {
    await drawer.getByTitle('关闭', { exact: true }).click()
    await drawer.waitFor({ state: 'hidden' })
  }
  const read = () => page.evaluate(async () => (await window.companion.run({ op: 'read' })).state)
  const focus = () => page.waitForFunction(() => document.activeElement?.matches('.composer textarea'))
  const selection = (a, b) =>
    draft.evaluate(
      (el, [start, end]) => {
        el.focus()
        el.setSelectionRange(start, end)
      },
      [a, b],
    )
  const range = () => draft.evaluate((el) => [el.selectionStart, el.selectionEnd])
  const mod = process.platform === 'darwin' ? 'Meta' : 'Control'
  const title = '把计划拆小'
  const first = '帮我把这周的目标分成三步。\n先告诉我今天可以从哪一步开始。'
  const edited = first.replace('三步', '两步')
  const before = '🌻 今天：'
  const after = ' 晚上再来复盘。'
  const original = before + first + after
  const name2 = 'HTTP 排查'
  await size(1180, 800)
  await draft.fill(original)
  await selection(before.length, before.length + first.length)
  await open()
  await click('从选区创建')
  assert.equal(await label('正文').inputValue(), first)
  await label('标题').fill(title)
  await label('置顶').check()
  await click('保存')
  await visible(btn('取消置顶 ' + title))
  await click('新建常用语')
  await label('标题').fill(name2)
  const note = '请定位 429 的原因，把服务端与客户端的处理分开说。'
  await label('正文').fill(note)
  await click('保存')
  await visible(btn('插入 ' + name2))
  assert.equal(await q('.phrase-insert').first().getAttribute('aria-label'), '插入 ' + title)
  await shot('phrases')
  await click('编辑 ' + title)
  await label('正文').fill(edited)
  await click('保存')
  await visible(q('.phrase-insert').filter({ hasText: '分成两步' }))
  await close()
  assert.equal(await draft.inputValue(), original)
  assert.equal((await read()).lines.length, 0)
  console.log('通过 · 选区与多行正文、新建、置顶和编辑，原草稿和消息列表不变')

  await selection(before.length, before.length + first.length)
  await draft.press(mod + '+/')
  await visible(btn('插入 ' + title))
  await search.fill('拆小 今天')
  assert.equal(await q('.phrase-insert').count(), 1)
  await search.press('ArrowDown')
  await page.keyboard.down('Enter')
  await focus()
  await page.keyboard.down('Enter')
  await page.keyboard.up('Enter')
  assert.equal(await draft.inputValue(), before + edited + after)
  assert.deepEqual(await range(), [before.length + edited.length, before.length + edited.length])
  assert.equal((await read()).lines.length, 0)
  await draft.press(mod + '+z')
  await page.waitForFunction(
    ([a, b]) => {
      const e = document.querySelector('.composer textarea')
      return e.selectionStart === a && e.selectionEnd === b
    },
    [before.length, before.length + first.length],
  )
  assert.equal(await draft.inputValue(), original)
  await selection(original.length, original.length)
  await open()
  await search.fill('ｈｔｔｐ ４２９')
  await search.press('Enter')
  await focus()
  assert.equal(await draft.inputValue(), original + note)
  // Replacing the selection with identical text must still restore it on undo.
  await selection(original.length, original.length + note.length)
  await open()
  await click('插入 ' + name2)
  await focus()
  assert.deepEqual(await range(), [original.length + note.length, original.length + note.length])
  await draft.press(mod + '+z')
  assert.deepEqual(await range(), [original.length, original.length + note.length])
  assert.equal(await draft.inputValue(), original + note)
  assert.equal((await read()).lines.length, 0)
  console.log('通过 · 快捷键、全角分词搜索、选择与回车插入，长按不自动发送，撤销恢复原文与选区')

  await click('编程')
  await visible(q('.modes button[aria-pressed=true]').filter({ hasText: '编程' }))
  await size(720, 550)
  await open()
  await visible(btn('插入 检查边界'))
  await visible(btn('插入 ' + title))
  await shot('phrases-small')
  await click('插入 ' + title)
  await focus()
  assert.equal(await draft.inputValue(), edited)
  await q('.person[title="澄海"]').click()
  await visible(q('.person.active[title="澄海"]'))
  await open()
  assert.equal(await btn('插入 ' + title).count(), 0)
  await close()
  await q('.person[title="白龙星遥"]').click()
  await visible(q('.person.active[title="白龙星遥"]'))
  await click('陪伴')
  await visible(q('.modes button[aria-pressed=true]').filter({ hasText: '陪伴' }))
  assert.equal(await draft.inputValue(), original + note)
  await page.reload()
  await visible(draft)
  await open()
  await visible(btn('取消置顶 ' + title))
  await visible(btn('插入 ' + name2))
  assert.equal((await read()).lines.length, 0)
  console.log('通过 · 同角色跨模式共用常用语、各自草稿独立、换角色隔离、重载后保留和最小窗口')

  await click('新建常用语')
  await label('标题').fill('ＨＴＴＰ 排查')
  await label('正文').fill('同名校验')
  await click('保存')
  await visible(q('dialog [role=alert]').filter({ hasText: '相同标题' }))
  await click('取消')
  await click('删除 ' + title)
  await click('取消')
  await visible(btn('插入 ' + title))
  await click('删除 ' + title)
  await click('确认删除')
  await visible(btn('插入 ' + name2))
  assert.equal(await btn('插入 ' + title).count(), 0)
  await close()
  const big = '字'.repeat(99999)
  await draft.fill(big)
  await open()
  await click('插入 ' + name2)
  await visible(q('dialog [role=alert]').filter({ hasText: '超过 100000' }))
  await close()
  assert.equal(await draft.inputValue(), big)
  assert.equal((await read()).lines.length, 0)
  console.log('通过 · 重复标题拒绝、取消与确认删除、草稿超限整段保留，无模型或平台请求')
})
