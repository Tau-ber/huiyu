// One profile, one window. Controls drive edits and replies. The authors tour
// adds incoming QQ events through an in-memory transport.
// Inspection reads and click counters never choose a recipient or reply.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { offlineWindow } from './offline-window.mjs'
import { quietStatus } from './quiet-electron.mjs'
import { inboxReadGate, setMailTime, wakeAndWait } from './mail-fixture.mjs'
import { suggestionFixture } from './suggestion-fixture.mjs'
import { twinChecks } from './twin-checks.mjs'
import { restoreTour } from './restore-tour.mjs'
import { wakeTour } from './wake-tour.mjs'
import { capacityTour } from './capacity-tour.mjs'
import { receiptTour } from './receipt-tour.mjs'
import { authorTour } from './author-tour.mjs'
import { saveTour } from './mail-demo-report.mjs'

const options = process.argv.slice(2)
assert.ok(
  new Set(options).size === options.length &&
    options.filter((x) =>
      [
        '--expiry',
        '--reconnect',
        '--quiet',
        '--relay',
        '--inflight',
        '--pair',
        '--twins',
        '--authors',
        '--receipts',
        '--capacity',
        '--wake',
        '--restore',
      ].includes(x),
    ).length <= 1 &&
    options.every(
      (arg, i) =>
        arg === '--report' ||
        arg === '--receipts' ||
        arg === '--capacity' ||
        arg === '--wake' ||
        arg === '--restore' ||
        arg === '--authors' ||
        arg === '--twins' ||
        arg === '--pair' ||
        arg === '--inflight' ||
        arg === '--relay' ||
        arg === '--quiet' ||
        arg === '--expiry' ||
        arg === '--reconnect' ||
        (i === 0 && arg === '--packaged'),
    ),
  '用法 node scripts/verify-mail-demo.mjs [--packaged] [--report] [--reconnect | --expiry | --quiet | --relay | --inflight | --pair | --twins | --authors | --receipts | --capacity | --wake | --restore]',
)
const report = options.includes('--report')
const reconnect = options.includes('--reconnect')
const expiry = options.includes('--expiry')
const quiet = options.includes('--quiet')
const relay = options.includes('--relay')
const inflight = options.includes('--inflight')
const authors = options.includes('--authors')
const receipts = options.includes('--receipts')
const capacity = options.includes('--capacity')
const wake = options.includes('--wake')
const restore = options.includes('--restore')
const gateway = authors || receipts || capacity || wake || restore
const twins = options.includes('--twins')
const pair = options.includes('--pair')
const extended = reconnect || expiry || quiet || relay || inflight || pair || twins || gateway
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
  const commands = async () =>
    (await log.ops()).filter(
      (op) =>
        !['read', 'cancel'].includes(op) &&
        !((relay || quiet || inflight || pair || twins || gateway) && op === 'badge'),
    )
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
  async function slide(title, instruction, result, expected, events, clock, delivery) {
    const box = await inspect()
    const count = (state) => box.letters.filter((l) => l.state === state).length
    const counts = [
      box.letters.length,
      count('pending'),
      count('unknown'),
      count('reviewed'),
      count('sent'),
    ]
    if (extended) {
      const inactive = box.letters.filter((l) => l.state === 'pending' && l.expired).length
      counts[1] -= inactive
      counts.push(inactive)
      if (expected.length === 5) expected = [...expected, 0]
    }
    assert.deepEqual(counts, expected, title)
    assert.ok(
      box.letters.every(
        (l) =>
          (gateway && l.platform === 'qq'
            ? !l.demo && ['小禾 · MEMBER_A', '阿远 · MEMBER_B'].includes(l.author)
            : l.demo && l.author === '小禾') &&
          !l.working &&
          (!l.expired || (extended && l.platform === (relay ? 'weixin' : 'qq'))),
      ),
    )
    assert.equal(box.discarded, delivery?.rejected ?? 0)
    assert.equal(box.replayed, delivery?.blocked ?? 0)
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
      ...(clock && { clock }),
      ...(delivery && { delivery }),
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
  console.log(
    '全箱 · 总数 / 待回复 / 待核实 / 已核实 / 已回复' +
      (expiry || quiet || wake || restore
        ? ' / 已过期'
        : reconnect || relay || inflight || pair || twins || gateway
          ? ' / 已失效'
          : ''),
  )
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
  if (wake || restore) await setMailTime(ctx, Date.now() - 7200000)
  await openDemo('Telegram Bot')
  await controls(tg, 'telegram', '')
  const sent = [1, 0, 0, 0, 1]
  if (!capacity && !wake && !restore) {
    await ctx.answer(accepted)
    await list(1, 0, 1)
    await slide(
      '留一条已回复的对照',
      '在「社交消息」里选 Telegram 的「本地模拟」。填写排序建议，核对后确认模拟回复。',
      '这条已处理的回复也能清理。最后要证明它仍在。',
      sent,
      [],
    )
  }
  if (gateway) {
    const tour = restore
      ? restoreTour
      : wake
        ? wakeTour
        : capacity
          ? capacityTour
          : receipts
            ? receiptTour
            : authorTour
    const end = await tour(ctx, log, slide)
    await close()
    const final = await m.read()
    assert.equal(final.virtual, true)
    assert.deepEqual(final.mapping, initial.mapping)
    assert.deepEqual(await inspect(), end)
    await inputs.dispose()
    await log.restore()
    await quietStatus(app)
    return
  }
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
    extended
      ? '确认模拟无回执。先核对日语私聊的尝试文字，保持社交消息打开。'
      : '确认模拟无回执。查看尝试发送的原文，再关闭社交消息。',
    'QQ 仍待核实，已回复数没有增加。此时可清理的仍只有 Telegram。',
    waiting,
    back,
  )
  if (twins) return twinTour()
  if (pair) return pairedTour()
  if (inflight) return inflightTour()
  if (relay) return relayTour()
  if (quiet) return quietTour()
  if (expiry) return expiryTour()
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
  await finish(remaining, back, [...(original ? [] : ['badge']), 'reviewReply', 'clearDone'])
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

  async function twinTour() {
    const two = [5, 2, 2, 0, 1],
      one = [5, 2, 1, 1, 1],
      kept = [4, 2, 1, 0, 1],
      done = [4, 2, 0, 1, 1]
    const groupReply = '我们周六一起练习问路吧。'
    await ctx.writeMessage('小禾', qq, true)
    const created = await inspect()
    const extra = created.letters.filter((l) => !uncertain.letters.some((x) => x.id === l.id))
    assert.equal(extra.length, 1)
    const [added] = extra
    assert.ok(added.group && added.text === qq && added.platform === 'qq')
    await controls(qq, 'qq', '')
    assert.equal(await q('.bot-title small.clip').getAttribute('title'), '群聊 · 周末学习小组')
    await draft().fill(groupReply)
    await page.getByLabel('模拟无回执', { exact: true }).check()
    await click('核对回复')
    assert.match(await s.send.innerText(), /QQ.*群聊.*周末学习小组/)
    assert.equal(await s.send.locator('.social-review').textContent(), groupReply)
    await slide(
      '同一句话，又发到了群里',
      '回到 QQ，用小禾的名字模拟一条群聊「我想学日语。」。填写群内回复，勾选「模拟无回执」并核对。',
      '私聊已在等待核实。这次回复的对象是周末学习小组，另一封图书馆来信的草稿仍保留。',
      [5, 3, 1, 0, 1],
      back,
    )
    await click('确认模拟无回执')
    await visible(card)
    const both = await inspect()
    const room = both.letters.find((l) => l.id === added.id)
    assert.equal(room.attempt, groupReply)
    const t = twinChecks(ctx, log, attempt, room)
    assert.deepEqual(t.row(both, attempt), attempt)
    await t.current(room)
    await t.counts(2)
    await page.getByLabel('搜索社交消息').fill(qq)
    await list(2, 0, 0)
    await slide(
      '两封同名同文的来信',
      '确认模拟无回执，再搜索「我想学日语。」。',
      '同一个小禾在私聊和群里说了同一句话。筛选后只剩两条，都不能批量清理。',
      two,
      back,
    )
    await t.home(2)
    await t.current(room)
    await t.choose(room, '看到回复')
    await slide(
      '先核对群里的尝试',
      '回到首页，点「去核实」。打开群聊的核实面板，选「看到回复」并勾选。',
      '原群、原文和群内尝试都在面板上。未保存前，两条都还在待核实列表。',
      two,
      back,
    )
    const first = await log.pauseReview(room.id, 'fail')
    await click('保存到本机')
    await first.held()
    await visible(t.item(room).filter({ hasText: '保存中' }))
    await m.enter()
    await m.tag('待核实').click()
    await m.count(2)
    await t.dial(attempt, '待核实')
    await visible(m.items.filter({ hasText: '保存中' }))
    await slide(
      '旋钮先指向私聊',
      '点「保存到本机」。演练暂缓群聊保存。打开旋钮选信，点「待核实」。',
      '群聊标着保存中。当前预选的是可以处理的私聊，正文相同也能分清。',
      two,
      back,
    )
    await first.release()
    await visible(m.items.filter({ hasText: '保存失败' }))
    await t.dial(attempt, '待核实')
    await select(left, qq, 'qq')
    await t.dial(room, '保存失败')
    const turn = [...back, left]
    await slide(
      '只有群聊保存失败',
      '演练让群聊保存失败。逆时针转一格，查看群聊。',
      '旋钮预览和列表都标出保存失败。私聊仍待核实，没有继承这条提示。',
      two,
      turn,
    )
    await select(right, qq, 'qq')
    await t.dial(attempt, '待核实')
    await m.root.getByTitle(push, { exact: true }).click()
    await m.idle()
    const toPrivate = [...turn, right, push]
    await t.choose(attempt, '看到回复')
    const second = await log.pauseReview(attempt.id, 'result')
    await click('保存到本机')
    await second.held()
    await visible(q('.letter-check.reviewed'))
    const saved = await t.counts(1)
    assert.equal(saved.version, both.version + 1)
    t.result(saved, attempt, 'seen')
    assert.deepEqual(t.row(saved, room), room)
    assert.equal(await status.inputValue(), 'unknown')
    await list(1, 0, 0)
    await visible(t.item(room).filter({ hasText: '保存失败' }))
    await click('重置筛选')
    await list(5, 2, 2)
    await slide(
      '先保存私聊结果',
      '顺时针一格，按下打开私聊。核对后记录「看到回复」，点「重置筛选」。',
      '私聊已经在本机核实，群聊仍提示失败。全箱还有 Telegram 的已回复记录，先不要清理全部。',
      one,
      toPrivate,
    )
    await status.selectOption('reviewed')
    await list(1, 0, 1)
    await t.preview(attempt)
    assert.ok(!(await t.rows.innerText()).includes(groupReply))
    await slide(
      '清单只有一封私聊',
      '将状态切换为「已核实」，点「清理已处理」。',
      '预览写明私聊。原文相同的群聊、两份草稿及 Telegram 回复都不在清单里。',
      one,
      toPrivate,
    )
    const after = await t.commit(attempt, saved.version)
    await list(0, 0, 0)
    await t.home(1)
    await t.current(room, true)
    assert.deepEqual(await inspect(), after)
    await slide(
      '失败提示仍在原群聊',
      '确认清理，回首页点「去核实」。',
      '现在只剩周末学习小组的回复待核实。没有自动保存或补发，也没有清掉群聊。',
      kept,
      toPrivate,
    )
    await status.selectOption('draft')
    await letter(group).click()
    await controls(group, 'qq', draftGroup)
    await m.enter()
    await m.tag('待核实').click()
    await m.count(1)
    await t.dial(room, '保存失败')
    await slide(
      '从另一份群稿找回原信',
      '切到「有草稿」，打开图书馆来信，再从旋钮选信切到「待核实」。',
      '图书馆草稿没有变化。旋钮只列出日语群聊，已清理的私聊不再出现。',
      kept,
      toPrivate,
    )
    await m.root.getByTitle(push, { exact: true }).click()
    await m.idle()
    const endClicks = [...toPrivate, push]
    await t.choose(room, '暂未看到', true)
    await slide(
      '重新核对后再选结果',
      '按下旋钮，核对群名和原尝试。这次选择「暂未看到」，重新勾选。',
      '上次失败的选项和勾选没有沿用。本次保存只会更新这封群聊。',
      kept,
      endClicks,
    )
    await click('保存到本机')
    await visible(q('.letter-check.reviewed'))
    const end = await t.counts(0)
    assert.equal(end.version, after.version + 1)
    t.result(end, room, 'missing')
    assert.equal(t.row(end, attempt), undefined)
    await second.release()
    await list(4, 2, 2)
    assert.equal(await t.item(attempt).count(), 0)
    assert.equal(await t.failure.count(), 0)
    assert.deepEqual(await inspect(), end)
    assert.deepEqual(await log.completed(), [
      { id: room.id, version: both.version, error: true },
      { id: attempt.id, version: saved.version, error: false },
    ])
    await t.actions([room, attempt, room], true)
    for (const text of [wx, group, tg]) assert.deepEqual(row(end, text), row(uncertain, text))
    for (const [text, p, body] of [
      [wx, 'weixin', edited],
      [group, 'qq', draftGroup],
    ]) {
      await letter(text).click()
      await controls(text, p, body)
    }
    await t.item(room).click()
    await visible(card.filter({ hasText: '本机核实 · 暂未看到' }))
    assert.equal(await card.locator('.attempt-text').innerText(), groupReply)
    await slide(
      '旧回包没有带回私聊',
      '保存群聊结果，放行此前延迟的私聊回包。检查微信和图书馆草稿后，再打开已核实的群聊。',
      '四封信中，两封待回复、一封已核实、一封已回复。待核实已清零，原有草稿都在，未补发。',
      done,
      endClicks,
    )
    await finish(end, endClicks, [
      'example',
      'reply',
      'confirm',
      'reviewReply',
      'reviewReply',
      'clearDone',
      'reviewReply',
    ])
  }

  async function pairedTour() {
    const two = [4, 1, 2, 0, 1],
      one = [4, 1, 1, 1, 1],
      zero = [4, 1, 0, 2, 1]
    const nav = btn('社交消息').locator('small')
    const home = q('.mail-notice span')
    const selected = () => card.locator('.attempt-text').innerText()
    const checkCounts = async (w, x) => {
      const c = await page.evaluate(() => window.companion.socialBadge())
      const b = await inspect()
      assert.deepEqual(
        [c.version, c.pending, c.unknown, c.byPlatform.weixin.unknown, c.byPlatform.qq.unknown],
        [b.version, 1, w + x, w, x],
      )
      assert.deepEqual(stats(b), stats(uncertain))
      for (const text of [tg, group]) assert.deepEqual(row(b, text), row(uncertain, text))
      for (const text of [qq, wx]) assert.equal(row(b, text).id, row(uncertain, text).id)
      return b
    }
    async function enter(n) {
      await visible(home.filter({ hasText: n + ' 条回复待核实' }))
      assert.equal(await nav.innerText(), '1 待回复')
      await click('去核实')
      await list(n, 0, 0)
      assert.equal(await status.inputValue(), 'unknown')
      assert.equal(await page.getByLabel('筛选平台').inputValue(), 'all')
    }
    async function save(target, choice) {
      const hold = await log.pauseReview(target.id)
      await click('记录核实结果')
      await page.getByLabel(choice, { exact: true }).check()
      await page.getByLabel('我已核对模拟内容').check()
      await click('保存到本机')
      await hold.held()
      await visible(card.getByRole('status').filter({ hasText: choice }))
      return hold
    }
    await letter(wx).click()
    await controls(wx, 'weixin', edited)
    await page.getByLabel('模拟无回执', { exact: true }).check()
    await click('核对回复')
    await click('确认模拟无回执')
    await visible(card)
    assert.equal(await selected(), edited)
    const both = await checkCounts(1, 1)
    const wechat = row(both, wx)
    assert.deepEqual(row(both, qq), attempt)
    assert.equal(wechat.attempt, edited)
    await slide(
      '两个平台都没收到回执',
      '打开微信，勾选「模拟无回执」，核对后确认演练。',
      'QQ 私聊和微信分别有一次待核实尝试。QQ 群稿仍可编辑，Telegram 已回复。',
      two,
      back,
    )
    await close()
    await visible(home.filter({ hasText: '2 条回复待核实' }))
    await slide(
      '分清两组数字',
      '关闭社交消息，观察首页提醒和侧栏。',
      '提醒显示两条待核实。侧栏的一条待回复是 QQ 群聊。',
      two,
      back,
    )
    await enter(2)
    await controls(wx, 'weixin')
    const first = await save(wechat, '暂未看到')
    await slide(
      '先保存微信',
      '从首页点「去核实」，对微信选择「暂未看到」，勾选后保存。演示暂缓本机处理。',
      '微信显示保存中，两条仍待核实。此时仍可处理 QQ。',
      two,
      back,
    )
    await click('2 待核实')
    await controls(qq, 'qq')
    assert.equal(await selected(), question)
    await close()
    await enter(2)
    await controls(qq, 'qq')
    assert.equal(await selected(), question)
    await slide(
      '回到另一条可处理记录',
      '点「2 待核实」。再关闭面板，从首页「去核实」进入。',
      '两个入口都定位到 QQ 私聊。微信仍在保存，QQ 显示自己的原尝试。',
      two,
      back,
    )
    const second = await save(attempt, '看到回复')
    assert.deepEqual(await checkCounts(1, 1), both)
    assert.deepEqual(await log.completed(), [])
    await slide(
      '两次保存都在进行',
      '对 QQ 选择「看到回复」，勾选后保存。',
      '没有锁住另一平台。两条尚未处理的保存不会提前扣掉待核实数。',
      two,
      back,
    )
    await second.release()
    await visible(card.filter({ hasText: '本机核实 · 看到回复' }))
    await list(1, 0, 0)
    await visible(q('.outside-filter'))
    await visible(letter(wx))
    assert.equal(await selected(), question)
    const left = await checkCounts(1, 0)
    assert.equal(left.version, both.version + 1)
    assert.equal(row(left, qq).outcome, 'seen')
    assert.deepEqual(row(left, wx), wechat)
    await slide(
      '后提交的 QQ 先完成',
      '先放行 QQ 保存，查看待核实列表和当前打开的记录。',
      '左侧只剩微信，右侧仍是刚核实的 QQ。当前记录没有自动跳到别的信。',
      one,
      back,
    )
    await close()
    await visible(home.filter({ hasText: '1 条回复待核实' }))
    await slide(
      '只剩一条待核实',
      '关闭面板，核对首页数量，再点「去核实」。',
      '待核实从两条减为一条。剩下的是微信，群聊草稿不计入核实。',
      one,
      back,
    )
    await enter(1)
    await controls(wx, 'weixin')
    assert.equal(await selected(), edited)
    await status.selectOption('draft')
    await letter(group).click()
    await controls(group, 'qq', draftGroup)
    await m.enter()
    await m.tag('待核实').click()
    await m.count(1)
    await m.choice(wx)
    await visible(m.current.locator('.bot-mark.weixin'))
    assert.ok(!(await m.root.innerText()).includes(edited))
    await slide(
      '从群稿用旋钮找微信',
      '切到「有草稿」，打开 QQ 群聊。点「旋钮选信」，选择「待核实」。',
      '只有一封微信。预览显示来信，不展示尝试发送的文字。',
      one,
      back,
    )
    await m.root.getByTitle(push, { exact: true }).click()
    await m.idle()
    await controls(wx, 'weixin')
    assert.equal(await status.inputValue(), 'all')
    assert.equal(await selected(), edited)
    assert.equal(await draft().count(), 0)
    await page.waitForFunction(() => document.activeElement?.matches('.letter-check'))
    const done = [...back, push]
    await slide(
      '按下只打开原尝试',
      '按下旋钮，核对平台、来信和原尝试。',
      '已退出草稿筛选。微信仍在保存，不能重复提交，也不会重发。',
      one,
      done,
    )
    await first.release()
    await visible(card.filter({ hasText: '本机核实 · 暂未看到' }))
    const end = await checkCounts(0, 0)
    assert.equal(end.version, left.version + 1)
    assert.deepEqual(row(end, qq), row(left, qq))
    assert.equal(row(end, wx).outcome, 'missing')
    assert.deepEqual(await log.completed(), [
      { id: attempt.id, version: left.version, error: false },
      { id: wechat.id, version: end.version, error: false },
    ])
    assert.deepEqual(
      (await log.calls()).slice(-4).map((c) => [c.op, c.id]),
      [
        ['reply', wechat.id],
        ['confirm', wechat.id],
        ['reviewReply', wechat.id],
        ['reviewReply', attempt.id],
      ],
    )
    assert.equal(await q('.health-actions button.urgent').count(), 0)
    await status.selectOption('reviewed')
    await list(2, 0, 2)
    await slide(
      '两份结果分别保存',
      '放行微信，左侧选择「已核实」。',
      '两条人工记录都在。微信暂未看到，QQ 看到回复。已回复数仍为一条。',
      zero,
      done,
    )
    await close()
    await visible(home.filter({ hasText: '1 条社交消息待回复' }))
    assert.equal(await btn('去核实').count(), 0)
    await click('打开收件箱')
    await controls(group, 'qq', draftGroup)
    await m.enter()
    await m.count(1)
    await m.choice(group)
    await m.escape()
    await controls(group, 'qq', draftGroup)
    await slide(
      '只剩群聊草稿',
      '回到首页，从待回复提醒进入。打开旋钮选信，核对后按 Esc 返回。',
      '待核实已经清零。只剩 QQ 群聊一项待回复，原稿和桌面输入都在。',
      zero,
      done,
    )
    await finish(end, done, ['reply', 'confirm', 'reviewReply', 'reviewReply'])
  }

  async function inflightTour() {
    const resumed = [3, 2, 0, 0, 1, 0]
    const disconnected = [4, 1, 1, 0, 1, 1]
    const firstDraft = '先试试写一句问候。'
    const latestDraft = '今天先练五分钟。'
    const finalDraft = '我们先从一句早安开始吧。'
    const lost = q('dialog[aria-label="重新连接前核对"]')
    const other = (b) => b.letters.filter((l) => l.platform !== 'qq')
    const link = (b) => b.links.find((l) => l.platform === 'qq')
    const checkBadge = async (n) => {
      const badge = await page.evaluate(() => window.companion.socialBadge())
      assert.equal(badge.unknown, n)
      assert.equal(badge.byPlatform.qq.unknown, n)
    }
    async function drop(box) {
      await click('QQ 机器人')
      await click('模拟断线')
      await click('确认模拟断线')
      await visible(q('.old-mail'))
      const dropped = await inspect()
      assert.equal(link(dropped).phase, 'error')
      assert.equal(dropped.version, box.version + 1)
      assert.deepEqual(
        dropped.letters,
        box.letters.map((l) => (l.platform === 'qq' ? { ...l, working: false, expired: true } : l)),
      )
      await q('.social-sample button').click()
      await visible(lost)
      assert.equal(await lost.locator('.replace-list>div').count(), box.letters.length - 2)
      return dropped
    }
    async function replace(dropped) {
      await click('清空并模拟')
      await lost.waitFor({ state: 'hidden' })
      await visible(draft())
      await controls(qq, 'qq', '')
      await list(3, 2, 1)
      const b = await inspect(),
        fresh = row(b, qq)
      assert.equal(b.version, dropped.version + 2)
      assert.deepEqual(other(b), other(uncertain))
      assert.equal(link(b).phase, 'demo')
      assert.equal(link(b).stats.sent, 0)
      assert.equal(fresh.state, 'pending')
      for (const k of ['author', 'text', 'platform', 'peer', 'group']) assert.equal(fresh[k], attempt[k])
      for (const k of ['attempt', 'attemptedAt', 'reviewedAt', 'outcome', 'answer', 'expired'])
        assert.equal(fresh[k], undefined)
      assert.ok(!dropped.letters.some((l) => l.id === fresh.id))
      await checkBadge(0)
      return b
    }

    await click('记录核实结果')
    await page.getByLabel('暂未看到', { exact: true }).check()
    await page.getByLabel('我已核对模拟内容').check()
    await log.gate('reviewRequest')
    await click('保存到本机')
    await log.held()
    await visible(card.getByRole('status').filter({ hasText: '正在保存「暂未看到」' }))
    assert.deepEqual(await inspect(), uncertain)
    await checkBadge(1)
    await slide(
      '核实还在保存',
      '点「记录核实结果」，选择「暂未看到」，勾选核对后保存。演示暂缓本机处理。',
      '仍有一条待核实。保存中可切信，同一条不能再次提交。',
      waiting,
      back,
    )

    const old = await drop(uncertain)
    assert.ok((await lost.innerText()).includes(question))
    await slide(
      '断线时先核对',
      '模拟 QQ 断线，点「本地模拟」，核对日语私聊的原尝试和群聊。',
      '清单只有两封旧 QQ。微信和 Telegram 都不会被清掉。',
      disconnected,
      back,
    )
    await click('取消')
    await lost.waitFor({ state: 'hidden' })
    assert.deepEqual(await inspect(), old)
    await checkBadge(1)
    await slide(
      '取消保留哪一条',
      '取消这次重连，再看列表中的日语私聊。',
      '旧尝试仍待核实。取消重连不会撤销已提交的保存，也不会恢复失效群稿。',
      disconnected,
      back,
    )
    await q('.social-sample button').click()
    const middle = await replace(old)
    const second = row(middle, qq)
    await draft().fill(firstDraft)
    await slide(
      '第二封同名私聊',
      '重新核对后点「清空并模拟」。在空白回复框写一句问候建议。',
      '旧私聊和群聊已移除。新信同名同文，待核实数归零。',
      resumed,
      back,
    )
    await log.release()
    assert.deepEqual(await log.delayed(), [
      { op: 'reviewReply', id: attempt.id, draft: false, error: true, version: middle.version },
    ])
    await controls(qq, 'qq', firstDraft)
    assert.deepEqual(await inspect(), middle)
    assert.equal(await q('.social-error').count(), 0)
    await checkBadge(0)
    await slide(
      '旧保存请求现在才到',
      '放行第一次连接的核实请求，再看第二封信。',
      '旧信已经移除，保存被拒绝。新信没有核实标记，输入没有变化。',
      resumed,
      back,
    )
    await log.gate('draft')
    await s.generate('warm')
    await log.held()
    assert.ok(await draft().isDisabled())
    assert.deepEqual((await log.delayed())[1], {
      op: 'confirm',
      id: second.id,
      error: false,
      draft: true,
      version: middle.version,
    })
    await slide(
      '拟稿已生成，窗口还没收到',
      '第二封信选择「体贴」，核对后生成本地草稿。演示暂缓返回结果。',
      '原稿保留，拟稿结果尚未显示。此时可以切换到连接设置。',
      resumed,
      back,
    )
    const again = await drop(middle)
    await slide(
      '再次断开 QQ',
      '模拟断线并核对重连清单。',
      '这次只列第二封日语私聊。第一次连接的两条记录都没有回来。',
      [3, 1, 0, 0, 1, 1],
      back,
    )
    const final = await replace(again)
    const third = row(final, qq)
    assert.notEqual(third.id, attempt.id)
    await draft().fill(latestDraft)
    await s.compare('ask')
    await click('替换全文')
    await s.suggestion.fill(finalDraft)
    await slide(
      '第三封信独立改写',
      '在第三封同名信写一份新稿，生成本地拟稿，选择「替换全文」并编辑建议。',
      '对照页同时保留当前原稿和未采用的新建议。',
      resumed,
      back,
    )
    await log.release()
    assert.deepEqual(await inspect(), final)
    assert.equal(await s.dialog.count(), 1)
    assert.equal(await s.original.textContent(), latestDraft)
    assert.equal(await s.output.textContent(), finalDraft)
    assert.equal(await s.suggestion.inputValue(), finalDraft)
    assert.equal(await q('.social-error').count(), 0)
    await slide(
      '迟到的拟稿没有覆盖新建议',
      '放行第二封信已经生成的拟稿，再核对两栏和采用预览。',
      '对照页仍属于第三封信，没有自动采用，也没有补发。',
      resumed,
      back,
    )
    await s.apply.click()
    await s.idle()
    await controls(qq, 'qq', finalDraft)
    await slide(
      '只采用眼前这一稿',
      '点「采用到草稿」，核对新信回复框。',
      '新稿可以正常采用，仍是待回复状态。',
      resumed,
      back,
    )
    await m.enter()
    await m.count(2)
    await m.choice(qq)
    await select(right, wx, 'weixin')
    await open(wx, 'weixin', edited)
    const done = [...back, right, push]
    await slide(
      '旋钮找回微信',
      '顺时针转一格并按下，查看另一平台的原稿。',
      '微信第二版和桌面输入都在，Telegram 仍是唯一已回复的消息。',
      resumed,
      done,
    )
    await letter(qq).click()
    await controls(qq, 'qq', finalDraft)
    await checkBadge(0)
    assert.deepEqual(
      (await log.calls()).slice(-9).map((c) => [c.op, c.id ?? c.platform]),
      [
        ['reviewReply', attempt.id],
        ['demoDrop', 'qq'],
        ['demo', 'qq'],
        ['draft', second.id],
        ['confirm', second.id],
        ['demoDrop', 'qq'],
        ['demo', 'qq'],
        ['draft', third.id],
        ['confirm', third.id],
      ],
    )
    await finish(final, done, [
      'reviewReply',
      'demoDrop',
      'demo',
      'draft',
      'confirm',
      'demoDrop',
      'demo',
      'draft',
      'confirm',
    ])
  }

  async function relayTour() {
    const old = row(uncertain, wx)
    const t = await page.evaluate(() => Date.now())
    const at = t + 900000
    const panel = q('dialog[aria-label="提醒与免打扰"]')
    const lost = q('dialog[aria-label="重新连接前核对"]')
    const nav = btn('社交消息').locator('small')
    const bar = q('.mail-notice span')
    const label = '本地模拟 · 微信 · 1 条来信待回复'
    const offline = [4, 1, 1, 0, 1, 1]
    const same = [4, 2, 1, 0, 1, 0]
    const other = (box) => box.letters.filter((l) => l.platform !== 'weixin')
    const badge = () => page.evaluate(() => window.companion.socialBadge())
    let events = back
    async function record(title, instruction, result, counts = same) {
      const box = await inspect()
      assert.deepEqual(other(box), other(uncertain))
      assert.deepEqual(stats(box), stats(uncertain))
      const offset = (await page.evaluate(() => Date.now())) - at
      await slide(title, instruction, result, counts, events, { offset, sidebar: await nav.textContent() })
    }
    async function home() {
      await visible(bar.filter({ hasText: label }))
      assert.equal(await bar.innerText(), label)
      assert.equal(await nav.innerText(), '1 待回复')
    }
    async function preview() {
      await q('.social-sample button').click()
      await visible(btn('清空并模拟'))
      const rows = lost.locator('.replace-list>div')
      assert.equal(await rows.count(), 1)
      assert.ok((await rows.innerText()).includes(wx))
      assert.doesNotMatch(await lost.innerText(), /日语|图书馆|倒序|辛苦了|Telegram/)
    }
    await wakeAndWait(ctx, t)
    await click('提醒与免打扰')
    await click('QQ提醒')
    await click('1 小时')
    await panel.getByTitle('关闭').click()
    await close()
    await home()
    const initialBadge = await badge()
    await record(
      '先看旧连接的提醒',
      '让 QQ 单独静音一小时。关闭收件箱，对照首页与全箱计数。',
      '侧栏只计微信的一封待回复。QQ 群稿和待核实私聊都留在收件箱里。',
    )
    await click('打开收件箱')
    await list(1, 1, 0)
    await controls(wx, 'weixin', edited)
    await record(
      '旧提醒打开原稿',
      '从微信提醒进入收件箱。核对小禾的加班来信。',
      '旧连接仍有效，回复框里是先前改过的第二版。',
    )
    await click('重置筛选')
    await click('提醒与免打扰')
    await click('全部平台提醒')
    await click('15 分钟')
    await panel.getByTitle('关闭').click()
    await click('微信 ClawBot')
    await click('模拟断线')
    await click('确认模拟断线')
    await visible(q('.old-mail'))
    await list(4, 1, 2)
    assert.equal(await nav.textContent(), '免打扰')
    await wakeAndWait(ctx, t)
    const dropped = await inspect()
    assert.deepEqual(row(dropped, wx), { ...old, working: false, expired: true })
    await preview()
    await record(
      '微信断线后先看清单',
      '再将全部平台暂停十五分钟。模拟微信断线，点「本地模拟」。',
      '清单只列出失效的微信旧信，原稿已失效。其他三个记录都不在清单里。',
      offline,
    )
    await lost.getByRole('button', { name: '取消', exact: true }).click()
    await lost.waitFor({ state: 'hidden' })
    assert.deepEqual(await inspect(), dropped)
    assert.equal((await log.ops()).filter((op) => op === 'demo').length, 3)
    await record(
      '取消不替换来信',
      '点「取消」，仍在同一个收件箱里检查连接状态。',
      '没有重新连接，也没有清掉旧信。QQ 群聊仍能回复。',
      offline,
    )
    await preview()
    await log.gate('badge')
    await setMailTime(ctx, at, false)
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
    await log.held()
    const delayed = await log.heldBadge()
    assert.equal(delayed.version, dropped.version)
    assert.equal(delayed.byPlatform.weixin.errors, 1)
    await click('清空并模拟')
    await lost.waitFor({ state: 'hidden' })
    await controls(wx, 'weixin', '')
    await list(4, 2, 1)
    const connected = await inspect()
    const fresh = row(connected, wx)
    assert.notEqual(fresh.id, old.id)
    for (const k of ['text', 'author', 'platform', 'peer', 'group']) assert.equal(fresh[k], old[k])
    assert.equal(connected.version, dropped.version + 2)
    const current = await badge()
    for (const k of ['pending', 'unknown', 'errors', 'urgent', 'byPlatform'])
      assert.deepEqual(current[k], initialBadge[k])
    assert.notEqual(current.changes.weixin.pending, initialBadge.changes.weixin.pending)
    assert.deepEqual(current.changes.qq, initialBadge.changes.qq)
    await visible(nav.filter({ hasText: '1 待回复' }))
    await record(
      '同名同文，换了一封信',
      '再次核对。到全局恢复时先留住断线时的旧计数，点「清空并模拟」。',
      '新微信的名字、正文和首页数字都和原来一样。回复框是空的，旧稿没有带过来。',
    )
    await close()
    await home()
    await log.release()
    await home()
    await record(
      '旧计数最后到达',
      '关闭收件箱，等微信新提醒显示后再放回旧计数。',
      '没有回到连接异常。侧栏仍计一封，QQ 仍处于单独静音。',
    )
    const releases = (await log.closedLetters()).length
    await click('打开收件箱')
    await list(1, 1, 0)
    await controls(wx, 'weixin', '')
    await record(
      '新提醒定位到新微信',
      '点「打开收件箱」，查看平台、原文和回复框。',
      '只列出新连接上的微信来信。回复框没有旧稿，桌面输入仍在。',
    )
    await m.enter()
    await m.count(3)
    await m.choice(wx)
    await select(right, qq, 'qq')
    await m.root.getByTitle(push, { exact: true }).click()
    await m.idle()
    await controls(qq, 'qq')
    assert.equal(await card.locator('.attempt-text').innerText(), question)
    assert.deepEqual((await log.closedLetters()).slice(releases), [fresh.id])
    events = [...events, right, push]
    await record(
      '旋钮定位待核实私聊',
      '从新微信顺时针转一格并按下。',
      '回到 QQ 日语私聊，能核对原来的尝试文字。上一封实际打开的是重连后的微信。',
    )
    await m.enter()
    await select(right, group, 'qq')
    await open(group, 'qq', draftGroup)
    events = [...events, right, push]
    await record(
      '再转一格看群稿',
      '从日语私聊顺时针一格并按下。',
      '群聊的门口见草稿仍在，没有串到另一封小禾的来信。',
    )
    await m.enter()
    await select(right, wx, 'weixin')
    await open(wx, 'weixin', '')
    events = [...events, right, push]
    await record(
      '转回空白回复框',
      '再顺时针一格按下，转回微信。',
      '累计七格六次按下。新信没有继承旧稿，QQ 私聊与群聊仍分开。',
    )
    await click('提醒与免打扰')
    await click('QQ提醒')
    await click('恢复提醒')
    await panel.getByTitle('关闭').click()
    await close()
    await visible(bar.filter({ hasText: '1 条回复待核实' }))
    assert.equal(await nav.innerText(), '2 待回复')
    await click('去核实')
    await controls(qq, 'qq')
    assert.equal(await card.locator('.attempt-text').innerText(), question)
    assert.deepEqual(await inspect(), connected)
    await record(
      '恢复 QQ 后查看原尝试',
      '手动恢复 QQ 提醒，回到首页，点「去核实」。',
      '全箱四封。两封待回复、一条待核实、一条已回复。尝试记录没有被重发。',
    )
    await finish(connected, events, ['demoDrop', 'demo'])
  }

  async function quietTour() {
    const end = row(uncertain, group).expiresAt
    const pause = q('dialog[aria-label="提醒与免打扰"]')
    const task = (platform, name) =>
      pause.getByRole('group', { name: platform, exact: true }).getByRole('button', { name, exact: true })
    const bar = q('.mail-notice')
    const nav = btn('社交消息').locator('small')
    const incoming = '数字排序好了，还能倒序吗？'
    const reply = '可以，把减法的顺序反过来。'
    const before = [5, 3, 1, 0, 1, 0]
    const after = [5, 2, 1, 0, 1, 1]
    const home = async (count, label) => {
      await visible(nav.filter({ hasText: count }))
      assert.equal(await nav.innerText(), count)
      if (label) {
        await visible(bar.filter({ hasText: label }))
        assert.equal(await bar.locator('span').innerText(), label)
      } else assert.equal(await bar.count(), 0)
    }
    let events = back
    async function record(title, instruction, result, counts) {
      const offset = (await page.evaluate(() => Date.now())) - end
      const badge = await page.evaluate(() => window.companion.socialBadge())
      assert.deepEqual(
        [badge.pending, badge.urgent, badge.unknown],
        [counts[1], Number(offset >= -600000 && offset < 0), 1],
      )
      const box = await inspect()
      assert.deepEqual(row(box, qq), attempt)
      assert.deepEqual(row(box, tg), row(uncertain, tg))
      assert.deepEqual(stats(box), stats(uncertain))
      await slide(title, instruction, result, counts, events, {
        offset,
        urgent: badge.urgent,
        sidebar: await nav.textContent(),
      })
    }
    await setMailTime(ctx, end - 900000)
    await click('提醒与免打扰')
    for (const name of ['微信', 'QQ', '全部平台']) {
      await click(name + '提醒')
      await click(name === '微信' ? '1 小时' : '15 分钟')
      await visible(pause.getByRole('status').filter({ hasText: '免打扰至' }))
    }
    await record(
      '给三个范围分别定时',
      '群聊截止前十五分钟打开提醒。先把微信暂停一小时，再把 QQ 和全部平台各暂停十五分钟。',
      'QQ 和全局将在群聊到期时一同恢复。微信还要多等四十五分钟。',
      waiting,
    )
    await pause.getByTitle('关闭').click()
    await click('Telegram Bot')
    await page.getByLabel('模拟发信人').selectOption({ label: '小禾' })
    await page.getByLabel('模拟来信').fill(incoming)
    await click('添加来信')
    await controls(incoming, 'telegram', '')
    await draft().fill(reply)
    await close()
    await home('免打扰')
    await record(
      '静音期间又收到一封',
      '模拟小禾从 Telegram 追问倒序，写好草稿后关闭收件箱。',
      '全箱多了一封待回复的信。侧栏只显示免打扰，首页没有提醒条。',
      before,
    )
    await setMailTime(ctx, end - 600000)
    await click('社交消息')
    await list(5, 3, 1)
    await click('提醒与免打扰')
    await visible(task('QQ', '1 即将到期'))
    await visible(task('QQ', '1 待核实'))
    await visible(task('微信', '1 待回复'))
    await visible(task('Telegram', '1 待回复'))
    assert.doesNotMatch(await pause.innerText(), /小禾|倒序|图书馆|日语|辛苦/)
    await record(
      '手动查看全部待办',
      '在截止前十分钟模拟唤醒，打开社交消息和提醒面板。',
      'QQ 有一封临期和一条待核实。微信与 Telegram 各有一封待回复。',
      before,
    )
    await task('QQ', '1 即将到期').click()
    await controls(group, 'qq', draftGroup)
    await close()
    await setMailTime(ctx, end - 1, false)
    await home('免打扰')
    await record(
      '还差一毫秒',
      '从临期按钮核对图书馆群聊的草稿后退出。将模拟时钟推进到截止前一毫秒。',
      '侧栏仍然静音，临期信尚可回复。',
      before,
    )
    const baseline = await inspect()
    await setMailTime(ctx, end, false)
    const visibleAgain = () => page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
    await visibleAgain()
    // No inspection IPC until the window itself has caught up.
    await home('1 待回复', '本地模拟 · QQ · 1 条回复待核实')
    assert.match(await btn('查看全部提醒与免打扰').innerText(), /2 项/)
    const ended = await inspect()
    assert.deepEqual(
      ended.letters,
      baseline.letters.map((l) => (l.text === group ? { ...l, expired: true } : l)),
    )
    await record(
      '同一刻恢复与到期',
      '模拟窗口先切回可见。QQ 和全局同时结束免打扰，图书馆群聊正好过期。',
      '侧栏只计 Telegram 一封待回复。首页先显示 QQ 私聊待核实，微信仍在静音。',
      after,
    )
    await click('去核实')
    await controls(qq, 'qq')
    assert.equal(await card.locator('.attempt-text').innerText(), question)
    await close()
    await click('隐藏社交提醒')
    const next = '本地模拟 · Telegram · 1 条来信待回复'
    await home('1 待回复', next)
    for (let i = 0; i < 2; i++) {
      await wakeAndWait(ctx, end)
      await visibleAgain()
      await home('1 待回复', next)
    }
    assert.match(await btn('查看全部提醒与免打扰').innerText(), /2 项/)
    await record(
      '隐藏后连续唤醒',
      '核对 QQ 日语私聊的尝试文字，退出并隐藏这条提醒。模拟连续唤醒两次。',
      '待核实记录没有丢失，也没有再次盖住 Telegram。铃铛仍计入隐藏项。',
      after,
    )
    await click('打开收件箱')
    await list(1, 1, 0)
    await controls(incoming, 'telegram', reply)
    await record(
      '从提醒回到新草稿',
      '点「打开收件箱」，对照倒序问题与回复框。',
      '只定位到 Telegram 新信，保留未发送的草稿。原来的排序回复也还在。',
      after,
    )
    await click('提醒与免打扰')
    await visible(task('QQ', '1 待核实'))
    assert.equal(await task('QQ', '1 即将到期').count(), 0)
    await task('微信', '1 待回复').click()
    await controls(wx, 'weixin', edited)
    await m.enter()
    await m.count(3)
    await m.choice(wx)
    await select(right, qq, 'qq')
    await m.root.getByTitle(push, { exact: true }).click()
    await m.idle()
    await controls(qq, 'qq')
    assert.equal(await card.locator('.attempt-text').innerText(), question)
    events = [...events, right, push]
    await record(
      '旋钮打开待核实私聊',
      '在提醒面板手动打开仍静音的微信。再用旋钮顺时针一格，按下打开 QQ。',
      '只有三项可选。实际打开日语私聊，原来的尝试文字仍在。过期群聊没有进入旋钮列表。',
      after,
    )
    await m.enter()
    await select(left, wx, 'weixin')
    await open(wx, 'weixin', edited)
    events = [...events, left, push]
    await status.selectOption('draft')
    await list(2, 2, 0)
    await controls(wx, 'weixin', edited)
    await record(
      '反向转回微信',
      '逆时针一格并按下，再筛选「有草稿」。',
      '只剩微信第二版和 Telegram 新稿。微信静音期间也可以主动查看和编辑。',
      after,
    )
    await close()
    await setMailTime(ctx, end + 2700000)
    await home('2 待回复', '1 条回复待核实')
    await record(
      '微信单独恢复',
      '模拟时钟推进到群聊截止后四十五分钟，微信的一小时免打扰结束。',
      '侧栏重新计入两封待回复。全箱五封信，QQ 群聊已过期，私聊仍待核实，没有补发。',
      after,
    )
    await click('社交消息')
    // The inbox header, review button and cleanup preview have distinct totals.
    await waitCount(5)
    assert.equal(await q('.inbox-heading small').innerText(), '5 条 · 2 待回复')
    await visible(btn('1 待核实'))
    assert.equal((await clear.innerText()).trim(), '清理已处理 2')
    const final = await inspect()
    assert.deepEqual(
      final.letters.filter((l) => l.state === 'unknown'),
      [attempt],
    )
    await clear.click()
    const preview = q('dialog[aria-label="清理已处理的来信？"]')
    await visible(preview)
    const names = await preview.locator('.clear-preview > div > p:first-of-type').allTextContents()
    assert.deepEqual(names.sort(), [group, tg].sort())
    await preview.getByRole('button', { name: '取消', exact: true }).click()
    await preview.waitFor({ state: 'detached' })
    assert.deepEqual(await inspect(), final)
    console.log('  收尾核对 · 5 条 / 2 待回复 / 1 待核实 / 可清理 2 条，只有已回复和已过期，取消后未移除')

    assert.deepEqual(final.letters, ended.letters)
    assert.deepEqual(final.links, ended.links)
    await finish(final, events, ['example'])
  }

  async function expiryTour() {
    const sheet = q('dialog[aria-label="提醒与免打扰"]')
    const platforms = sheet.locator('.quiet-platforms')
    const before = [4, 2, 1, 0, 1, 0]
    const after = [4, 1, 1, 0, 1, 1]
    const base = row(uncertain, group)
    let mark
    async function time(item, offset, urgent, wake = true) {
      await setMailTime(ctx, item.expiresAt + offset, wake)
      const badge = await page.evaluate(() => window.companion.socialBadge())
      const counts = (b) => [b.pending, b.urgent, b.unknown]
      assert.deepEqual(counts(badge), [offset < 0 ? 2 : 1, urgent, 1])
      assert.deepEqual(counts(badge.byPlatform.qq), [offset < 0 ? 1 : 0, urgent, 1])
      assert.deepEqual(counts(badge.byPlatform.weixin), [1, 0, 0])
      const nav = btn('社交消息').locator(
        urgent ? '.social-unread.important' : '.social-unread:not(.important)',
      )
      await visible(nav.filter({ hasText: badge.pending + ' 待回复' }))
      const box = await inspect()
      assert.equal(box.version, badge.version)
      assert.deepEqual(row(box, qq), attempt)
      assert.deepEqual(row(box, wx), row(start, wx))
      assert.deepEqual(row(box, tg), row(start, tg))
      assert.deepEqual(stats(box), stats(uncertain))
      assert.equal(!!row(box, item.text).expired, offset >= 0)
      mark = { offset, urgent: badge.urgent }
      console.log('  距截止的毫秒偏移', offset, '临期', badge.urgent)
    }
    const record = (title, instruction, result, counts, events = back) =>
      slide(title, instruction, result, counts, events, mark)
    async function reminders(urgent, available) {
      if (!(await sheet.isVisible())) await click('提醒与免打扰')
      await visible(sheet)
      const groupFor = (name) => platforms.getByRole('group', { name, exact: true })
      assert.equal(await platforms.getByRole('group').count(), 2)
      await visible(groupFor('QQ').getByText('1 待核实', { exact: true }))
      await visible(groupFor('微信').getByText('1 待回复', { exact: true }))
      const soon = groupFor('QQ').getByText('1 即将到期', { exact: true })
      const pending = groupFor('QQ').getByText('1 待回复', { exact: true })
      if (urgent) await visible(soon)
      if (available && !urgent) await visible(pending)
      assert.equal(await soon.count(), urgent)
      assert.equal(await pending.count(), available - urgent)
      assert.doesNotMatch(await sheet.innerText(), /图书馆|日语|今晚|小禾/)
    }
    const leave = () => sheet.getByTitle('关闭', { exact: true }).click()
    const expiredRow = async (text) => {
      await visible(letter(text).filter({ hasText: '已过期' }))
      await controls(text, 'qq')
      await visible(q('.letter-view').filter({ hasText: '已超过回复时限' }))
      assert.equal(await draft().count(), 0)
    }
    // Set both clocks to the same absolute instant. Only re-arm timers at
    // safe intervals, never with a frozen clock 1 ms before a boundary.
    await time(base, -600001, 0, false)
    await reminders(0, 1)
    await record(
      '临期提醒开始前',
      '打开「提醒与免打扰」。后台把模拟时钟设在群聊截止前十分钟零一毫秒。',
      'QQ 私聊待核实。群聊和微信都还可以回复，尚无临期提醒。',
      before,
    )
    await time(base, -600000, 1)
    await visible(letter(group).locator('.reply-time.urgent'))
    await reminders(1, 1)
    await record(
      '刚进入十分钟提醒',
      '保持提醒面板打开。模拟时钟前进一毫秒，来到截止前十分钟。',
      'QQ 一封即将到期，另一封仍待核实。微信一封待回复。提醒没有显示消息正文。',
      before,
    )
    await leave()
    await letter(group).click()
    await controls(group, 'qq', draftGroup)
    await time(base, -30000, 1)
    await click('核对回复')
    await visible(btn('确认模拟回复'))
    assert.match(await s.send.innerText(), /群聊/)
    assert.equal(await s.send.locator('.review-peer p').textContent(), group)
    assert.equal(await s.send.locator('.social-review').textContent(), draftGroup)
    await time(base, -1, 1, false)
    await visible(s.send.locator('.reply-time').filter({ hasText: '剩 1 秒' }))
    await record(
      '截止前一毫秒',
      '提前三十秒打开群聊回复核对页，停在确认按钮前。模拟时钟推进到最后一毫秒。',
      '原信和手写回复仍可核对。界面按秒向上取整。此时没有点确认。',
      before,
    )
    await time(base, 0, 0)
    await s.send.waitFor({ state: 'hidden' })
    await expiredRow(group)
    await list(4, 1, 2)
    const ended = await inspect()
    assert.deepEqual(
      ended.letters,
      uncertain.letters.map((l) => (l.id === base.id ? { ...l, expired: true } : l)),
    )
    await record(
      '正好到期，核对页关闭',
      '模拟在群聊回复期限到达时唤醒。原确认页应自动关闭，仍能查看原信。',
      '旧确认没有提交。只给群聊标记过期，私聊的待核实状态和尝试文字保留。',
      after,
    )
    await time(base, 1, 0)
    await reminders(0, 0)
    await record(
      '唤醒后再看提醒',
      '再次打开提醒面板，核对各平台的待办。',
      '临期提醒已退出。QQ 待核实、微信待回复各一封，均可继续处理。',
      after,
    )
    await leave()

    const writing = '要把读书笔记整理一下吗？'
    const originalDraft = '我整理前两章。'
    await ctx.writeMessage('小禾', writing)
    const second = row(await inspect(), writing)
    await draft().fill(originalDraft)
    await time(second, -30000, 1)
    await s.compare('ask')
    await click('替换全文')
    await s.suggestion.fill('我今晚把前两章发给你。')
    assert.equal(await s.original.textContent(), originalDraft)
    assert.equal(await s.output.textContent(), '我今晚把前两章发给你。')
    await record(
      '改写中的第二封',
      '仍用当前收件箱。新增一封 QQ 笔记私聊，先写原稿，再生成并编辑本地拟稿。先别采用。',
      '手写原稿和拟稿可以对照。第一封群聊已经过期，微信草稿仍在。',
      [5, 2, 1, 0, 1, 1],
    )
    await time(second, 1000, 0)
    await s.idle()
    await expiredRow(writing)
    assert.doesNotMatch(await q('.letter-view').innerText(), /前两章/)
    await record(
      '跨过期限，拟稿退出',
      '模拟唤醒时已经超过第二封信的期限一秒。核对拟稿窗口和回复框。',
      '未采用的改写随窗口关闭。过期原信保留，手写稿退出可回复草稿列表。',
      [5, 1, 1, 0, 1, 2],
    )

    const last = '下午几点碰面？'
    await ctx.writeMessage('小禾', last, true)
    const third = row(await inspect(), last)
    await draft().fill('三点半。')
    await time(third, -30000, 1)
    await m.enter()
    await m.count(3)
    await m.choice(last)
    await record(
      '预选第三封',
      '再模拟一条 QQ 群聊，写好回复并打开「旋钮选信」。停在碰面问题上。',
      '还有三项可选。当前预选是临期群聊，旁边是待核实的私聊和微信草稿。',
      [6, 2, 1, 0, 1, 2],
    )
    await time(third, 0, 0)
    await m.count(2)
    await visible(m.root.getByRole('alert').filter({ hasText: '重新选择' }))
    const press = m.root.getByTitle(push, { exact: true })
    await press.click()
    await press.click()
    assert.equal(await m.current.count(), 0)
    assert.ok(await btn('打开来信').isDisabled())
    await m.opened(last)
    const remaining = [6, 1, 1, 0, 1, 3]
    const ignored = [...back, push, push]
    await record(
      '连按两次不跳信',
      '第三封到期后直接按两次中间旋钮。先不要转动。',
      '失效预选已清空。列表仍有两项，连按没有打开下一封。',
      remaining,
      ignored,
    )
    await select(left, wx, 'weixin')
    await open(wx, 'weixin', edited)
    const events = [...ignored, left, push]
    await status.selectOption('draft')
    await list(1, 1, 0)
    await controls(wx, 'weixin', edited)
    await record(
      '重选后回到微信',
      '逆时针转一格并按下，筛选「有草稿」。',
      '只剩微信第二版。三封过期信都没有可用草稿。',
      remaining,
      events,
    )
    await status.selectOption('all')
    await list(6, 1, 4)
    await letter(tg).click()
    assert.equal(await q('.mine-bot').innerText(), accepted)
    await letter(qq).click()
    await visible(card)
    assert.equal(await card.locator('.attempt-text').innerText(), question)
    assert.equal(await draft().count(), 0)
    const final = await inspect()
    assert.deepEqual(final.letters, [
      { ...third, expired: true },
      { ...second, expired: true },
      ...ended.letters,
    ])
    await record(
      '待核实证据仍在',
      '回到全部来信。核对 Telegram 排序建议，再打开最初的 QQ 日语私聊。',
      '尝试文字、尝试时间和桌面输入未改变。三封过期，一封待回复，一封待核实，一封已回复。QQ 没有补发。',
      remaining,
      events,
    )
    // Include all ten read-only badge probes in the sequence. No extra confirm may slip in.
    const probes = (n) => Array(n).fill('badge')
    await finish(final, events, [
      ...probes(3),
      'reply',
      ...probes(3),
      'example',
      'badge',
      'draft',
      'confirm',
      'badge',
      'example',
      ...probes(2),
    ])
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
if (report)
  saveTour(slides, subject, {
    reconnect,
    expiry,
    quiet,
    relay,
    inflight,
    pair,
    twins,
    authors,
    receipts,
    capacity,
    wake,
    restore,
  })
if (restore)
  console.log(
    '通过 · 恢复 QQ 时仍静音微信，旧满箱入口未选信，两次让位，旋钮与三平台草稿均保留，模拟回复零次',
  )
else if (wake)
  console.log(
    '通过 · 满箱同刻到期，旧旋钮确认不改选，前两封依次让位，重新核对后仅清一封，待核实与三平台有效草稿保留，模拟网关提交一次',
  )
else if (capacity)
  console.log(
    '通过 · 两次满箱拒收后核实原信，重投让位，旧清单停用，三平台草稿保留，QQ 模拟网关仅收到一次回复',
  )
else if (receipts)
  console.log('通过 · 无回执后清理原群来信，仅手动回复新信，重连前后累计拦截四次重投，同编号私聊独立入箱')
else
  console.log(
    authors
      ? '通过 · 同群新成员插入，拟稿撤销和私聊迟到结果均未串信，取消零回复，模拟网关仅收到原群原信一次，三份其他草稿完整'
      : twins
        ? '通过 · 同名同文的 QQ 群聊保存失败，只清已核实的私聊，回到原群重选保存，旧回包未复活私聊，两份草稿都在，无补发'
        : pair
          ? '通过 · 从首页交错核实微信和 QQ，后提交的先完成，待核实从两条到一条再到零，筛选与旋钮定位原尝试，群稿不变，无补发'
          : inflight
            ? '通过 · 同箱两次重连，旧保存到达时原信已移除，旧拟稿到达时新稿正在改写，新信、微信及桌面输入独立，无补发'
            : relay
              ? '通过 · 取消与重连逐项核对，微信同名同文同数新信不继承旧稿，迟到计数不回退，旋钮核对原尝试和群稿，无补发'
              : quiet
                ? '通过 · 静音中收信，双计时与群聊截止同刻，隐藏后重复唤醒、实际打开对象和两份有效草稿一致，无补发'
                : expiry
                  ? '通过 · 同箱三次到期，旧确认和未采用改写退出，旋钮连按未开邻信，微信、待核实、已回复和桌面输入保留'
                  : reconnect
                    ? '通过 · 断线后取消不清信，核实后重新确认，仅替换两封 QQ。新旧同文不串稿，其他平台及桌面输入完整，旋钮七格按六次，无补发'
                    : '通过 · 单窗口四封同名来信，旋钮转四格按三次。一次无回执、一次人工核实、只清一封，未重发，三封记录与三份草稿完整',
  )
