import assert from 'node:assert/strict'

export function practiceControls(ctx) {
  const { q, visible } = ctx
  const root = q('dialog.layout-practice[open]')
  const target = () => q('dialog[open]:not(.layout-practice) .practice-open')
  const button = (name) => root.getByRole('button', { name, exact: true })
  const press = (name) => button(name).click()
  const pad = (n) => root.locator('[data-key="' + n + '"]')
  const key = (k) => ctx.page.keyboard.press(k)
  const knob = () => root.locator('.practice-knob')
  const body = () => root.locator('.practice-screen')
  const person = () => body().locator('.practice-context strong').textContent()
  const room = () => body().locator('.practice-context span').textContent()
  const busy = () => body().locator('.practice-busy').textContent()
  const selected = () => body().locator('.practice-menu [data-choice=true]').textContent()
  const candidate = () => body().locator('.practice-candidate strong').textContent()
  const card = () => body().locator('.practice-card strong').textContent()
  const msg = () => root.locator('.practice-feedback p').textContent()
  const badge = () => root.locator('.practice-feedback [role=status]').textContent()
  const map = () => root.locator('.practice-pad button strong, .practice-dial strong').allTextContents()
  const inside = async () => {
    await visible(root)
    assert.equal(await q('dialog[open]').count(), 2)
    assert.ok(await root.evaluate((el) => el.matches(':modal') && el.contains(document.activeElement)))
    assert.equal(await target().getAttribute('aria-expanded'), 'true')
    assert.equal(await target().evaluate((el) => getComputedStyle(el.closest('dialog')).opacity), '0')
  }
  const enter = async (keyboard = false) => {
    if (keyboard) await target().press('Enter')
    else await target().click()
    await inside()
    assert.ok(await knob().evaluate((n) => n === document.activeElement))
  }
  const returned = async () => {
    await root.waitFor({ state: 'hidden' })
    await ctx.page.waitForFunction(() => document.activeElement?.matches('.practice-open'))
    assert.equal(await q('dialog[open]').count(), 1)
    assert.equal(await target().getAttribute('aria-expanded'), 'false')
    assert.equal(await target().evaluate((el) => getComputedStyle(el.closest('dialog')).opacity), '1')
  }
  const leave = async (method = '退出试按') => {
    if (method === 'Escape') await key('Escape')
    else await press(method)
    await returned()
  }
  const fit = async (name) => {
    const result = await root.evaluate(async (dialog) => {
      await Promise.allSettled(dialog.getAnimations({ subtree: true }).map((a) => a.finished))
      await new Promise((resolve) => requestAnimationFrame(resolve))
      const bad = []
      const b = dialog.getBoundingClientRect()
      if (b.top < 0 || b.left < 0 || b.right > innerWidth + 1 || b.bottom > innerHeight + 1)
        bad.push(['outside', b.width, b.height, innerWidth, innerHeight])
      let targets = 0
      for (const element of [dialog, ...dialog.querySelectorAll('*')]) {
        if (!element.clientWidth || !element.clientHeight) continue
        if (
          element.scrollWidth > element.clientWidth + 1 ||
          element.scrollHeight > element.clientHeight + 1
        )
          bad.push([
            element.className,
            element.clientWidth,
            element.scrollWidth,
            element.clientHeight,
            element.scrollHeight,
          ])
        if (!element.matches('button:enabled')) continue
        const r = element.getBoundingClientRect()
        const at = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)
        if (!element.contains(at)) bad.push(['blocked', element.ariaLabel || element.innerText])
        targets++
      }
      return { bad, targets }
    })
    assert.deepEqual(result.bad, [], name + ' ' + JSON.stringify(result.bad))
    assert.ok(result.targets >= 15)
    if (name && process.env.SU7_SHOTS) await ctx.shot('practice-' + name)
    return result.targets
  }
  return {
    root,
    button,
    target,
    press,
    pad,
    knob,
    key,
    body,
    person,
    room,
    busy,
    selected,
    candidate,
    card,
    msg,
    badge,
    map,
    enter,
    inside,
    returned,
    leave,
    fit,
  }
}
