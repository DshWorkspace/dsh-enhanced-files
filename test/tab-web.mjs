import assert from 'node:assert/strict'
import { join } from 'node:path'
import { checkMenuMark } from './menu-web.mjs'

/** 在新分栏内批量关闭文件，避免干扰其余场景留在原分栏的跨会话标签。 */
export async function checkTabManagement(page, workspace) {
  const selected = page.locator('[data-dockkit-tab][aria-selected=true]:visible')
  const id = await selected.getAttribute('data-dockkit-tab')
  const original = page.locator('[data-dockkit-tab="' + id + '"]:visible')
  const existing = await page.locator('[data-dockkit-tab]:visible').count()
  const pane = page.locator('[data-dockkit-pane]:visible').filter({ hasNot: original })
  const tabs = pane.locator('[data-dockkit-tab]')
  const menu = page.getByRole('menu')
  async function choose(tab, label, checked) {
    await tab.click({ button: 'right' })
    if (checked !== undefined) await checkMenuMark(menu, label, checked)
    await menu.getByText(label, { exact: true }).click()
    await menu.first().waitFor({ state: 'hidden' })
  }

  await page.locator('[data-sidebar-right-mode="fullscreen"]:visible').click()
  await choose(original, 'Open in another pane')
  const row = name => pane.locator('[data-files-entry][data-files-path="' + join(workspace, name) + '"]')
  const middle = { button: 'middle' }
  for (const name of ['nested', 'changes.txt', 'lines.txt']) {
    await row(name).locator(':scope > div > button').first().click(middle)
  }
  const nested = tabs.nth(1)
  const pinned = tabs.filter({ hasText: 'changes.txt' })
  await choose(pinned, 'Pin Tab', false)
  await pinned.locator('[data-file-tab-pin]').waitFor()
  await choose(nested, 'Close Tabs to the Right')
  await tabs.filter({ hasText: 'lines.txt' }).waitFor({ state: 'detached' })
  assert.equal(await tabs.count(), 3)
  await choose(pinned, 'Reopen Closed File Tab')
  await pane.locator('[data-textpreview-path]').filter({ hasText: 'lines.txt' }).waitFor()

  // 再次打开目录应恢复关闭时的位置，而不是后台创建它时的路径。
  await nested.click()
  await pane.locator('[data-folder-action="up"]').click()
  await row('dsh-folder.tgz').locator('[data-folder-action="enter"]').click()
  await nested.filter({ hasText: 'dsh-folder.tgz' }).waitFor()
  await choose(tabs.filter({ hasText: 'lines.txt' }), 'Close File Tabs to the Left')
  assert.equal(await tabs.count(), 2)
  await choose(pinned, 'Reopen Closed File Tab')
  await pane.locator('[data-files-root="' + join(workspace, 'dsh-folder.tgz') + '"]').waitFor()

  // 保留开始页和固定的文件，显式关闭仍走原生流程。
  await pane.locator('[data-dockkit-add-tab]').click()
  const guide = tabs.filter({ hasText: 'Start' })
  await guide.waitFor()
  await choose(pinned, 'Close Unpinned File Tabs')
  assert.equal(await tabs.count(), 2)
  await guide.click(middle)
  await choose(pinned, 'Pin Tab', true)
  await pinned.locator('[data-file-tab-pin]').waitFor({ state: 'detached' })
  await pinned.click(middle)
  await pane.waitFor({ state: 'detached' })
  await page.locator('[data-sidebar-right-mode="push"]:visible').click()
  assert.equal(await selected.getAttribute('data-dockkit-tab'), id)
  assert.equal(await page.locator('[data-dockkit-tab]:visible').count(), existing)
  console.log('通过分栏固定标签、原生和扩展批量关闭、文件及当前目录恢复检查。')
}
