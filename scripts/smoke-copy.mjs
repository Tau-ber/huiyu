// Real editor flows in an isolated profile. Use only local synthetic data and the built-in QQ demo.
import assert from 'node:assert/strict'
import { offlineWindow } from './offline-window.mjs'

await offlineWindow(
  'copy',
  async ({
    page,
    q,
    click,
    visible,
    draft,
    inspect,
    close,
    shot,
    size,
    ipc,
    waitCount,
    letter,
    openDemo,
  }) => {
    const command = async (c) => {
      const result = await page.evaluate((cmd) => window.companion.run(cmd), c)
      assert.equal(result.error, undefined)
      return result
    }
    const read = async () => (await command({ op: 'read' })).state
    const phrases = async (scope, action = { action: 'list' }) =>
      (await command({ op: 'phrases', person: (await read()).person, scope, ...action })).phrases
    const save = (scope, title, text, pinned = false) =>
      phrases(scope, { action: 'save', title, text, pinned })
    const switchTo = async (name) => {
      await q('.person[title="' + name + '"]').click()
      await visible(q('.person.active[title="' + name + '"]'))
    }
    const dialog = (title) => q('dialog[aria-label="' + title + '"]')
    const button = (panel, name) => panel.getByRole('button', { name, exact: true })
    const chat = dialog('聊天常用语')
    const reply = dialog('常用回复')
    const copy = dialog('从其他角色复制')
    const source = copy.getByLabel('来源角色', { exact: true })
    const search = copy.getByLabel('搜索来源常用语', { exact: true })
    const row = (title) => copy.getByRole('checkbox', { name: '选择 ' + title, exact: true })
    const all = copy.getByRole('checkbox', { name: '全选可用项', exact: true })
    const submit = button(copy, '确认复制')
    const editor = q('.composer textarea')
    const open = async (panel) => {
      await button(panel, '从其他角色复制').click()
      await visible(source)
      assert.equal(await source.inputValue(), '')
      assert.equal(await copy.locator('.phrase-copy-item').count(), 0)
      assert.ok(await submit.isDisabled())
    }
    const checkFit = async () => {
      assert.deepEqual(
        await copy.evaluate((el) =>
          [el, ...el.querySelectorAll('.phrase-copy-list,.phrase-copy-item')]
            .filter((n) => n.scrollWidth > n.clientWidth + 2)
            .map((n) => n.className || n.tagName),
        ),
        [],
      )
    }
    const before = '我想先把这周做过的事写下来。'
    const targetDraft = '本周进展\n先写好大纲。'
    const outline = '从这周的工作里找出三件最重要的事。\n  每件事列出结果和下一步。'
    const revise = '帮我把周报写得简洁一点，保留具体数字。'
    const repeated = '先问清我想解决的问题，再给出建议。'
    const replyText = '我先整理一下笔记，晚点一起对答案。'
    const newText = '把大纲分成两个部分，先写成果，再写待办。'

    await size(1160, 790)
    const original = await read()
    await editor.fill(before)
    await save('chat', '澄清问题', repeated)
    await save('chat', '结对复习', '你提一个问题，等我回答后再给提示。')
    await save('chat', '会议纪要', '把会议讨论分为已决定和待确认两组。')
    await save('chat', '周报润色', revise)
    const sourceChat = await save('chat', '周报提纲', outline, true)
    await save('reply', '约自习', '周六上午有空吗？我们一起去图书馆吧。')
    const sourceReply = await save('reply', '对答案', replyText, true)
    await switchTo('小满')
    const other = await read()
    await save('chat', '背词卡片', '从我读过的文章中挑三个新词。')
    await save('chat', '每日一题', '只考我一个知识点。')
    await switchTo('澄海')
    await save('chat', '先问目标', repeated)
    const prior = await save('chat', '结对复习', '从上一次错题开始复习。')
    const target = await read()
    await editor.fill(targetDraft)
    await q('.tools .phrase-trigger').click()
    await open(chat)
    assert.equal(await source.locator('option[value="' + target.person + '"]').count(), 0)
    await source.selectOption(original.person)
    await visible(row('周报提纲'))
    assert.equal(await copy.locator('.phrase-copy-item').count(), 5)
    assert.equal(await row('对答案').count(), 0)
    assert.ok(await submit.isDisabled())
    assert.ok(await row('结对复习').isDisabled())
    assert.ok(await row('澄清问题').isDisabled())
    assert.match(await copy.innerText(), /标题相同/)
    assert.match(await copy.innerText(), /正文相同/)
    await all.check()
    for (const title of ['周报提纲', '周报润色', '会议纪要']) assert.ok(await row(title).isChecked())
    for (const title of ['结对复习', '澄清问题']) assert.equal(await row(title).isChecked(), false)
    await row('会议纪要').uncheck()
    await checkFit()
    await shot('copy-chat')
    await source.selectOption(other.person)
    await visible(row('每日一题'))
    assert.equal(await row('周报提纲').count(), 0)
    assert.ok(await submit.isDisabled())
    await row('每日一题').check()
    await page.keyboard.press('Escape')
    await visible(chat)
    assert.deepEqual(await phrases('chat'), prior)
    assert.equal(await editor.inputValue(), targetDraft)
    console.log(
      '通过 · 显式选来源后仅显示同用途短语，全选跳过标题和正文冲突，切换来源重置选择，Esc 取消保留原列表',
    )

    await size(720, 550)
    await open(chat)
    await source.selectOption(original.person)
    await visible(row('周报提纲'))
    await search.fill('周报')
    assert.equal(await copy.locator('.phrase-copy-item').count(), 2)
    await all.check()
    await checkFit()
    await shot('copy-small')
    await search.fill('会议')
    assert.equal(await row('会议纪要').isChecked(), false)
    await copy.getByLabel('仅看已选', { exact: true }).check()
    assert.equal(await copy.locator('.phrase-copy-item').count(), 2)
    assert.ok(await row('周报提纲').isChecked())
    assert.ok(await row('周报润色').isChecked())
    assert.equal(await row('会议纪要').count(), 0)
    await submit.click()
    await visible(button(chat, '取消置顶 周报提纲'))
    await visible(button(chat, '插入 周报润色'))
    assert.equal(await button(chat, '插入 会议纪要').count(), 0)
    const copied = await phrases('chat')
    assert.deepEqual(copied.slice(2), prior)
    assert.deepEqual(
      copied.slice(0, 2).map((p) => [p.title, p.text, p.pinned]),
      [
        ['周报提纲', outline, true],
        ['周报润色', revise, false],
      ],
    )
    for (const item of copied.slice(0, 2))
      assert.ok(sourceChat.every((p) => p.id !== item.id && p.revision !== item.revision))
    assert.deepEqual(await phrases('reply'), [])
    assert.equal(await editor.inputValue(), targetDraft)
    await button(chat, '编辑 周报提纲').click()
    const edit = dialog('编辑常用语')
    await edit.getByLabel('正文', { exact: true }).fill(newText)
    await button(edit, '保存').click()
    await visible(button(chat, '插入 周报提纲').filter({ hasText: newText }))
    await chat.getByTitle('关闭', { exact: true }).click()
    await chat.waitFor({ state: 'hidden' })
    const afterChat = await phrases('chat')
    assert.equal(afterChat[0].text, newText)
    const current = await read()
    for (const key of ['person', 'people', 'room', 'rooms', 'lines', 'service', 'mode', 'memories'])
      assert.deepEqual(current[key], target[key], key)
    assert.equal(await editor.inputValue(), targetDraft)
    console.log(
      '通过 · 720 × 550 搜索后只复制筛选结果，保留置顶、换行和缩进，新条目可独立修改，当前角色、会话和草稿不变',
    )

    await size(1160, 790)
    await click('社交消息')
    await openDemo('QQ 机器人')
    const first = (await inspect()).letters[0].id
    const prefix = '小禾，'
    const provisional = prefix + '先等等'
    await draft().fill(provisional)
    await draft().evaluate((field, start) => {
      field.focus()
      field.setSelectionRange(start, field.value.length)
    }, prefix.length)
    await q('.reply-tools .phrase-trigger').click()
    await open(reply)
    await source.selectOption(original.person)
    await visible(row('对答案'))
    assert.equal(await copy.locator('.phrase-copy-item').count(), 2)
    assert.equal(await row('周报润色').count(), 0)
    await row('对答案').check()
    await checkFit()
    await shot('copy-reply')
    await button(copy, '取消').click()
    await visible(reply)
    assert.deepEqual(await phrases('reply'), [])
    await open(reply)
    await source.selectOption(original.person)
    await row('对答案').check()
    await ipc({ op: 'example', platform: 'qq', actor: '阿远', group: true, text: '晚自习要一起去吗？' })
    await waitCount(2)
    await submit.click()
    await visible(button(reply, '插入 对答案'))
    assert.equal(await draft().inputValue(), provisional)
    const afterReply = await phrases('reply')
    assert.equal(afterReply.length, 1)
    assert.equal(afterReply[0].text, replyText)
    assert.notEqual(afterReply[0].id, sourceReply[0].id)
    assert.deepEqual(await phrases('chat'), afterChat)
    await button(reply, '插入 对答案').click()
    await reply.waitFor({ state: 'hidden' })
    assert.equal(await draft().inputValue(), prefix + replyText)
    await click('核对回复')
    const review = dialog('确认回复对象和内容')
    await visible(review)
    assert.match(await review.innerText(), /QQ · 私聊 小禾/)
    assert.equal(await review.locator('.social-review').textContent(), prefix + replyText)
    await button(review, '取消').click()
    await review.waitFor({ state: 'hidden' })
    const inbox = await inspect()
    assert.ok(inbox.letters.some((m) => m.id === first))
    assert.ok(inbox.letters.every((m) => m.state === 'pending' && !m.attempt))
    await letter('晚自习').click()
    assert.equal(await draft().inputValue(), '')
    await close()
    await dialog('社交消息').waitFor({ state: 'hidden' })
    assert.equal(await editor.inputValue(), targetDraft)
    console.log(
      '通过 · QQ 模拟私聊复制回复，取消不写入，新群聊不改原收件人，手动插入才替换选区，核对后取消未发送',
    )

    await switchTo('白龙星遥')
    assert.equal(await editor.inputValue(), before)
    await switchTo('澄海')
    assert.equal(await editor.inputValue(), targetDraft)

    // Simulate another writer after preview. The entire selection must be rejected.
    await q('.tools .phrase-trigger').click()
    await open(chat)
    await source.selectOption(other.person)
    await all.check()
    assert.ok(await row('背词卡片').isChecked())
    assert.ok(await row('每日一题').isChecked())
    const changed = await save('chat', '每日一题', '今天来一道计算题。')
    await submit.click()
    await visible(copy.getByRole('alert').filter({ hasText: '重复' }))
    assert.deepEqual(await phrases('chat'), changed)
    await button(copy, '重新读取').click()
    await visible(copy.getByText('标题相同', { exact: true }))
    assert.ok(await row('每日一题').isDisabled())
    assert.equal(await row('背词卡片').isChecked(), false)
    assert.ok(await submit.isDisabled())
    await button(copy, '取消').click()
    await visible(button(chat, '插入 每日一题'))
    await chat.getByTitle('关闭', { exact: true }).click()
    await chat.waitFor({ state: 'hidden' })
    assert.equal(await editor.inputValue(), targetDraft)
    await page.reload()
    await visible(q('.person.active[title="澄海"]'))
    assert.deepEqual(await phrases('chat'), changed)
    assert.deepEqual(await phrases('reply'), afterReply)
    await switchTo('白龙星遥')
    assert.deepEqual(await phrases('chat'), sourceChat)
    assert.deepEqual(await phrases('reply'), sourceReply)
    assert.equal((await read()).lines.length, 0)
    console.log('通过 · 提交前新增重名条目整批拒绝，重新读取清空勾选，重载后副本保留、来源不变，无外部请求')
  },
)
