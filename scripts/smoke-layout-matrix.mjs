// Independent display oracle for all ordered pairs at the library limit.
// Use the command API only to prepare and read back a disposable fixture.
// Between reads, drive the comparison exclusively through its DOM controls.
import assert from 'node:assert/strict'
import { offlineWindow } from './offline-window.mjs'

const actions = {
  continue: '继续',
  stop: '停止',
  new: '新会话',
  prev: '上一项',
  confirm: '确认',
  next: '下一项',
  mode: '切换模式',
  memory: '记忆',
  ask: '快速提问',
  resume: '续聊清单',
  phrases: '聊天常用语',
  inbox: '旋钮选信',
  none: '留空',
}
const codes = Object.keys(actions)
const fixtures = Array.from({ length: 16 }, (_, n) => ({
  name: '对照方案（' + (n + 1) + '）',
  // Repeat four complete layouts under different names. Vary the other keys
  // by position so not every differing pair has the same set of highlights.
  mapping: Array.from({ length: 9 }, (_, i) => codes[((n % 12) * (i + 1) + 2 * i) % codes.length]),
  dial: n % 2 ? 'person' : 'room',
}))
assert.deepEqual(new Set(fixtures.flatMap((f) => f.mapping)), new Set(codes))

await offlineWindow('layout-matrix', async ({ page, q, click, visible, size }) => {
  await size(720, 550)
  const run = async (command) => {
    const r = await page.evaluate((c) => window.companion.run(c), command)
    assert.equal(r.error, undefined)
    return r
  }
  const list = async () => (await run({ op: 'layouts', action: 'list' })).layouts
  for (const { mapping, dial, name } of fixtures) {
    await run({ op: 'map', mapping, dial })
    await run({ op: 'layouts', action: 'save', name, revision: (await list()).revision })
  }
  const before = await list()
  assert.deepEqual(
    before.items.map(({ id, ...content }) => content),
    fixtures,
  )
  await page.reload()
  await visible(q('.composer textarea'))
  await q('.navfoot button').filter({ hasText: 'SU7 设备' }).click()
  await click('我的方案')
  await click('对比方案')
  await visible(q('.layout-compare-maps'))
  const pairs = await page.evaluate(
    async (names) => {
      const nodes = (selector) => Array.from(document.querySelectorAll('dialog[open] ' + selector))
      const current = () => nodes('.layout-compare-names strong').map((el) => el.textContent)
      async function act(element, done) {
        if (!element || element.disabled) throw new Error('Missing comparison control')
        element.click()
        await Promise.resolve()
        for (let i = 0; i < 100 && !done(); i++) await new Promise((resolve) => setTimeout(resolve, 5))
        if (!done()) throw new Error('Did not finish ' + element.textContent)
      }
      async function choose(side, name) {
        if (current()[side] === name) return
        if (current()[1 - side] === name) {
          await act(nodes('.layout-compare-swap')[0], () => current()[side] === name)
          return
        }
        const options = () => nodes('.layout-compare-options [role=option]')
        await act(nodes('.layout-compare-names button')[side], () => options().length === 15)
        const choice = options().find((el) => el.querySelector('strong').textContent === name)
        await act(choice, () => current()[side] === name)
      }
      const results = []
      for (const a of names) {
        await choose(0, a)
        for (const b of names) {
          if (a === b) continue
          await choose(1, b)
          const maps = nodes('.layout-compare-maps .layout-diagram').map((map) =>
            Array.from(map.children, (cell) => [
              cell.querySelector('small').textContent,
              cell.lastChild.textContent,
              cell.dataset.changed === 'true',
            ]),
          )
          await act(
            nodes('.layout-compare-tools button')[1],
            () => nodes('.layout-compare-rows').length === 1,
          )
          const rows = nodes('.layout-compare-rows tbody tr').map((tr) =>
            Array.from(tr.children, (el) => el.textContent),
          )
          results.push({ names: current(), maps, rows })
          await act(
            nodes('.layout-compare-tools button')[0],
            () => nodes('.layout-compare-maps').length === 1,
          )
        }
      }
      return results
    },
    fixtures.map((f) => f.name),
  )
  assert.equal(pairs.length, 240)
  const values = (item) => [
    ...item.mapping.map((key) => actions[key]),
    item.dial === 'person' ? '选择角色' : '选择会话',
  ]
  const label = (i) => (i === 9 ? '旋钮' : 'K0' + (i + 1))
  let count = 0,
    same = 0
  for (const a of fixtures)
    for (const b of fixtures) {
      if (a === b) continue
      const actual = pairs[count++]
      const left = values(a),
        right = values(b)
      assert.deepEqual(actual.names, [a.name, b.name])
      const diff = left.flatMap((text, i) => (text === right[i] ? [] : [[label(i), text, right[i]]]))
      assert.deepEqual(actual.rows, diff, actual.names.join(' / '))
      if (!diff.length) same++
      assert.deepEqual(
        actual.maps,
        [left, right].map((values) => values.map((text, i) => [label(i), text, left[i] !== right[i]])),
        actual.names.join(' / '),
      )
    }
  assert.equal(same, 8)
  await click('返回我的方案')
  await visible(q('.layout-pin-manager'))
  assert.deepEqual(await list(), before)
  console.log(
    '通过 · 16 套方案实测 240 个左右组合，逐一核对 4800 个显示位置和全部差异表，8 对异名同键，原方案及恢复点未动',
  )
})
