import assert from 'node:assert/strict'
import { dirname, join } from 'node:path'

/** 新标签单独维护历史。跨多层选择后，鼠标侧键仍应沿同一条历史前进、后退。 */
export async function checkHistory(page, workspace) {
  const files = page.locator('[data-files-page]:visible')
  const body = files.locator('[data-files-body]')
  const root = path => files.locator('[data-files-root="' + path + '"]').waitFor()
  const action = key => files.locator('[data-folder-action="' + key + '"]')
  const current = page.locator('[data-dockkit-tab][aria-selected="true"]:visible')
  const source = await current.getAttribute('data-dockkit-tab')
  const tabs = page.locator('[data-dockkit-tab]:visible')
  const added = tabs.nth(await tabs.count())
  const nested = join(workspace, 'nested')
  await files.locator('[data-files-entry][data-files-path="' + nested + '"] > div > button[aria-expanded]').click({ button: 'middle' })
  await added.click()
  await root(nested)
  // 不依赖上一级的自动定位，验证返回时还原独立目录的搜索词与结果。
  await files.locator('[data-files-search-toggle]').click()
  const search = files.locator('[data-files-search]')
  await search.fill('linked.txt')
  await files.locator('[data-files-view="search"]').getByText('linked.txt', { exact: true }).waitFor()
  await action('up').click()
  await root(workspace)
  assert.equal(await search.count(), 0)
  await action('back').click()
  await root(nested)
  await files.locator('[data-files-view="search"]').getByText('linked.txt', { exact: true }).waitFor()
  assert.equal(await search.inputValue(), 'linked.txt')
  await action('forward').click()
  await root(workspace)
  await action('up').click()
  await root(dirname(workspace))
  const menu = page.getByRole('menu')
  await action('back').click({ button: 'right' })
  await menu.getByText(nested, { exact: true }).click()
  await root(nested)
  assert.equal(await action('back').isDisabled(), true)
  await action('forward').press('Shift+F10')
  await menu.getByText(dirname(workspace), { exact: true }).click()
  await root(dirname(workspace))
  assert.equal(await action('forward').isDisabled(), true)

  // Playwright Mouse 仅封装三个主按键，用 Chromium 原生输入接口实际按下、释放侧键。
  const cdp = await page.context().newCDPSession(page)
  async function side(button) {
    const rect = await body.boundingBox()
    const point = { x: rect.x + 10, y: rect.y + 10, button, clickCount: 1 }
    await cdp.send('Input.dispatchMouseEvent', { ...point, type: 'mousePressed', buttons: button === 'back' ? 8 : 16 })
    await cdp.send('Input.dispatchMouseEvent', { ...point, type: 'mouseReleased', buttons: 0 })
  }
  try {
    await side('back')
    await root(workspace)
    await side('forward')
    await root(dirname(workspace))
  } finally { await cdp.detach() }

  // DSH Linux Web 允许用户绑定 Ctrl+Shift+Period，在隔离 Profile 从设置界面完成绑定。
  await body.press('Control+/')
  const dialog = page.getByRole('dialog', { name: 'Keyboard shortcuts' })
  const edit = name => dialog.getByRole('button', { name: 'Edit shortcut for ' + name, exact: true })
  for (const label of ['Go to parent folder', 'Collapse all folders', 'Previous right sidebar tab', 'Next right sidebar tab']) {
    await edit(label).waitFor()
  }
  const address = edit('Focus file address bar')
  await address.click()
  await page.keyboard.press('Control+Shift+Period')
  await address.waitFor()
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'hidden' })
  await body.press('Control+Shift+Period')
  const input = page.locator('[data-folder-popup] input:visible')
  assert.equal(await input.inputValue(), dirname(workspace))
  assert.ok(await input.evaluate(el => el.matches(':focus')))
  await input.press('Escape')
  await page.locator('[data-dockkit-tab="' + source + '"]:visible').click()
  await added.click({ button: 'middle' })
  await root(workspace)
  console.log('通过独立标签历史、右键跳转、鼠标侧键和快捷键绑定检查。')
}
