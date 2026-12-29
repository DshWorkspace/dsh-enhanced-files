import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

/** 在真实文件树、搜索结果和聊天输入框之间验证同一批选择；下载核对原始字节。 */
export async function checkMultiselect(page, workspace) {
  const files = page.locator('[data-files-page]:visible')
  const body = files.locator('[data-files-body]')
  const buttons = body.locator('[data-file-selectable]')
  const selected = body.locator('[data-file-selectable][aria-pressed="true"]')
  const row = name => body.locator('[data-files-path="' + join(workspace, name) + '"] > div > [data-file-selectable]')
  const tabs = page.locator('[data-dockkit-tab]:visible')
  const original = await tabs.count()
  const source = () => page.locator('[data-dockkit-tab][aria-selected="true"]:visible').getAttribute('data-dockkit-tab')
  const before = await source()
  const draft = page.locator('[data-slot="main"] [data-composer-input]:visible')
  const references = draft.locator('[data-composer-chip="reference"]')
  const ctrl = { modifiers: ['Control'] }
  async function choose(button, label) {
    await button.click({ button: 'right' })
    const menu = page.getByRole('menu')
    await menu.getByText(label, { exact: true }).click()
    await menu.first().waitFor({ state: 'hidden' })
  }

  await buttons.nth(0).click(ctrl)
  await buttons.nth(2).click({ modifiers: ['Shift'] })
  assert.equal(await selected.count(), 3)
  await buttons.nth(1).click(ctrl)
  assert.equal(await selected.count(), 2)
  await buttons.nth(2).press('Escape')
  assert.equal(await selected.count(), 0)

  const nested = row('nested')
  const file = row('lines.txt')
  const expanded = await nested.getAttribute('aria-expanded')
  await draft.fill('Keep my draft')
  await file.click(ctrl)
  await nested.click(ctrl)
  assert.equal(await nested.getAttribute('aria-expanded'), expanded)
  assert.equal(await tabs.count(), original)
  await choose(file, 'Copy selected paths (2)')
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()),
    [join(workspace, 'nested'), join(workspace, 'lines.txt')].join('\n'))
  await choose(nested, 'Open selection in background (2)')
  await tabs.nth(original + 1).waitFor()
  assert.equal(await source(), before)
  for (const index of [original + 1, original]) await tabs.nth(index).click({ button: 'middle' })
  await choose(file, 'Add to chat')
  await references.nth(1).waitFor()
  assert.match(await draft.textContent(), /Keep my draft/)
  await references.getByText('nested/', { exact: true }).waitFor()
  await references.getByText('lines.txt', { exact: true }).waitFor()
  await draft.press('Control+a')
  await draft.press('Backspace')

  // 原生 DropZone 会盖在输入框上，拖动后使用拖动前的输入框位置释放。
  await draft.fill('Drag here')
  const to = await draft.boundingBox()
  await file.hover()
  const from = await file.boundingBox()
  await page.mouse.down()
  await page.mouse.move(from.x + 4, from.y + 4, { steps: 4 })
  await page.locator('[data-drop-zone][data-raised]').waitFor()
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 8 })
  await page.mouse.up()
  await references.nth(1).waitFor()
  assert.equal(await references.count(), 2)
  assert.match(await draft.textContent(), /Drag here/)
  await draft.press('Control+a')
  await draft.press('Backspace')
  await file.press('Escape')

  const toggle = files.locator('[data-files-search-toggle]')
  if (!await files.locator('[data-files-search]').isVisible()) await toggle.click()
  await files.locator('[data-files-search]').fill('.txt')
  await files.locator('[data-files-view="search"]').waitFor()
  assert.equal(await selected.count(), 0)
  await file.click(ctrl)
  await row('changes.txt').click(ctrl)
  const names = ['lines.txt', 'changes.txt']
  const downloads = names.map(name => page.waitForEvent('download', download => download.suggestedFilename() === name))
  const [, ...received] = await Promise.all([choose(file, 'Download selected files (2)'), ...downloads])
  for (const download of received) {
    const expected = await readFile(join(workspace, download.suggestedFilename()))
    assert.deepEqual(await readFile(await download.path()), expected)
    await download.delete()
  }
  await file.press('Escape')
  assert.equal(await files.locator('[data-files-search]').inputValue(), '.txt')
  await files.locator('[data-files-search]').fill('')
  await toggle.click()
  await files.locator('[data-files-view="tree"]').waitFor()
  assert.equal(await tabs.count(), original)
  console.log('通过文件多选、范围选择、复制、后台打开、草稿引用、拖放和批量下载检查。')
}
