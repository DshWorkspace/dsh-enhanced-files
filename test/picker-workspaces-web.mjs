import assert from 'node:assert/strict'
import { dirname, join } from 'node:path'

const row = (picker, path) => picker.locator(`[data-picker-row="${path}"]`)
const icon = (picker, path) => row(picker, path).locator('[data-folder-workspace]')
const badge = (picker, path, count) => row(picker, path).locator('[data-folder-workspace-count]').filter({ hasText: new RegExp('^' + count + '$') })
const at = (picker, path) => picker.locator(`[data-picker-target="${path}"]`).waitFor()

/** 单独 Codex 页只知道 Alpha 的线程。聚合页还应看到 DSH 的 Beta/nested，两个同路径 Alpha 合并。 */
export async function checkSourceMarks(page, picker, home, source, multiRoot) {
  const alpha = join(home, 'alpha')
  const beta = join(home, 'beta')
  await icon(picker, alpha).waitFor()
  await row(picker, beta).waitFor()
  if (source === 'codex') assert.equal(await row(picker, beta).locator('[data-folder-workspace-count]').count(), 0)
  else await badge(picker, beta, 1).waitFor()
  if (!multiRoot) return

  await badge(picker, alpha, 1).click()
  await at(picker, alpha)
  for (const child of ['manual', 'nested']) await icon(picker, join(alpha, child)).waitFor()
  const up = picker.locator('[data-picker-action="up"]')
  await up.click()
  await at(picker, home)
  await up.click()
  await at(picker, dirname(home))
  await badge(picker, home, source === 'codex' ? 2 : 3).waitFor()
  await picker.locator('[data-picker-action="home"]').click()
  await at(picker, home)
}

/** 在另一个窗口添加真实工作区，观察已经打开的选择器更新两栏且不重新列目录。 */
export async function checkAddedMarks(page, home, base, submit) {
  const observer = await page.context().newPage()
  const errors = []
  observer.on('pageerror', error => errors.push(error.message))
  observer.setDefaultTimeout(14000)
  const origin = new URL(page.url()).origin
  await observer.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort())
  try {
    await observer.goto(page.url())
    const picker = observer.locator('[data-directory-picker]')
    const arena = join(base, 'Arena')
    await observer.getByRole('button', { name: 'Add workspace', exact: true }).click()
    await at(picker, home)
    await badge(picker, base, 1).click()
    await at(picker, base)
    assert.equal(await icon(picker, base).count(), 0)
    assert.equal(await icon(picker, arena).count(), 0)
    const filter = picker.locator('[data-picker-filter]')
    await filter.pressSequentially('Are')
    const requests = []
    observer.on('request', request => {
      if (/\/api\/(directoryPicker\/list|dsh-enhanced-files|workspaceFiles\/list)$/.test(request.url())) requests.push(request.url())
    })
    await submit()
    // base 下有新增目录、Arena、其下的 replays 和 dsh-workspace，base 自身不再计入。
    const count = badge(picker, base, 4)
    await count.waitFor()
    await icon(picker, base).waitFor()
    await badge(picker, arena, 1).waitFor()
    const mark = icon(picker, arena)
    await mark.waitFor()
    assert.ok(await filter.evaluate(el => el.value === 'Are' && document.activeElement === el))
    assert.deepEqual(requests, [])
    await filter.press('Escape')
    for (const item of [mark, count]) {
      await item.hover()
      for (const key of ['title', 'aria-label']) assert.match(await item.getAttribute(key), /workspace/i)
    }
    const box = await count.boundingBox()
    assert.ok(Math.abs(box.width - box.height) <= 1, '个位数徽标应当为圆形')
    const color = () => count.evaluate(el => getComputedStyle(el).color)
    const light = await color()
    async function capture(mode) {
      if (process.env.PICKER_CAPTURE) await picker.screenshot({
        path: join(dirname(home), 'picker-marks-' + mode + '.png'), animations: 'disabled',
      })
    }
    await capture('light')
    await observer.emulateMedia({ colorScheme: 'dark' })
    await observer.locator('body[data-ds-dark-theme]').waitFor()
    assert.notEqual(await color(), light)
    await observer.setViewportSize({ width: 390, height: 760 })
    await capture('dark')
    assert.ok(await picker.locator('[data-picker-list]').evaluateAll(lists =>
      lists.length === 2 && lists.every(el => el.scrollWidth <= el.clientWidth)))
    await mark.click()
    await at(picker, arena)
    await badge(picker, arena, 1).waitFor()
    assert.deepEqual(errors, [])
  } finally {
    await observer.close()
  }
}
