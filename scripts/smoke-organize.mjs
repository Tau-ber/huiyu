// Seed only the temporary local profile with simulated turns. No outside messages.
import assert from 'node:assert/strict'
import { offlineWindow } from './offline-window.mjs'

await offlineWindow('organize', async ({ page, visible, click, q, btn, shot, size }) => {
  async function run(command) {
    const result = await page.evaluate((c) => window.companion.run(c), command)
    assert.equal(result.error, undefined)
    return result
  }
  const read = async () => (await run({ op: 'read' })).state
  const { person, room, service } = await read()
  const marks = async () => (await run({ op: 'resume', person, action: 'list' })).resume.saved
  async function seed(where, text, note) {
    const { state, sent } = await run({ op: 'send', room: where, service, text })
    assert.equal(sent, true)
    assert.equal(state.lines.at(-2).content, text)
    const reply = state.lines.at(-1)
    await visible(q('#line-' + reply.id + '[data-status="done"]'))
    const finished = (await read()).lines.at(-1)
    assert.equal(finished.id, reply.id)
    assert.equal(finished.status, 'done')
    const line = state.lines.at(-2).id
    await run({ op: 'resume', person, room: where, action: 'save', line, note })
  }
  const title = '周末计划'
  await run({ op: 'rename', id: room, title })
  await seed(room, '给我一个十分钟散步时能做的观察小游戏。', '周六早上去河边找三种绿色。')
  await seed(room, '下雨天逛一家小店，你会怎么选？', '雨天备选，老街的书店。')
  const second = (await run({ op: 'new' })).state.room
  await run({ op: 'rename', id: second, title })
  await seed(second, '限定三种食材，帮我想一顿简单的晚餐。', '')
  const coding = (await run({ op: 'mode', mode: '编程' })).state.room
  await run({ op: 'rename', id: coding, title: '排查前端报错' })
  await seed(coding, 'TypeError: Cannot read properties of undefined，怎么排查？', '补上 API 空值测试。')
  await page.reload()
  const draft = q('.composer textarea')
  const unsent = '保留当前代码草稿'
  await draft.fill(unsent)
  const start = await read()
  const dialog = q('dialog[aria-label="续聊清单"]')
  const rows = q('.resume-row')
  const groups = q('.resume-group')
  const groupByRoom = async () => {
    await click('续聊')
    await dialog.getByRole('button', { name: '留到下次', exact: true }).click()
    await visible(rows.first())
    await click('按会话分组')
    await visible(groups.first())
  }
  const search = page.getByLabel('搜索续聊')
  const morning = rows.filter({ hasText: '散步时' })
  const dinner = rows.filter({ hasText: '晚餐' })
  const edit = page.getByLabel('编辑清单便签')
  const close = async () => {
    await dialog.getByTitle('关闭', { exact: true }).click()
    await dialog.waitFor({ state: 'hidden' })
  }
  await size(1160, 820)
  await groupByRoom()
  assert.equal(await groups.count(), 3)
  assert.equal(await groups.filter({ hasText: title }).count(), 2)
  assert.equal(await groups.last().locator('.resume-row').count(), 2)
  assert.ok((await groups.last().locator('.resume-row').first().innerText()).includes('散步时'))
  await groups.first().locator('.resume-heading').click()
  assert.equal(await rows.count(), 3)
  await shot('organize')
  await search.fill('ＡＰＩ')
  assert.equal(await rows.count(), 1)
  await search.clear()
  assert.equal(await rows.count(), 4)
  console.log('通过 · 同名会话分组、组内提问顺序、折叠、全半角搜索和清空筛选')

  await size(720, 550)
  await dinner.getByText('写便签').click()
  await edit.fill('取消这一句')
  await edit.press('Escape')
  await edit.waitFor({ state: 'hidden' })
  await visible(dialog)
  assert.equal((await marks()).find((m) => m.room === second).note, '')
  await dinner.getByText('写便签').click()
  await edit.fill('先看看冰箱里还有什么。')
  await click('保存便签')
  await visible(q('.resume-note').filter({ hasText: '先看看冰箱' }))
  await morning.getByText('编辑便签').click()
  const revised = '明早沿河边走一圈。\n带上相机，拍下三种绿色。'
  await edit.fill(revised)
  await edit.evaluate((el) => el.closest('section').scrollIntoView({ block: 'center' }))
  assert.equal(await search.isDisabled(), true)
  await shot('organize-edit')
  await click('保存便签')
  await visible(q('.resume-note').filter({ hasText: '带上相机' }))
  assert.equal((await marks())[0].note, revised)
  assert.equal((await read()).room, coding)
  assert.equal(await draft.inputValue(), unsent)
  console.log('通过 · 跨模式直接补写与修改便签，取消编辑、保存换行、原会话和草稿保持不变')

  const mode = page.getByLabel('续聊模式')
  await mode.selectOption('陪伴')
  await groups.filter({ hasText: '晚餐' }).locator('.resume-heading').click()
  await click('整理')
  await click('全选这 2 条')
  assert.equal(await q('.resume-row.picked').count(), 2)
  assert.equal(await mode.isDisabled(), true)
  await q('.resume-row input').last().uncheck()
  await visible(btn('移除所选（1）'))
  await q('.resume-row input').last().check()
  await shot('organize-small')
  const confirmation = q('dialog[aria-label="请确认"]')
  await click('移除所选（2）')
  await confirmation.getByText('取消', { exact: true }).click()
  assert.equal((await marks()).length, 4)
  await click('移除所选（2）')
  await confirmation.getByText('确认', { exact: true }).click()
  await visible(dialog.getByText('已移除 2 个标记', { exact: true }))
  assert.deepEqual(
    (await marks()).map((m) => m.room),
    [second, coding],
  )
  await visible(dinner)
  await close()
  const end = await read()
  for (const key of ['room', 'mode', 'memories', 'service', 'rooms', 'lines'])
    assert.deepEqual(end[key], start[key])
  assert.equal(await draft.inputValue(), unsent)
  console.log('通过 · 小窗全选仅含筛选后展开的两条，取消与确认、隐藏项保留、不会改写当前对话')

  await page.reload()
  await visible(btn('续聊'))
  await groupByRoom()
  assert.equal(await rows.count(), 2)
  await dinner.getByText('编辑便签').click()
  await edit.fill('')
  await click('保存便签')
  await visible(dinner.getByText('写便签'))
  await dinner.getByRole('button', { name: '移除标记' }).click()
  await confirmation.getByText('确认', { exact: true }).click()
  await visible(dialog.getByText('已移除 1 个标记', { exact: true }))
  assert.equal((await marks()).length, 1)
  await close()
  const original = (await run({ op: 'jump', person, room })).state
  assert.equal(original.lines.length, 4)
  assert.deepEqual(original.marked, [])
  console.log('通过 · 重载后保留修改与未选项，清空便签只留位置，单项移除反馈准确，原问答保留')
})
