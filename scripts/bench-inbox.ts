// Local Node benchmark. No renderer, platform network, user credentials or saved chats.
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { performance } from 'node:perf_hooks'
import { setTimeout as wait } from 'node:timers/promises'
import { SocialHub } from '../src/main/social/hub'
import type { BotHooks, Connector } from '../src/main/social/types'
import { inboxUpdates } from '../src/main/social/updates'
import { Store } from '../src/main/store'
import { Vault } from '../src/main/vault'
import { defaults, resultList } from '../src/shared/inbox'
import { inboxLimit, type Letter, type SocialCount } from '../src/shared/social'

const ms = (value: number) => Number(value.toFixed(3))
const total = 10_000
const offline = { pending: 0, unknown: 0, urgent: 0, errors: 0, online: 0, demo: 0, discarded: 0 }
assert.equal(inboxLimit, 60)

async function burst(dir: string, store: Store) {
  const storage = {
    isEncryptionAvailable: () => false,
    getSelectedStorageBackend: () => 'basic_text' as const,
    encryptString: (): never => assert.fail(),
    decryptString: (): never => assert.fail(),
  }
  const events: { at: number; count: SocialCount }[] = []
  const updates = inboxUpdates((count) => events.push({ at: performance.now(), count }))
  let incoming: BotHooks['incoming'] | undefined
  const qq: Connector = (credential, hooks) =>
    new Promise((resolve) => {
      assert.ok(credential)
      incoming = hooks.incoming
      hooks.signal.addEventListener('abort', () => resolve(), { once: true })
      hooks.ready(credential)
    })
  const unused: Connector = async () => assert.fail()
  const hub = new SocialHub(
    store,
    new Vault(dir, storage),
    new Vault(join(dir, 'social'), storage),
    { qq, weixin: unused, telegram: unused },
    updates.push,
  )
  try {
    const connected = await hub.run({
      op: 'connect',
      platform: 'qq',
      id: '12345678',
      secret: 'synthetic-benchmark-only',
      remember: false,
    })
    assert.equal(connected.error, undefined)
    assert.ok(incoming)
    // Let the 40 ms connection/READY update drain before timing incoming messages.
    await wait(65)
    const before = hub.snapshot()
    assert.deepEqual(
      events.map((e) => e.count),
      [
        {
          version: before.version,
          pending: 0,
          online: 1,
          demo: 0,
          urgent: 0,
          unknown: 0,
          errors: 0,
          full: false,
          discarded: 0,
          byPlatform: { qq: { ...offline, online: 1 }, weixin: offline, telegram: offline },
        },
      ],
    )
    events.length = 0

    const expiresAt = Date.now() + 3_600_000
    let replies = 0
    const reply = async () => {
      replies++
    }
    const start = performance.now()
    for (let i = 0; i < total; i++) {
      incoming({
        key: String(i),
        text: '合成来信' + i,
        author: '小禾',
        peer: 'sample-user',
        group: false,
        expiresAt,
        reply,
      })
    }
    const end = performance.now()
    // A timer cannot run while this synchronous producer owns the event loop.
    assert.equal(events.length, 0)
    await wait(65)
    const box = hub.snapshot()
    assert.equal(box.version - before.version, total)
    assert.equal(box.letters.length, 60)
    assert.equal(box.discarded, 9940)
    assert.equal(box.replayed, 0)
    assert.equal(replies, 0)
    assert.ok(
      box.letters.every((m, i) => m.state === 'pending' && m.text === '合成来信' + (inboxLimit - 1 - i)),
    )
    assert.deepEqual(
      events.map((e) => e.count),
      [
        {
          version: box.version,
          pending: 60,
          online: 1,
          demo: 0,
          urgent: 0,
          unknown: 0,
          errors: 0,
          full: true,
          discarded: 9940,
          byPlatform: {
            qq: { ...offline, online: 1, pending: 60, discarded: 9940 },
            weixin: offline,
            telegram: offline,
          },
        },
      ],
    )
    return {
      received: total,
      retained: box.letters.length,
      discarded: box.discarded,
      revisions: box.version - before.version,
      windowNotifications: events.length,
      latest: events[0].count,
      synchronousMs: ms(end - start),
      notificationFromStartMs: ms(events[0].at - start),
      notificationAfterLoopMs: ms(events[0].at - end),
    }
  } finally {
    updates.close()
    hub.close()
  }
}

function search() {
  const now = Date.now()
  const length = 8192
  const suffix = 'ｓＵ７－Ｍａｔｃｈ'
  const letters: Letter[] = Array.from({ length: inboxLimit }, (_, i) => ({
    id: String(i),
    at: now,
    platform: 'qq',
    demo: false,
    author: '小禾',
    peer: 'sample-user',
    group: false,
    text: String(i).padStart(2, '0') + '鱼'.repeat(length - suffix.length - 2) + suffix,
    state: 'pending',
    expiresAt: now + (((i * 17) % inboxLimit) + 1) * 1000,
  }))
  const filter = { ...defaults, query: '  Ｓu7-ＭatCH  ', urgentFirst: true }
  const expected = Array.from({ length: inboxLimit }, (_, i) => now + (i + 1) * 1000)
  const drafts = {}
  assert.ok(letters.every((m) => m.text.length === length))
  assert.equal(resultList(letters, { ...filter, query: 'su7-missing' }, drafts, now).length, 0)
  const warmup = 5
  const samples: number[] = []
  for (let i = -warmup; i < 100; i++) {
    const start = performance.now()
    const result = resultList(letters, filter, drafts, now)
    const elapsed = performance.now() - start
    assert.deepEqual(
      result.map((m) => m.expiresAt),
      expected,
    )
    if (i >= 0) samples.push(elapsed)
  }
  samples.sort((a, b) => a - b)
  const percentile = (p: number) => ms(samples[Math.ceil(samples.length * p) - 1])
  return {
    letters: letters.length,
    utf16UnitsEach: length,
    tailMatches: expected.length,
    warmup,
    rounds: samples.length,
    p50Ms: percentile(0.5),
    p95Ms: percentile(0.95),
  }
}

const dir = mkdtempSync(join(tmpdir(), 'su7-inbox-bench-'))
let store: Store | undefined
try {
  store = new Store(':memory:')
  const result = {
    node: process.version,
    platform: process.platform,
    arch: process.arch,
    burst: await burst(dir, store),
    normalizedSearchAndExpirySort: search(),
  }
  console.log(JSON.stringify(result, null, 2))
} finally {
  store?.db.close()
  rmSync(dir, { recursive: true, force: true })
}
