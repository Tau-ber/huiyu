import assert from 'node:assert/strict'
import type { TestContext } from 'node:test'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { Engine } from '../src/main/engine'
import { Store } from '../src/main/store'
import { Vault } from '../src/main/vault'
import type { Command } from '../src/shared/api'
import { sameLayout, type LayoutEdit, type LayoutSource } from '../src/shared/layouts'

export function setup(t: TestContext) {
  mkdirSync('.tmp', { recursive: true })
  const dir = mkdtempSync('.tmp/layouts-')
  const db = join(dir, 'companion.sqlite')
  const vault = new Vault(dir, {
    isEncryptionAvailable: () => false,
    getSelectedStorageBackend: () => 'basic_text',
    encryptString: () => assert.fail(),
    decryptString: () => assert.fail(),
  })
  let engine = new Engine(new Store(db), vault)
  t.after(() => {
    engine.close()
    rmSync(dir, { recursive: true, force: true })
  })
  function reload() {
    engine.close()
    engine = new Engine(new Store(db), vault)
  }
  async function run(c: Command) {
    const result = await engine.run(c)
    assert.equal(result.error, undefined)
    assert.ok(!('layouts' in result.state))
    return result
  }
  async function list() {
    const result = await run({ op: 'layouts', action: 'list' })
    assert.ok(result.layouts)
    return result.layouts
  }
  async function change(edit: LayoutEdit, revision?: string) {
    const result = await run({ op: 'layouts', revision: revision ?? (await list()).revision, ...edit })
    assert.ok(result.layouts)
    assert.ok(sameLayout(result.state, result.layouts.current))
    return result.layouts
  }
  const apply = (source: LayoutSource) => change({ action: 'switch', source })
  async function reject(c: unknown, pattern = /./) {
    const r = await engine.run(c as Command)
    assert.match(r.error || '', pattern)
    assert.equal(r.layouts, undefined)
  }
  return { db, run, list, change, apply, reject, reload, store: () => engine.store }
}
