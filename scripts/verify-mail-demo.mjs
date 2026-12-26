// One profile, one window. Only the visible controls create or modify messages.
// Inspection reads and click counters never choose a recipient or reply.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { offlineWindow } from './offline-window.mjs'
import { quietStatus } from './quiet-electron.mjs'
import { inboxReadGate } from './mail-fixture.mjs'
import { suggestionFixture } from './suggestion-fixture.mjs'
import { saveTour } from './mail-demo-report.mjs'

const options = process.argv.slice(2)
assert.ok(
  new Set(options).size === options.length &&
    options.every(
      (arg, i) => arg === '--report' || arg === '--reconnect' || (i === 0 && arg === '--packaged'),
    ),
  '用法 node scripts/verify-mail-demo.mjs [--packaged] [--report] [--reconnect]',
)
const report = options.includes('--report')
const reconnect = options.includes('--reconnect')
const slides = []
let subject = '开发版'
await offlineWindow('mail-demo', async (ctx) => {
  const { app, page, q, click, btn, visible, inspect, openDemo, waitCount, draft, letter, close } = ctx
  const s = suggestionFixture(ctx)
  const { m } = s
  const log = await inboxReadGate(ctx)
  await ctx.size(1180, 800)
  if (process.argv[2] === '--packaged') {
    const path = await app.evaluate(({ app }) => app.getAppPath())
    assert.ok(page.url().includes('/subject.asar/'))
    subject = createHash('sha256')
      .update(readFileSync(resolve(path, '..', 'subject.asar')))
      .digest('hex')
  }
  const original = subject === 'd2bca1b0b5c60acd1b714739a63ebf2b03b997528af39ec10627501777de76fd'
  const wx = '今天加班到十点，有点累。'
  const qq = '我想学日语。'
  const group = '周六一起去图书馆吗？'
  const tg = 'JS 里 [10, 2].sort() 怎么还是原样？'
  const accepted = '请试试 .sort((a, b) => a - b)。'
  const draftQQ = '小禾，学日语呀。'
  const draftGroup = '我带书，门口见。'
  const draftWX = '今晚早点休息。'
  const edited = '今天辛苦了，今晚早点休息。'
  const question = '你最想在哪个场景用上日语？'
  const chat = q('.composer textarea')
  const note = '桌面草稿也要留下。'
  const right = '顺时针旋转',
    left = '逆时针旋转',
    push = '按下旋钮'
  const inputs = await page.evaluateHandle(() => {
    const log = []
    document.addEventListener(
      'click',
      (e) => {
        const button = e.target.closest('dialog.mail-dial[open] .knob button:enabled')
        if (button && e.isTrusted) log.push(button.title)
      },
      true,
    )
    return log
  })
  const clicks = () => inputs.evaluate((list) => [...list])
  const commands = async () => (await log.ops()).filter((op) => !['read', 'cancel'].includes(op))
  const status = page.getByLabel('筛选状态', { exact: true })
  const clear = q('.clear-done')
  const row = (box, text) => box.letters.find((item) => item.text === text)
  const card = q('.letter-check')
  const controls = async (text, platform, body) => {
    await m.opened(text)
    const selected = q('.letter[aria-pressed=true]')
    assert.equal(await selected.count(), 1)
    assert.ok((await selected.innerText()).includes(text))
    await visible(selected.locator('.mail-dot.' + platform))
    if (body !== undefined) assert.equal(await draft().inputValue(), body)
  }
  async function slide(title, instruction, result, expected, events) {
    const box = await inspect()
    const count = (state) => box.letters.filter((l) => l.state === state).length
    const counts = [
      box.letters.length,
      count('pending'),
      count('unknown'),
      count('reviewed'),
      count('sent'),
    ]
    if (reconnect) {
      const inactive = box.letters.filter((l) => l.state === 'pending' && l.expired).length
      counts[1] -= inactive
      counts.push(inactive)
      if (expected.length === 5) expected = [...expected, 0]
    }
    assert.deepEqual(counts, expected, title)
    assert.ok(
      box.letters.every(
        (l) =>
          l.demo && l.author === '小禾' && !l.working && (!l.expired || (reconnect && l.platform === 'qq')),
      ),
    )
    assert.equal(box.discarded, 0)
    assert.equal(box.replayed, 0)
    const observed = await clicks()
    assert.deepEqual(observed, events)
    assert.equal(await chat.inputValue(), note)
    console.log('  ' + title + '  ' + counts.join('/') + '  旋钮 ' + observed.length)
    if (!report) return
    await page.evaluate(async () => {
      await document.fonts.ready
      await Promise.allSettled(
        document
          .getAnimations()
          .filter((a) => a.effect?.getComputedTiming().endTime < 800)
          .map((a) => a.finished),
      )
    })
    slides.push({
      title,
      instruction,
      result,
      counts,
      turns: observed.filter((v) => v !== push).length,
      presses: observed.filter((v) => v === push).length,
      image: (await page.screenshot({ scale: 'css' })).toString('base64'),
    })
  }
  async function select(direction, text, platform) {
    await m.root.getByTitle(direction, { exact: true }).click()
    await m.choice(text)
    await visible(m.current.locator('.bot-mark.' + platform))
    assert.equal(await m.list.getAttribute('aria-activedescendant'), await m.current.getAttribute('id'))
  }
  async function open(text, platform, body) {
    await m.root.getByTitle(push, { exact: true }).click()
    await m.idle()
    await m.replyFocus()
    await controls(text, platform, body)
  }
  async function list(total, pending, eligible) {
    await waitCount(total)
    assert.equal(
      await q('.inbox-heading small').innerText(),
      total + ' 条' + (pending ? ' · ' + pending + ' 待回复' : ''),
    )
    assert.equal((await clear.innerText()).trim(), '清理已处理' + (eligible ? ' ' + eligible : ''))
  }
  console.log('全箱 · 总数 / 待回复 / 待核实 / 已核实 / 已回复' + (reconnect ? ' / 已失效' : ''))
  assert.deepEqual((await inspect()).letters, [])
  const initial = await m.read()
  assert.equal(initial.service, 'demo')
  assert.equal(initial.virtual, false)
  await chat.fill(note)
  await m.device()
  await m.enable.click()
  await visible(q('.keys button[data-action=continue]:enabled'))
  assert.equal((await m.read()).virtual, true)
  await slide(
    '启用虚拟旋钮',
    '在「SU7 设备」勾选「启用虚拟九键与旋钮」。保留桌面输入框里的文字。',
    '未连接实物，默认键位保持不变。',
    [0, 0, 0, 0, 0],
    [],
  )
  await page.getByTitle('关闭面板', { exact: true }).click()
  await q('aside').waitFor({ state: 'hidden' })
  await click('社交消息')
  await openDemo('Telegram Bot')
  await controls(tg, 'telegram', '')
  await ctx.answer(accepted)
  const sent = [1, 0, 0, 0, 1]
  await list(1, 0, 1)
  await slide(
    '留一条已回复的对照',
    '在「社交消息」里选 Telegram 的「本地模拟」。填写排序建议，核对后确认模拟回复。',
    '这条已处理的回复也能清理。最后要证明它仍在。',
    sent,
    [],
  )
  await openDemo('QQ 机器人')
  await controls(qq, 'qq', '')
  await draft().fill(draftQQ)
  await ctx.writeMessage('小禾', group, true)
  await controls(group, 'qq', '')
  await draft().fill(draftGroup)
  await slide(
    '区分私聊与群聊',
    '打开 QQ 本地模拟，给日语私聊写草稿。回到 QQ，勾选模拟群聊，用小禾的名字添加图书馆来信并另写草稿。',
    '同一个平台的两封来信各有自己的草稿，均未回复。',
    [3, 2, 0, 0, 1],
    [],
  )
  await openDemo('微信 ClawBot')
  await controls(wx, 'weixin', '')
  await draft().fill(draftWX)
  const start = await inspect()
  assert.equal(new Set(start.letters.map((l) => l.id)).size, 4)
  assert.deepEqual(
    start.letters.map((l) => [l.text, l.platform, l.group]),
    [
      [wx, 'weixin', false],
      [group, 'qq', true],
      [qq, 'qq', false],
      [tg, 'telegram', false],
    ],
  )
  assert.equal(row(start, tg).answer, accepted)
  const ready = [4, 3, 0, 0, 1]
  await list(4, 3, 1)
  await slide(
    '四封来信都叫小禾',
    '在微信本地模拟里输入「今晚早点休息。」。先看平台与原文，再看发件人。',
    '四封来信中三封有草稿，只有 Telegram 收到模拟回复。',
    ready,
    [],
  )
  await m.enter()
  await m.count(3)
  await m.choice(wx)
  assert.equal(await m.root.locator('.mail-dial-preview .mail-draft').count(), 1)
  await select(right, group, 'qq')
  await select(right, qq, 'qq')
  assert.deepEqual(await commands(), ['demo', 'reply', 'confirm', 'demo', 'example', 'demo'])
  const toQQ = [right, right, push]
  const toWX = [...toQQ, right, push]
  const back = [...toWX, left, push]
  await slide(
    '转动只改变预选',
    '点「旋钮选信」，顺时针两格。从微信经过 QQ 群聊，停在 QQ 私聊「我想学日语。」。',
    '选信区只有三封待办。旋转两次，尚未按下，微信原稿仍在。',
    ready,
    [right, right],
  )
  assert.equal(await q('textarea[aria-label="回复内容"]').inputValue(), draftWX)
  await open(qq, 'qq', draftQQ)
  await s.compare('ask')
  assert.match(await s.dialog.innerText(), /QQ.*私聊/)
  assert.equal(await s.original.textContent(), draftQQ)
  assert.equal(await s.suggestion.inputValue(), question)
  await click('替换全文')
  assert.equal(await s.output.textContent(), question)
  await slide(
    '核对本地拟稿',
    '按下旋钮。将拟稿方式切到「先问一句」，点「角色拟稿」和「生成本地草稿」，选「替换全文」。',
    '采用前仍保留手写原稿。下方预览只面向 QQ 私聊。',
    ready,
    toQQ,
  )
  await s.apply.click()
  await s.idle()
  await controls(qq, 'qq', question)
  await m.enter()
  await m.choice(qq)
  await select(right, wx, 'weixin')
  await open(wx, 'weixin', draftWX)
  await draft().fill(edited)
  await slide(
    '跨平台继续改稿',
    '采用到草稿后再点「旋钮选信」。顺时针一格并按下，给微信草稿补上「今天辛苦了，」。',
    '微信恢复自己的原稿，编辑没有覆盖 QQ 私聊或群聊。',
    ready,
    toWX,
  )
  await m.enter()
  await m.choice(wx)
  await select(left, qq, 'qq')
  await open(qq, 'qq', question)
  assert.deepEqual(await inspect(), start)
  await page.getByLabel('模拟无回执', { exact: true }).check()
  await click('核对回复')
  await visible(btn('确认模拟无回执'))
  assert.match(await s.send.innerText(), /QQ.*私聊/)
  assert.equal(await s.send.locator('.review-peer p').textContent(), qq)
  assert.equal(await s.send.locator('.social-review').textContent(), question)
  await slide(
    '核对 QQ 私聊对象',
    '从微信逆时针一格并按下，回到日语私聊。勾选「模拟无回执」，点「核对回复」。',
    '核对对象和文字。三次按下都只打开来信，尚未提交这条回复。',
    ready,
    back,
  )
  await click('确认模拟无回执')
  await visible(card.filter({ hasText: '回复待核实' }))
  assert.equal(await card.locator('.attempt-text').innerText(), question)
  assert.equal(await btn('核对回复').count(), 0)
  const uncertain = await inspect()
  assert.deepEqual(
    uncertain.letters.filter((l) => l.text !== qq),
    start.letters.filter((l) => l.text !== qq),
  )
  const attempt = row(uncertain, qq)
  assert.deepEqual(attempt, {
    ...row(start, qq),
    state: 'unknown',
    attempt: question,
    attemptedAt: attempt.attemptedAt,
  })
  assert.deepEqual(uncertain.links, start.links)
  assert.ok(Number.isFinite(attempt.attemptedAt))
  const stats = (box) => box.links.map((l) => [l.platform, l.stats.sent]).sort()
  assert.deepEqual(stats(uncertain), [
    ['qq', 0],
    ['telegram', 1],
    ['weixin', 0],
  ])
  const waiting = [4, 2, 1, 0, 1]
  await list(4, 2, 1)
  await slide(
    '无回执时先停下',
    reconnect
      ? '确认模拟无回执。先核对日语私聊的尝试文字，保持社交消息打开。'
      : '确认模拟无回执。查看尝试发送的原文，再关闭社交消息。',
    'QQ 仍待核实，已回复数没有增加。此时可清理的仍只有 Telegram。',
    waiting,
    back,
  )
  if (reconnect) return reconnectTour()
  await close()
  const notice = q('.mail-notice').filter({ hasText: '1 条回复待核实' })
  await visible(notice)
  assert.doesNotMatch(await notice.innerText(), /小禾|日语|加班|图书馆/)
  await click('去核实')
  await visible(card)
  await list(1, 0, 0)
  assert.equal(await status.inputValue(), 'unknown')
  assert.ok(await clear.isDisabled())
  await click('记录核实结果')
  await page.getByLabel('暂未看到', { exact: true }).check()
  assert.ok(await btn('保存到本机').isDisabled())
  await page.getByLabel('我已核对模拟内容').check()
  assert.deepEqual(await inspect(), uncertain)
  await slide(
    '人工核实不触发重发',
    '用首页的「去核实」回到这封信。点「记录核实结果」，选「暂未看到」并勾选已核对。',
    '当前列表只显示待核实项。保存前，原尝试未变，也不能清理。',
    waiting,
    back,
  )
  await click('保存到本机')
  await visible(card.filter({ hasText: '本机核实 · 暂未看到' }))
  await waitCount(0)
  await click('重置筛选')
  await list(4, 2, 2)
  const reviewed = await inspect()
  const recorded = row(reviewed, qq)
  assert.ok(Number.isFinite(recorded.reviewedAt))
  assert.deepEqual(recorded, {
    ...attempt,
    state: 'reviewed',
    reviewedAt: recorded.reviewedAt,
    outcome: 'missing',
  })
  assert.deepEqual(reviewed, {
    ...uncertain,
    version: uncertain.version + 1,
    letters: uncertain.letters.map((l) => (l.id === attempt.id ? recorded : l)),
  })
  assert.equal(await card.locator('.attempt-text').innerText(), question)
  const verified = [4, 2, 0, 1, 1]
  await slide(
    '核实结果只保存在本机',
    '保存后点「重置筛选」。对照 QQ 的核实记录与 Telegram 的模拟回复。',
    '现在有两条可清理。QQ 的已回复计数仍是零，原尝试只保留一份。',
    verified,
    back,
  )
  await status.selectOption('reviewed')
  await list(1, 0, 1)
  await clear.click()
  const panel = q('dialog[aria-label="清理已处理的来信？"]')
  const rows = panel.locator('.clear-preview > div')
  await visible(btn('确认清理'))
  assert.equal(await rows.count(), 1)
  const summary = await rows.innerText()
  for (const part of ['QQ', '小禾', '本机核实 · 暂未看到', qq]) assert.ok(summary.includes(part))
  // The original 0.27.0 archive only repeats the incoming text at this step.
  // Match its exact app.asar, since current builds share the same version label.
  if (original) {
    assert.equal(await rows.locator('p.clip').getAttribute('title'), qq)
    assert.ok(!summary.includes(question))
  } else assert.ok(summary.includes('尝试发送 · ' + question))
  assert.doesNotMatch(summary, /Telegram|图书馆|加班/)
  await slide(
    '只选中已核实的一封',
    '将状态筛成「已核实」，再点「清理已处理」。确认清单中只有 QQ 日语私聊。',
    original
      ? '原版清单只重列原信。尝试文字已在上一步核对，Telegram 未进入清单。'
      : '原信和尝试文字都在清单里。全箱仍有四封，Telegram 未进入清单。',
    verified,
    back,
  )
  assert.deepEqual(await inspect(), reviewed)
  await click('确认清理')
  await panel.waitFor({ state: 'hidden' })
  await waitCount(0)
  await click('重置筛选')
  await list(3, 2, 1)
  const remaining = {
    ...reviewed,
    version: reviewed.version + 1,
    letters: start.letters.filter((l) => l.text !== qq),
  }
  assert.deepEqual(await inspect(), remaining)
  await letter(tg).click()
  await controls(tg, 'telegram')
  assert.equal(await q('.mine-bot').innerText(), accepted)
  await letter(group).click()
  await controls(group, 'qq', draftGroup)
  await letter(wx).click()
  await controls(wx, 'weixin', edited)
  await slide(
    '核对保留下来的三封信',
    '确认清理并重置筛选。逐一打开 Telegram、QQ 群聊与微信私聊。',
    '一条模拟回复、两份手写草稿和桌面输入均保留。全程四格旋转、三次按下。',
    [3, 2, 0, 0, 1],
    back,
  )
  await finish(remaining, back, ['reviewReply', 'clearDone'])
  async function finish(expected, events, actions) {
    await close()
    const final = await m.read()
    assert.equal(final.virtual, true)
    assert.deepEqual(final.mapping, initial.mapping)
    assert.deepEqual(await inspect(), expected)
    assert.deepEqual(await commands(), [
      'demo',
      'reply',
      'confirm',
      'demo',
      'example',
      'demo',
      'draft',
      'confirm',
      'reply',
      'confirm',
      ...actions,
    ])
    assert.deepEqual(await clicks(), events)
    await inputs.dispose()
    await log.restore()
    await quietStatus(app)
  }

  async function reconnectTour() {
    const other = (box) => box.letters.filter((l) => l.platform !== 'qq')
    const others = (box) => box.links.filter((l) => l.platform !== 'qq')
    const link = (box) => box.links.find((l) => l.platform === 'qq')
    const lost = q('dialog[aria-label="重新连接前核对"]')
    const dialogRows = lost.locator('.replace-list>div')
    const disconnected = [4, 1, 1, 0, 1, 1]
    const marked = [4, 1, 0, 1, 1, 1]
    const resumed = [3, 2, 0, 0, 1, 0]
    const toReceipt = [...back, right, left, push]
    const toDraft = [...toReceipt, push]
    const done = [...toDraft, right, push]
    async function preview(box, reviewed) {
      await q('.social-sample button').click()
      await visible(btn('清空并模拟'))
      assert.equal(await dialogRows.count(), 2)
      const direct = await dialogRows.filter({ hasText: qq }).innerText()
      assert.ok(direct.includes(question) && direct.includes('私聊'))
      assert.match(direct, reviewed ? /本机核实 · 暂未看到/ : /待核实/)
      const room = await dialogRows.filter({ hasText: group }).innerText()
      assert.ok(room.includes('已失效') && room.includes(row(start, group).peer))
      const warning = lost.locator('.review-unknown')
      assert.equal(await warning.count(), reviewed ? 0 : 1)
      if (!reviewed && !original) assert.match(await warning.innerText(), /请先核对模拟内容/)
      assert.doesNotMatch(await lost.innerText(), /加班|Telegram|门口见|早点休息/)
      assert.deepEqual(await inspect(), box)
    }
    await click('QQ 机器人')
    await click('模拟断线')
    await click('确认模拟断线')
    await visible(q('.old-mail'))
    const dropped = await inspect()
    assert.equal(dropped.version, uncertain.version + 1)
    assert.equal(link(dropped).phase, 'error')
    assert.deepEqual(others(dropped), others(start))
    assert.deepEqual(
      dropped.letters,
      uncertain.letters.map((l) => (l.platform === 'qq' ? { ...l, working: false, expired: true } : l)),
    )
    await list(4, 1, 2)
    await slide(
      '只中断 QQ',
      '选择 QQ 机器人，点「模拟断线」并确认。保留这个收件箱，不退出应用。',
      '两封旧信仍在。私聊待核实，群聊已失效，未发群稿在断线时清空。微信仍可回复。',
      disconnected,
      back,
    )
    await preview(dropped, false)
    await slide(
      '第一次核对后取消',
      '点 QQ 的「本地模拟」。先核对两条旧信、待核实警告和尝试文字，然后点「取消」。',
      '这里只涉及 QQ。取消保留两封旧信，不会恢复断线时失效的草稿。',
      disconnected,
      back,
    )
    await click('取消')
    await lost.waitFor({ state: 'hidden' })
    assert.deepEqual(await inspect(), dropped)
    await m.enter()
    await m.count(2)
    await m.choice(qq)
    await visible(btn('查看待核实回复'))
    assert.doesNotMatch(await m.root.innerText(), /图书馆|最想在哪个场景|早点休息/)
    await select(right, wx, 'weixin')
    await select(left, qq, 'qq')
    await m.root.getByTitle(push, { exact: true }).click()
    await m.idle()
    await controls(qq, 'qq')
    await visible(card)
    assert.equal(await draft().count(), 0)
    assert.equal(await card.locator('.attempt-text').innerText(), question)
    await page.waitForFunction(() => document.activeElement?.matches('.letter-check'))
    assert.deepEqual(await inspect(), dropped)
    await slide(
      '从旋钮回到待核实记录',
      '点「旋钮选信」。顺时针一格预选微信，再逆时针一格回到 QQ 日语私聊，按下旋钮。',
      '只有两条待办。按下后只查看原尝试，不能对这条旧来信再次回复。',
      disconnected,
      toReceipt,
    )
    await click('记录核实结果')
    await page.getByLabel('暂未看到', { exact: true }).check()
    assert.ok(await btn('保存到本机').isDisabled())
    await page.getByLabel('我已核对模拟内容').check()
    await click('保存到本机')
    await visible(card.filter({ hasText: '本机核实 · 暂未看到' }))
    const checked = await inspect()
    const when = row(checked, qq).reviewedAt
    assert.ok(Number.isFinite(when))
    assert.deepEqual(checked, {
      ...dropped,
      version: dropped.version + 1,
      letters: dropped.letters.map((l) =>
        l.id === attempt.id ? { ...l, reviewedAt: when, state: 'reviewed', outcome: 'missing' } : l,
      ),
    })
    assert.equal(link(checked).stats.sent, 0)
    await list(4, 1, 3)
    await slide(
      '在断线时登记结果',
      '点「记录核实结果」，选择「暂未看到」，勾选已核对模拟内容，再保存到本机。',
      '旧尝试仍在，QQ 已回复仍为零。原清单已经过时，不能用它继续重连。',
      marked,
      toReceipt,
    )
    await m.enter()
    await m.count(1)
    await m.choice(wx)
    await open(wx, 'weixin', edited)
    await slide(
      '重连前检查微信',
      '打开「旋钮选信」，此时只剩微信可选。按下旋钮，核对刚改过的微信草稿。',
      '微信第二版完整。已核实的私聊和失效的群聊都不会再被预选。',
      marked,
      toDraft,
    )
    await click('QQ 机器人')
    await preview(checked, true)
    await slide(
      '重新核对两条旧信',
      '点 QQ 机器人，再点「本地模拟」。对照第二次清单，确认私聊已改为「本机核实 · 暂未看到」。',
      '两封 QQ 旧信均会被移除。微信和 Telegram 不在清单内。确认后旧记录无法恢复。',
      marked,
      toDraft,
    )
    assert.deepEqual(await inspect(), checked)
    await click('清空并模拟')
    await lost.waitFor({ state: 'hidden' })
    await visible(draft())
    await list(3, 2, 1)
    await controls(qq, 'qq', '')
    const fresh = await inspect()
    const next = row(fresh, qq)
    assert.equal(fresh.version, checked.version + 2)
    assert.deepEqual(other(fresh), other(start))
    assert.deepEqual(others(fresh), others(start))
    assert.equal(next.platform, 'qq')
    assert.equal(next.state, 'pending')
    assert.equal(next.group, false)
    assert.ok(checked.letters.every((old) => old.id !== next.id))
    assert.ok(!fresh.letters.some((l) => l.platform === 'qq' && l.id !== next.id))
    for (const field of ['attempt', 'attemptedAt', 'outcome', 'reviewedAt', 'answer', 'expired'])
      assert.equal(next[field], undefined)
    const qqLink = link(fresh)
    assert.equal(qqLink.phase, 'demo')
    assert.deepEqual(
      [qqLink.stats.received, qqLink.stats.sent, qqLink.stats.replayed, qqLink.stats.discarded],
      [1, 0, 0, 0],
    )
    await slide(
      '同一句话是一封新信',
      '明确点「清空并模拟」。新连接也收到「我想学日语。」。打开后的回复框应该是空的。',
      '新信有独立编号，没有旧尝试、核实标记和草稿。QQ 重新计数，收到一封，回复零封。',
      resumed,
      toDraft,
    )
    await m.enter()
    await m.count(2)
    await m.choice(qq)
    await visible(btn('打开来信'))
    assert.equal(await m.root.locator('.mail-dial-preview .mail-draft').count(), 0)
    await select(right, wx, 'weixin')
    await open(wx, 'weixin', edited)
    await letter(tg).click()
    await controls(tg, 'telegram')
    assert.equal(await q('.mine-bot').innerText(), accepted)
    await letter(wx).click()
    await controls(wx, 'weixin', edited)
    await slide(
      '回看其他平台',
      '再点「旋钮选信」，从新 QQ 顺时针一格并按下。复查微信草稿、Telegram 回复和桌面输入。',
      '七格旋转、六次按下。三封信都在，微信第二版与桌面草稿保留，旧回复没有补发。',
      resumed,
      done,
    )
    await finish(fresh, done, ['demoDrop', 'reviewReply', 'demo'])
  }
})
if (report) saveTour(slides, subject, reconnect)
console.log(
  reconnect
    ? '通过 · 断线后取消不清信，核实后重新确认，仅替换两封 QQ。新旧同文不串稿，其他平台及桌面输入完整，旋钮七格按六次，无补发'
    : '通过 · 单窗口四封同名来信，旋钮转四格按三次。一次无回执、一次人工核实、只清一封，未重发，三封记录与三份草稿完整',
)
