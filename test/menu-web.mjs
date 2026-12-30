import assert from 'node:assert/strict'
import { join } from 'node:path'

/** 同一名称始终指向同一项，勾选状态由可见的菜单图标表示。 */
export async function checkMenuMark(menu, label, checked) {
  const item = menu.getByRole('menuitem', { name: label, exact: true })
  await item.waitFor()
  assert.equal(await item.locator('[data-icon="dsw-icon-check-outline-regular"]').isVisible(), checked, label)
}

/** 等视图操作加载后，检查空白区和「更多操作」都不重复工具栏按钮。 */
export async function checkBlankMenu(menu) {
  await menu.getByText('Sort by', { exact: true }).waitFor()
  for (const label of ['Reload', 'Show hidden entries', 'Search in this folder', 'Filter this folder', 'Add to favorites', 'Open in new tab']) {
    assert.equal(await menu.getByText(label, { exact: true }).count(), 0, label)
  }
}

/** 在文件页测试原生菜单的扩展项。每次都从用户操作出发，检查目标实际落在对应目录或草稿。 */
export async function checkMenus(page, workspace) {
  const files = page.locator('[data-files-page]:visible')
  const row = path => files.locator('[data-files-entry][data-files-path="' + path + '"] > div > button').first()
  const menu = page.getByRole('menu')
  const command = label => menu.getByText(label, { exact: true })
  const choose = async label => {
    await command(label).click()
    await menu.first().waitFor({ state: 'hidden' })
  }
  const tabs = page.locator('[data-dockkit-tab]:visible')
  const selected = page.locator('[data-dockkit-tab][aria-selected="true"]:visible')
  const source = await selected.getAttribute('data-dockkit-tab')
  const original = page.locator('[data-dockkit-tab="' + source + '"]:visible')
  const count = await tabs.count()
  const extra = tabs.nth(count)
  const right = { button: 'right' }
  const blank = async () => {
    const body = files.locator('[data-files-body]')
    const bounds = await body.boundingBox()
    await body.click({ ...right, position: { x: 12, y: bounds.height - 12 } })
  }

  // 鼠标与键盘都必须能从展开的路径浮层切换至当前目录菜单。
  const title = files.locator('[data-path-label][data-files-path]')
  const popup = page.locator('[data-folder-popup]:visible')
  for (const open of [() => title.click(right), () => title.press('Shift+F10')]) {
    await title.hover()
    await popup.waitFor()
    await open()
    await command('Copy full path').waitFor()
    assert.equal(await popup.count(), 0)
    assert.equal(await command('Open in sidebar').count(), 0)
    await choose('Copy full path')
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), workspace)
  }

  // 菜单归还焦点给标题时不应重新弹出面包屑，只有再次悬停或主动操作才打开。
  for (const saved of [false, true]) {
    await title.hover()
    await popup.waitFor()
    await title.click(right)
    await checkMenuMark(menu, 'Add to favorites', saved)
    await choose('Add to favorites')
    await page.mouse.move(80, 400)
    await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))))
    assert.equal(await popup.count(), 0, '收藏菜单关闭后不应重新遮挡文件列表')
  }

  const body = files.locator('[data-files-body]')
  const linked = join(workspace, 'nested', 'linked.txt')
  const search = files.locator('[data-files-search]')
  const toggle = files.locator('[data-files-search-toggle]')
  const level = files.getByRole('button', { name: 'This level only' })
  await body.press('Shift+F10')
  await checkBlankMenu(menu)
  await page.keyboard.press('Escape')
  if (!await search.isVisible()) await toggle.click()
  await search.fill('./linked.txt')
  await body.locator('[data-folder-filter-empty]').waitFor()
  assert.equal(await level.getAttribute('aria-pressed'), 'true')
  await level.click()
  assert.equal(await search.inputValue(), 'linked.txt')
  assert.ok(await search.evaluate(node => node.matches(':focus')))
  await row(linked).waitFor()
  await level.click()
  await body.locator('[data-folder-filter-empty]').waitFor()
  await toggle.click()
  assert.equal(await level.count(), 0)
  await toggle.click()
  assert.equal(await search.inputValue(), './linked.txt')
  await files.locator('[data-files-search-clear]').click()
  assert.equal(await level.getAttribute('aria-pressed'), 'false')
  await search.fill('./dsh-folder')
  await row(join(workspace, 'dsh-folder.tgz')).waitFor()
  await search.press('Escape')
  assert.equal(await search.inputValue(), '')
  await toggle.click()

  const hidden = row(join(workspace, '.private.txt'))
  const eye = files.locator('[data-files-show-hidden]:visible')
  assert.equal(await eye.getAttribute('aria-pressed'), 'false')
  for (const shown of [false, true]) {
    await eye.click()
    await hidden.waitFor({ state: shown ? 'hidden' : 'visible' })
    assert.equal(await eye.getAttribute('aria-pressed'), String(!shown))
  }

  const nested = row(join(workspace, 'nested'))
  for (const saved of [false, true]) {
    await nested.click(right)
    await checkMenuMark(menu, 'Add to favorites', saved)
    assert.equal(await command('Search in this folder').count(), 1)
    assert.equal(await command('Open in sidebar').count(), 0)
    await choose('Add to favorites')
  }
  if (await nested.getAttribute('aria-expanded') === 'false') await nested.click()
  await row(linked).click(right)
  await command('Copy as').waitFor()
  assert.equal(await command('Open in sidebar').count(), 0)
  assert.equal(await command('Copy full path').count(), 1)
  assert.equal(await command('Copy simplified path').count(), 0)
  assert.equal(await command('Copy file path').count(), 0)
  await command('Copy as').click()
  await command('Name').waitFor()
  await choose('Project-relative path')
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), 'nested/linked.txt')
  await row(linked).click(right)
  await choose('Reveal in file tree')
  await files.locator('[data-files-path="' + linked + '"] button[aria-current="true"]').waitFor()
  await original.click()
  await extra.click({ button: 'middle' })

  const empty = join(workspace, 'dsh-folder.tgz')
  await row(empty).click(right)
  await choose('Open in new background tab')
  assert.equal(await selected.getAttribute('data-dockkit-tab'), source)
  await extra.click()
  await files.locator('[data-files-root="' + empty + '"] [data-files-row="empty"]').waitFor()
  await blank()
  await checkBlankMenu(menu)
  // 独立目录的标题栏选过 VS Code，空目录也共用这个选择。
  await command('Open in VS Code').waitFor()
  assert.equal(await command('Open in').count(), 0, '除文件管理器和默认应用外没有候选时省去子菜单')
  const [launch] = await Promise.all([page.waitForResponse('**/open-in-app/open'), choose('Open in VS Code')])
  assert.deepEqual(launch.request().postDataJSON(), { app: 'vscode', path: empty })
  await blank()
  assert.equal(await menu.getByRole('menuitem', { name: 'Collapse all' }).isDisabled(), true)
  assert.equal(await command('Open in sidebar').count(), 0)
  await choose('Copy full path')
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), empty)
  await toggle.click()
  await search.waitFor()

  // 改变独立标签的浏览根，再从其他标签右击它。必须取它的当前位置。
  await files.locator('[data-folder-action="up"]').click()
  await files.locator('[data-files-root="' + workspace + '"]').waitFor()
  await nested.click(right)
  await choose('Drill down')
  await files.locator('[data-files-root="' + join(workspace, 'nested') + '"]').waitFor()
  await original.click()
  await extra.click(right)
  await command('Copy as').click()
  await choose('Home-relative path (~)')
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), '~/alpha/nested')
  await extra.click(right)
  await choose('Copy full path')
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), join(workspace, 'nested'))
  await extra.click({ button: 'middle' })
  assert.equal(await tabs.count(), count)
  await body.press('Shift+F10')
  await choose('Collapse all')
  assert.equal(await nested.getAttribute('aria-expanded'), 'false')

  const draft = page.locator('[data-slot="main"] [contenteditable="true"]:visible')
  await draft.click()
  await draft.pressSequentially('Draft before folder')
  await nested.click(right)
  await checkMenuMark(menu, 'Add to favorites', false)
  await choose('Add to chat')
  await draft.locator('[data-composer-chip="reference"]').getByText('nested/', { exact: true }).waitFor()
  assert.match(await draft.textContent(), /Draft before folder/)
  await draft.press('Control+a')
  await draft.press('Backspace')
  console.log('通过空白区菜单、当前层过滤与递归搜索、隐藏项、收藏、文件树定位、空目录、折叠、后台标签菜单和目录引用检查。')
}
