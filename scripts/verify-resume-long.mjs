import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { join, resolve, dirname, basename } from 'node:path'
import { offlineWindow } from './offline-window.mjs'
await offlineWindow('long-resume', async ({ app, page, visible, q, btn, click, size }) => {
  const dir = await app.evaluate(({ app }) => app.getPath('userData'))
  assert.equal(dirname(dir), resolve('.tmp'))
  assert.match(basename(dir), /^long-resume-\w{6}$/)
  const s = (await page.evaluate(() => window.companion.run({ op: 'read' }))).state
  assert.equal(s.lines.length, 0)
  const db = new DatabaseSync(join(dir, 'companion.sqlite'))
  try {
    db.exec('BEGIN')
    const put = db.prepare("INSERT INTO lines VALUES(?,?,?,?,'本地模拟','done','',?)")
    const mark = db.prepare('INSERT INTO resume_marks(line,note,revision) VALUES(?,?,?)')
    for (let i = 1; i <= 96; i++) {
      put.run('q' + i, s.room, 'user', '合成问题第' + i + '轮', Date.now() + i)
      put.run('a' + i, s.room, 'assistant', '合成回答第' + i + '轮', Date.now() + i)
      if (i <= 80) mark.run('q' + i, '下次接着看：' + i, 'proof' + i)
    }
    db.exec('COMMIT')
  } finally {
    db.close()
  }
  await page.reload()
  await visible(q('#line-q96'))
  await size(720, 550)
  const input = q('.composer textarea')
  const open = async () => {
    await click('续聊')
    await q('dialog .resume-tabs').getByRole('button', { name: '留到下次' }).click()
    await visible(q('.resume-row').nth(79))
  }
  const text = '鱼'.repeat(100000)
  await input.fill(text)
  await open()
  assert.equal(await q('.resume-row').count(), 80)
  const last = q('.resume-row').last()
  await last.getByText('带上便签').click()
  await visible(q('.resume-list').locator('..').getByText('原会话草稿过长，请先回到原文整理草稿。'))
  await last.getByText('回到原文').click()
  await visible(q('#line-q1.found'))
  assert.equal(await input.inputValue(), text)
  await input.fill('新的草稿')
  await click('回到最新')
  await visible(q('#line-q96'))
  await open()
  await last.getByText('带上便签').click()
  await visible(q('#line-q1.found'))
  assert.equal(await input.inputValue(), '新的草稿\n\n下次接着看：1')
  await q('#line-q1').getByText('已留存').click()
  await page.getByLabel('续聊便签', { exact: true }).fill('改过的第一条')
  await click('保存修改')
  await q('dialog').waitFor({ state: 'hidden' })
  await open()
  await visible(q('.resume-row').first().getByText('改过的第一条'))
  console.log('通过 · 720 × 550 窗口、80 项满容量滚动、10 万字草稿不丢失、96 轮定位第 1 轮、跨页编辑并重排')
})
