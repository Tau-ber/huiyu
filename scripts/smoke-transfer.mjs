// Each run has its own profile, synthetic phrases, files and random password.
// The dialog stubs supply file paths only. Encoding and restoring use the app.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { offlineWindow } from './offline-window.mjs'

await offlineWindow('transfer', async ({ app, page, q, btn, click, visible, size, shot }) => {
  await page.route(/^https?:\/\//, (route) => route.abort())
  const password = randomUUID()
  const dir = await app.evaluate(({ app }) => app.getPath('userData'))
  const dialog = (title) => page.getByRole('dialog', { name: title, exact: true })
  const checkbox = (name) => page.getByRole('checkbox', { name, exact: true })
  const gone = (locator) => locator.waitFor({ state: 'hidden' })
  const capture = async (name) => {
    if (!process.env.SU7_SHOTS) return
    await gone(q('.toast'))
    await shot(name)
  }
  const editor = q('.composer textarea')
  const command = async (c) => {
    const r = await page.evaluate((command) => window.companion.run(command), c)
    assert.equal(r.error, undefined)
    return r
  }
  const read = async () => (await command({ op: 'read' })).state
  const list = async (scope) =>
    (await command({ op: 'phrases', action: 'list', person: (await read()).person, scope })).phrases
  const contents = (items) => items.map(({ title, text, pinned }) => ({ title, text, pinned }))
  const save = async (scope, title, text, pinned = false) => {
    const person = (await read()).person
    await command({ op: 'phrases', action: 'save', person, scope, title, text, pinned })
  }
  const send = async (text) => {
    await editor.fill(text)
    await page.getByTitle('发送', { exact: true }).click()
    await visible(q('article.theirs[data-status=done]'))
  }
  const panel = async () => {
    await q('.who').click()
    await click('外观与备份')
    await visible(btn('导出加密备份'))
  }
  const file = (name) => join(dir, name + '.su7')
  async function useFile(name) {
    await app.evaluate(({ dialog }, path) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: path })
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] })
    }, file(name))
  }
  const chat = '聊天常用语'
  const reply = '社交常用回复'
  const passwords = q('dialog input[type=password]')
  const enterPassword = async (n) => {
    assert.equal(await passwords.count(), n)
    // Avoid Playwright fill logs containing the test password.
    await passwords.evaluateAll((nodes, value) => {
      for (const node of nodes) node.value = value
    }, password)
  }
  const fits = async () => {
    assert.deepEqual(
      await page.evaluate(() =>
        [
          ...document.querySelectorAll(
            'dialog[open], .su7-archive, .transfer-list, .transfer-preview, .pane',
          ),
        ]
          .filter((el) => el.scrollWidth > el.clientWidth + 2)
          .map((el) => el.className || el.tagName),
      ),
      [],
    )
  }
  async function exportBackup(name, scopes) {
    await useFile(name)
    await click('导出加密备份')
    await visible(dialog('设置备份密码'))
    for (const label of [chat, reply]) {
      await visible(checkbox(label))
      assert.equal(await checkbox(label).isChecked(), false)
      if (scopes.includes(label)) await checkbox(label).check()
    }
    await fits()
    if (scopes.length === 2) {
      assert.ok(await passwords.evaluateAll((nodes) => nodes.every((el) => !el.value)))
      await capture('transfer-export')
    }
    await enterPassword(2)
    await click('加密并保存')
    await gone(dialog('设置备份密码'))
    const bytes = readFileSync(file(name))
    assert.equal(bytes.subarray(0, 7).toString(), 'SU7LOCK')
    for (const secret of [password, '工期评估', '等我核实', '海边骑车']) assert.ok(!bytes.includes(secret))
  }
  const preview = dialog('预览私人备份')
  const merge = dialog('只导入常用语')
  async function unlock(name) {
    await useFile(name)
    await click('从备份恢复角色')
    await visible(dialog('解锁私人备份'))
    await enterPassword(1)
    await click('解锁并预览')
    await visible(preview)
    assert.equal(await passwords.count(), 0)
    await fits()
  }
  async function selectPhrases() {
    await click('只导入常用语')
    await visible(merge)
    await visible(checkbox(chat + ' 工期评估'))
    assert.ok(await btn('确认导入常用语').isDisabled())
    await fits()
  }
  async function cancel() {
    await click('取消')
    await gone(q('dialog[open]'))
  }

  await size(1180, 800)
  await send('周末想和朋友一起去海边骑车。')
  await save('chat', '复盘清单', '按进度、难点和下一步整理一份清单。')
  await save('chat', '整理思路', '我先说说想法，请等我说完再提建议。')
  await save('chat', '工期评估', '帮我估算时间。\n  单独列出需要等别人的环节。', true)
  await save('reply', '道谢', '谢谢你整理的材料，我收到了。')
  await save('reply', '等我核实', '我先把手头的记录核实一下，晚点回复你。', true)
  const original = await read()
  const chats = await list('chat')
  const replies = await list('reply')
  assert.equal(chats.length, 3)
  assert.equal(replies.length, 2)
  await panel()
  await exportBackup('chat-only', [chat])
  await unlock('chat-only')
  await visible(preview.getByText(/聊天常用语 3 条.*社交常用回复 0 条/))
  await selectPhrases()
  assert.ok(await checkbox('全选' + chat).isDisabled())
  assert.equal(await checkbox(reply + ' 等我核实').count(), 0)
  assert.equal(await checkbox(reply + ' 道谢').count(), 0)
  await click('返回预览')
  await cancel()
  assert.deepEqual(await list('chat'), chats)
  assert.deepEqual(await list('reply'), replies)
  assert.equal((await read()).people.length, original.people.length)
  console.log('通过 · 加密导出默认不选，单独勾选聊天后解锁仅见聊天短语，取消不修改原角色')

  await exportBackup('both', [chat, reply])
  await unlock('both')
  const details = preview.getByText(/聊天常用语 3 条.*社交常用回复 2 条/)
  await details.click()
  await visible(preview.getByText('复盘清单', { exact: true }))
  await visible(preview.getByText('等我核实', { exact: true }))
  await fits()
  await details.click()
  await capture('transfer-preview')
  await click('恢复为新角色')
  await gone(q('aside'))
  const restored = await read()
  assert.notEqual(restored.person, original.person)
  assert.equal(restored.people.length, original.people.length + 1)
  assert.equal(restored.service, 'demo')
  assert.deepEqual(
    restored.lines.map((l) => l.content),
    original.lines.map((l) => l.content),
  )
  for (const [scope, source] of [
    ['chat', chats],
    ['reply', replies],
  ]) {
    const result = await list(scope)
    assert.deepEqual(contents(result), contents(source))
    assert.ok(
      result.every((item) => !source.some((old) => old.id === item.id || old.revision === item.revision)),
    )
  }
  console.log('通过 · 两类短语随独立角色恢复，顺序、缩进、换行和置顶保留，分配新的标识')

  await q('.person[title="澄海"]').click()
  await visible(q('.person.active[title="澄海"]'))
  await send('请给我的计算器程序写一个单元测试。')
  await command({ op: 'memory', text: '我喜欢用铅笔画草图', enabled: true })
  await command({
    op: 'saveService',
    form: { name: '离线验证', model: 'mock-local', baseUrl: 'http://127.0.0.1:8787/v1' },
  })
  await save('chat', '整理思路', '先给我一个最简单的例子。')
  await save('reply', '已收到', '谢谢你整理的材料，我收到了。')
  await page.reload()
  await visible(q('.person.active[title="澄海"]'))
  const target = await read()
  assert.notEqual(target.service, 'demo')
  assert.equal(target.memories.length, 1)
  const priorChat = await list('chat')
  const priorReply = await list('reply')
  const draft = '请不要覆盖我的草稿。'
  await editor.fill(draft)
  await panel()
  await unlock('both')
  await selectPhrases()
  const clashTitle = checkbox(chat + ' 整理思路')
  const clashText = checkbox(reply + ' 道谢')
  assert.ok(await clashTitle.isDisabled())
  assert.ok(await clashText.isDisabled())
  await visible(merge.getByText('标题相同', { exact: true }))
  await visible(merge.getByText('正文相同', { exact: true }))
  await checkbox('全选' + chat).check()
  assert.equal(await clashTitle.isChecked(), false)
  assert.equal(await checkbox(chat + ' 复盘清单').isChecked(), true)
  assert.equal(await checkbox(chat + ' 工期评估').isChecked(), true)
  await click('返回预览')
  await cancel()
  assert.deepEqual(await list('chat'), priorChat)
  assert.deepEqual(await list('reply'), priorReply)
  assert.equal(await editor.inputValue(), draft)
  console.log('通过 · 导入已有角色前识别同名、同正文，分组全选跳过重复，返回取消仍保留原列表和草稿')

  await size(720, 550)
  await unlock('both')
  await selectPhrases()
  await checkbox(chat + ' 复盘清单').check()
  await checkbox(reply + ' 等我核实').check()
  assert.equal(await checkbox(chat + ' 工期评估').isChecked(), false)
  await fits()
  await capture('transfer-small')
  await click('确认导入常用语')
  await gone(q('dialog[open]'))
  const result = await read()
  for (const key of [
    'people',
    'room',
    'rooms',
    'lines',
    'memories',
    'services',
    'service',
    'needsConsent',
    'person',
    'mode',
  ])
    assert.deepEqual(result[key], target[key], key)
  assert.equal(await editor.inputValue(), draft)
  const expectedChats = [chats.find((p) => p.title === '复盘清单'), ...priorChat]
  const expectedReplies = [replies[0], ...priorReply]
  assert.deepEqual(contents(await list('chat')), contents(expectedChats))
  assert.deepEqual(contents(await list('reply')), contents(expectedReplies))
  assert.deepEqual((await list('chat')).slice(1), priorChat)
  assert.deepEqual((await list('reply')).slice(1), priorReply)
  await page.reload()
  await visible(q('.person.active[title="澄海"]'))
  assert.deepEqual(contents(await list('chat')), contents(expectedChats))
  assert.deepEqual(contents(await list('reply')), contents(expectedReplies))
  // The original and the restored role still own separate complete lists.
  await command({ op: 'person', id: original.person })
  assert.deepEqual(await list('chat'), chats)
  assert.deepEqual(await list('reply'), replies)
  await command({ op: 'person', id: restored.person })
  assert.deepEqual(contents(await list('chat')), contents(chats))
  assert.deepEqual(contents(await list('reply')), contents(replies))
  const db = join(dir, 'companion.sqlite')
  assert.ok(existsSync(db))
  for (const path of [db, db + '-wal', db + '-journal']) {
    if (existsSync(path)) assert.ok(!readFileSync(path).includes(password))
  }
  console.log(
    '通过 · 720 × 550 只导入勾选的两条，原会话、记忆、模型和草稿保留，重载后两份列表正确，无网络请求',
  )
})
