import assert from 'node:assert/strict'
import { join } from 'node:path'

/** 通过原生空白区菜单改变独立目录的展示，确认排序发生在真实 DOM，且不影响原项目。 */
export async function checkView(page, workspace) {
  const files = page.locator('[data-files-page]:visible')
  const body = files.locator('[data-files-body]')
  const tabs = page.locator('[data-dockkit-tab]:visible')
  const selected = page.locator('[data-dockkit-tab][aria-selected="true"]:visible')
  const source = await selected.getAttribute('data-dockkit-tab')
  const added = tabs.nth(await tabs.count())
  const nested = join(workspace, 'nested')
  const row = path => body.locator('[data-files-entry][data-files-path="' + path + '"]')
  await row(nested).locator(':scope > div > button[aria-expanded]').click({ button: 'middle' })
  await added.click()
  const linked = row(join(nested, 'linked.txt'))
  await linked.waitFor()
  const menu = page.getByRole('menu')
  async function choose(...labels) {
    await body.press('Shift+F10')
    for (const label of labels) await menu.getByText(label, { exact: true }).click()
    await menu.first().waitFor({ state: 'hidden' })
  }
  await choose('Filter this folder')
  const input = body.locator('[data-directory-filter] input')
  await input.fill('LINKED')
  assert.equal(await body.locator('[data-files-entry]').count(), 1)
  assert.ok(await linked.isVisible())
  assert.match(await body.locator('[data-directory-count]').textContent(), /Files 1\b/)
  await input.fill('no-such-item')
  await body.locator('[data-folder-filter-empty]').waitFor()
  await input.press('Escape')
  await linked.waitFor()
  await choose('Sort by', 'Size')
  const before = async () => {
    const order = await body.locator('[data-files-entry="file"]').evaluateAll(rows => rows.map(row => row.dataset.filesPath))
    const large = order.indexOf(join(nested, 'preview.html'))
    const small = order.indexOf(join(nested, 'linked.txt'))
    assert.ok(large >= 0 && small >= 0)
    return small < large
  }
  assert.ok(await before())
  await choose('Sort by', 'Descending')
  assert.equal(await before(), false)
  await choose('Details')
  await linked.locator('[data-file-details] > span:last-child').filter({ hasText: /\d/ }).waitFor()
  const title = await linked.locator(':scope > div > button').first().getAttribute('title')
  assert.equal(title.split('\n')[0], './nested/linked.txt')
  assert.ok((await linked.locator('[data-file-details]').getAttribute('title')).includes(join(nested, 'linked.txt')))
  assert.match(title, /\d+B/)
  await choose('Sort by', 'Date modified')
  await body.locator('[data-directory-count]').getByText('Date modified ↓').waitFor()
  await page.locator('[data-dockkit-tab="' + source + '"]:visible').click()
  await added.click({ button: 'middle' })
  await files.locator('[data-files-root="' + workspace + '"]').waitFor()
  assert.equal(await files.locator('[data-file-details]').count(), 0)
  console.log('通过当前层过滤、目录排序、详情和视图隔离检查。')
}
