import assert from 'node:assert/strict'
import { dirname, join } from 'node:path'

function controls(page) {
  const panel = page.locator('[data-quick-panel]')
  const input = panel.locator('[data-quick-input]')
  const filter = category => panel.locator('[data-quick-filter="' + category + '"]').click()
  const item = path => panel.locator('[data-quick-path="' + path + '"]')
  async function show() {
    await page.locator('[data-quick-launch]:visible').click()
    await input.waitFor()
  }
  return { panel, input, show, filter, item }
}

export async function checkQuickSource(page, workspace) {
  const { show, filter, item, input } = controls(page)
  await show()
  await filter('tabs')
  await item(workspace).first().waitFor()
  await input.press('Escape')
}

export async function checkQuick(page, workspace, other) {
  const { panel, input, show, filter, item } = controls(page)
  const selected = page.locator('[data-dockkit-tab][aria-selected=true]:visible')
  const before = await selected.getAttribute('data-dockkit-tab')
  const queries = []
  const track = request => {
    if (/workspaceFiles|dsh-enhanced-files/.test(request.url())) queries.push(request.url())
  }
  page.on('request', track)
  await show()
  if (process.env.QUICK_CAPTURE) await panel.screenshot({ animations: 'disabled', path: process.env.QUICK_CAPTURE })
  await filter('tabs')
  await item(workspace).first().waitFor()
  await filter('recent')
  await item(workspace).waitFor()
  await filter('workspaces')
  await input.fill('Beta')
  await item(other).locator('[data-quick-star]').click()
  await filter('favorites')
  assert.equal(await input.inputValue(), 'Beta')
  await item(other).waitFor()
  page.off('request', track)
  assert.deepEqual(queries, [])
  await input.press('Enter')
  await panel.waitFor({ state: 'hidden' })
  const files = page.locator('[data-files-page]:visible')
  await files.locator('[data-files-root="' + other + '"]').waitFor()
  await files.getByText('linked.txt', { exact: true }).waitFor()
  await files.locator('[data-folder-action="up"]').click()
  await files.locator('[data-files-root="' + dirname(other) + '"]').waitFor()
  await selected.filter({ hasText: 'beta' }).waitFor()
  await show()
  await filter('tabs')
  await item(dirname(other)).waitFor()
  await filter('favorites')
  await item(other).waitFor()
  await input.press('Escape')
  await panel.waitFor({ state: 'hidden' })
  const viewport = page.viewportSize()
  await page.setViewportSize({ width: 390, height: 760 })
  await page.locator('[data-dockkit-tab][aria-selected=true]:visible').click({ button: 'right' })
  await page.getByRole('menu').getByText('Quick access', { exact: true }).click()
  await input.waitFor()
  await filter('recent')
  await item(dirname(other)).waitFor()
  assert.ok(await panel.evaluate(element => element.scrollWidth <= element.clientWidth))
  if (process.env.QUICK_CAPTURE) await panel.screenshot({ animations: 'disabled', path: process.env.QUICK_CAPTURE + '-mobile.png' })
  await input.press('Escape')
  await page.setViewportSize(viewport)
  await page.locator('[data-dockkit-tab="' + before + '"]').click()
  await files.locator('[data-files-root="' + workspace + '"]').waitFor()
  console.log('通过快速访问四类来源、工作区直达、目录标签标题与收藏位置检查。')
}

/** Beta 仍在编写草稿。先在本地查看 Alpha 的目录，再明确选择返回来源文档。 */
export async function checkCrossSession(page, workspace, other) {
  const { panel, input, show, filter, item } = controls(page)
  const draft = page.locator('[data-slot="main"] [contenteditable="true"]:visible')
  await draft.fill('Keep this draft')
  await show()
  await filter('favorites')
  await item(other).waitFor()
  await filter('tabs')
  await item(dirname(other)).first().locator('[data-quick-open]').click()
  await panel.waitFor({ state: 'hidden' })
  await page.locator('[data-files-root="' + dirname(other) + '"]:visible').waitFor()
  assert.equal(await draft.textContent(), 'Keep this draft')
  await show()
  await filter('tabs')
  const file = join(workspace, 'lines.txt')
  await input.fill('lines.txt')
  await item(file).first().locator('[data-quick-open]').click()
  await page.locator('[data-textpreview-path]:visible').filter({ hasText: 'lines.txt' }).waitFor()
  assert.equal(await draft.textContent(), 'Keep this draft')
  await show()
  await filter('tabs')
  await input.fill('lines.txt')
  assert.ok(await item(file).count() >= 2)
  await item(file).last().locator('[data-quick-more]').click()
  await page.locator('[data-quick-action="original"]').click()
  await panel.waitFor({ state: 'hidden' })
  await page.locator('[data-chat-flow]:visible').getByText('Write a fixture change', { exact: true }).waitFor()
  await page.locator('[data-textpreview-path]:visible').filter({ hasText: 'lines.txt' }).waitFor()
  assert.doesNotMatch(await draft.textContent(), /Keep this draft/)
  console.log('通过刷新后的工作区收藏、跨会话独立浏览与原会话定位。')
}
