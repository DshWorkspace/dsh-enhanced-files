import assert from 'node:assert/strict'
import { mkdir, stat, symlink, writeFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { pressSideButton } from './history-web.mjs'

const add = page => page.getByRole('button', { name: 'Add workspace', exact: true })
const at = (page, path) => page.locator(`[data-directory-picker][data-picker-path="${path}"]`).waitFor()

// Firefox 的 fill 会发送没有按键释放的 compositionend。用实际键序列验证紧随输入的导航键。
async function typeText(field, text) {
  await field.selectText()
  await field.pressSequentially(text)
}

/** 原生选择器也能编辑路径。用原生打开按钮和增强面板同时检查插槽已恢复。 */
export async function checkNativePicker(page) {
  await add(page).click()
  const native = page.getByRole('dialog', { name: /^Select (?:Workspace Directory|folder)$/ })
  await native.getByRole('button', { name: 'Open', exact: true }).waitFor()
  assert.equal(await page.locator('[data-directory-picker]').count(), 0)
  await native.getByRole('button', { name: 'Cancel', exact: true }).click()
  await native.waitFor({ state: 'hidden' })
}

/** Codex 与聚合页面从各自的工作区列表打开，按两次 Esc 回到原页面。 */
export async function checkPickerSource(page, home) {
  await add(page).click()
  await at(page, home)
  const picker = page.locator('[data-directory-picker]')
  await page.keyboard.press('Slash')
  assert.equal(await picker.locator('input[name="path"]').inputValue(), home)
  await page.keyboard.press('Escape')
  await picker.locator('[data-picker-edit]').waitFor()
  await page.keyboard.press('Escape')
  await picker.waitFor({ state: 'hidden' })
}

async function setEnabled(page, enabled) {
  await page.getByRole('button', { name: 'Plugins', exact: true }).click()
  await page.locator('[data-plugin-package="dsh-enhanced-files"]').getByText('Enhanced Files', { exact: true }).click()
  const option = { name: 'Enhanced directory picker', exact: true }
  await page.getByRole('switch', { ...option, checked: !enabled }).click()
  await page.getByRole('switch', { ...option, checked: enabled }).waitFor()
  await page.getByRole('tree').locator('[data-row-key^="session:"]').first().click()
}

/** 导入面板是通用工作区选择器的调用方。仅检查弹窗嵌套和取消，不执行导入。 */
async function checkImportPicker(page, home) {
  await page.getByRole('button', { name: 'Account menu', exact: true }).click()
  await page.getByRole('menu').getByText('Settings', { exact: true }).click()
  await page.getByRole('button', { name: 'General', exact: true }).click()
  await page.getByRole('button', { name: 'Import', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Import DeepSeek chats', exact: true })
  await dialog.getByRole('button', { name: /^Import into/ }).click()
  await page.getByRole('menu').getByText('Add workspace…', { exact: true }).click()
  await at(page, home)
  await page.locator('[data-picker-cancel]').click()
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click()
}

/** 仅在独立验收中实际增加工作区，以免改变文件、标签和会话测试的工作区排序。 */
async function checkSubmit(page, home, created, other) {
  const picker = page.locator('[data-directory-picker]')
  const title = basename(created)
  await add(page).click()
  await at(page, home)
  await picker.locator(`[data-picker-row="${other}"]`).click()
  await page.keyboard.press('Slash')
  const input = picker.locator('input[name="path"]')
  await typeText(input, '~/picker/' + title)
  await input.press('Control+Enter')
  await picker.waitFor({ state: 'hidden' })
  const project = page.getByRole('tree').getByText(title, { exact: true })
  await project.click({ button: 'right' })
  const menu = page.getByRole('menu')
  await menu.waitFor()
  const edit = menu.getByText('Edit workspace…', { exact: true })
  // 0.3 只提供改名。0.4 可在编辑器内打开第二层弹窗，选完目录不应自动保存。
  if (!await edit.isVisible()) {
    await menu.getByText('Rename', { exact: true }).waitFor()
    await page.keyboard.press('Escape')
    return
  }
  const dialog = page.getByRole('dialog', { name: 'Edit workspace', exact: true })
  const cancel = dialog.getByRole('button', { name: 'Cancel', exact: true })
  await edit.click()
  await dialog.locator(`[title="${created}"]`).waitFor()
  await dialog.getByRole('button', { name: 'Add folder', exact: true }).click()
  await at(page, home)
  await picker.locator(`[data-picker-row="${other}"]`).click()
  await picker.locator('[data-picker-confirm]').click()
  const addition = dialog.locator(`[title="${other}"]`)
  await addition.waitFor()
  await cancel.click()
  await project.click({ button: 'right' })
  await edit.click()
  await dialog.getByRole('button', { name: 'Add folder', exact: true }).waitFor()
  assert.equal(await addition.count(), 0)
  await cancel.click()
}

export async function checkPicker(page, home, alpha, standalone) {
  const base = join(home, 'picker')
  const first = join(base, 'Arena')
  const hidden = join(base, '.hidden')
  const link = join(base, 'linked')
  const created = join(base, '新增目录 1')
  await mkdir(base)
  await Promise.all([mkdir(first), mkdir(hidden), writeFile(join(base, 'Arena.txt'), 'text'), symlink(first, link)])
  const picker = page.locator('[data-directory-picker]')
  const row = path => picker.locator(`[data-picker-row="${path}"]`)
  const selected = path => row(path).and(page.locator('[aria-selected=true]')).waitFor()
  const action = name => picker.locator(`[data-picker-action="${name}"]`)
  const input = picker.locator('input[name="path"]')
  const filter = picker.locator('[data-picker-filter]')
  // 进入编辑后直接点目标，不能先点 × 或补一次点击。
  async function clickWhileEditing(target) {
    await picker.locator('[data-picker-edit]').click()
    await input.waitFor()
    await target.click()
    assert.equal(await input.count(), 0, '点击浏览控件应立即收起路径编辑')
  }
  const name = picker.locator('[data-picker-name]')
  const star = picker.locator('[data-current-star]')
  const error = picker.getByRole('alert')
  const draft = page.locator('[data-slot="main"] [data-composer-input][contenteditable=true]:visible')
  const text = await draft.innerText()

  // 首页菜单和侧栏分别拥有自己的插槽。打开首页选择器时不要求当前会话有消息。
  await page.locator('button[aria-label="Choose workspace"]:visible').click()
  await page.getByRole('menu').getByText('Add workspace…', { exact: true }).click()
  await at(page, home)
  assert.equal(await picker.locator('input:focus').count(), 0)
  await row(base).dblclick()
  await at(page, base)
  await row(first).click()
  await selected(first)
  assert.equal(await picker.locator('[data-picker-list]').count(), 1)
  assert.ok((await picker.locator('[data-picker-confirm]').textContent()).includes('Arena'))
  assert.equal(await row(hidden).count(), 0)
  // 鼠标点到弹窗卡片本身后，Esc 由 DSH 的模态层处理，仍然只能退出路径编辑。
  await picker.locator('[data-picker-edit]').click()
  await page.getByRole('dialog').filter({ has: input }).focus()
  await page.keyboard.press('Escape')
  await input.waitFor({ state: 'detached' })
  assert.ok(await picker.isVisible(), '编辑框失焦后首次 Esc 不应关闭目录选择器')
  await selected(first)
  await page.keyboard.press('Slash')
  await typeText(input, 'Ar')
  await picker.locator('[data-folder-suggestion]').first().waitFor()
  const rect = await picker.locator('[data-picker-list]').boundingBox()
  await page.mouse.click(rect.x + 80, rect.y + rect.height - 25)
  assert.equal(await input.count(), 0, '点击列表空白处应退出编辑')
  await selected(first)
  assert.ok(await picker.locator('[data-picker-list]').evaluate(node => node.matches(':focus')))
  await clickWhileEditing(row(link))
  await selected(link)
  await page.keyboard.press('Slash')
  await typeText(input, 'Ar')
  await picker.locator('[data-folder-suggestion]').first().waitFor()
  await filter.click()
  assert.equal(await input.count(), 0, '有补全候选时点过滤框也应收起编辑')
  assert.ok(await filter.evaluate(node => node.matches(':focus')), '保留过滤框焦点')
  await page.keyboard.type('link')
  assert.equal(await filter.inputValue(), 'link')
  assert.equal(await row(first).count(), 0)
  await filter.press('Escape')
  await row(first).click()
  await page.keyboard.press('Slash')
  await picker.locator('[data-picker-cancel]').click()
  await selected(first)
  assert.equal(await input.count(), 0)
  if (process.env.PICKER_CAPTURE) {
    await page.screenshot({ path: join(dirname(home), 'picker-desktop.png'), animations: 'disabled' })
  }
  for (const modifier of [{ isComposing: true }, { repeat: true }, { ctrlKey: true }]) {
    await picker.locator('[data-picker-list]').dispatchEvent('keydown', { key: '/', code: 'Slash', ...modifier })
  }
  assert.equal(await input.count(), 0)
  await page.keyboard.press('Slash')
  assert.deepEqual(await input.evaluate(el => [el.value, el.selectionStart, el.selectionEnd, el.matches(':focus')]),
    [base, 0, base.length, true])
  await page.keyboard.press('Slash')
  assert.equal(await input.inputValue(), '/')
  await typeText(input, 'Ar')
  await picker.locator(`[data-folder-suggestion="${first}"]`).waitFor()
  assert.equal(await picker.locator('[data-folder-suggestion]').count(), 1, '候选不含同名前缀的文件')
  if (process.env.PICKER_CAPTURE) {
    await picker.screenshot({ path: join(dirname(home), 'picker-address.png'), animations: 'disabled' })
  }
  await input.press('Tab')
  assert.equal(await input.inputValue(), first + '/')
  await input.dispatchEvent('compositionstart')
  await page.keyboard.down('Enter')
  await input.dispatchEvent('compositionend')
  await page.keyboard.up('Enter')
  assert.equal(await input.inputValue(), first + '/')
  await typeText(input, './Arena.txt')
  await input.press('Control+Enter')
  await error.waitFor()
  assert.equal(await input.inputValue(), './Arena.txt')
  await typeText(input, './missing')
  await error.waitFor({ state: 'hidden' })
  await input.press('Enter')
  await error.waitFor()
  await typeText(input, 'Ar')
  await picker.locator(`[data-folder-suggestion="${first}"]`).waitFor()
  await input.press('Escape')
  await selected(first)
  await at(page, base)
  assert.equal(await input.count(), 0)
  await assert.rejects(stat(join(base, 'missing')), { code: 'ENOENT' })

  await page.keyboard.press('r')
  assert.ok(await filter.evaluate(el => el.matches(':focus') && el.value === 'r'))
  await filter.press('Slash')
  assert.equal(await filter.inputValue(), 'r/')
  await filter.press('Escape')
  await page.keyboard.press('a')
  await filter.press('ArrowDown')
  await selected(first)
  await page.keyboard.press('Enter')
  await at(page, first)
  assert.equal(await filter.inputValue(), '')
  await clickWhileEditing(action('back'))
  await selected(first)
  assert.equal(await filter.inputValue(), 'a')
  await action('forward').click()
  await at(page, first)
  await action('up').click()
  await at(page, base)
  assert.equal(await picker.locator('[data-picker-row][aria-selected=true]').count(), 0)
  await page.keyboard.press('Slash')
  await typeText(input, 'Ar')
  await picker.locator(`[data-folder-suggestion="${first}"] [role="option"]`).click()
  await at(page, first)
  await action('up').click()
  await at(page, base)
  await clickWhileEditing(action('hidden'))
  await row(hidden).waitFor()
  await action('hidden').click()
  await row(hidden).waitFor({ state: 'hidden' })
  await clickWhileEditing(star)
  await clickWhileEditing(picker.locator('[data-picker-quick="workspaces"]'))
  await page.locator(`[data-picker-shortcut="${alpha}"]`).waitFor()
  await page.keyboard.press('Slash')
  assert.equal(await input.count(), 0, '快捷菜单在前时不应抢走焦点')
  await page.locator(`[data-picker-shortcut="${alpha}"]`).click()
  await at(page, alpha)
  await picker.locator('[data-picker-quick="favorites"]').click()
  await page.locator(`[data-picker-shortcut="${base}"]`).click()
  await at(page, base)
  const list = picker.locator('[data-picker-list]')
  if (page.context().browser().browserType().name() === 'chromium') {
    await pressSideButton(list, 'back')
    await at(page, alpha)
    await pressSideButton(list, 'forward')
    await at(page, base)
  }
  assert.equal(await star.getAttribute('aria-pressed'), 'true')
  await star.click()
  const viewport = page.viewportSize()
  await page.setViewportSize({ width: 390, height: 760 })
  await row(link).waitFor()
  if (process.env.PICKER_CAPTURE) {
    await page.screenshot({ path: join(dirname(home), 'picker-mobile.png'), animations: 'disabled' })
  }
  assert.ok(await picker.evaluate(node => node.scrollWidth <= node.clientWidth))
  await clickWhileEditing(row(link).locator('[data-picker-enter]'))
  await at(page, link)
  await page.setViewportSize(viewport)
  await action('up').click()
  await at(page, base)
  await row(first).click()
  await clickWhileEditing(picker.locator('[data-picker-create]'))
  await name.press('Slash')
  assert.equal(await name.inputValue(), '/')
  await typeText(name, 'Arena')
  await name.press('Enter')
  await error.waitFor()
  assert.equal(await name.inputValue(), 'Arena')
  await typeText(name, basename(created))
  await name.press('Enter')
  await selected(created)
  await picker.locator('[data-picker-create]').click()
  await typeText(name, 'cancelled')
  await name.press('Escape')
  await selected(created)
  await assert.rejects(stat(join(base, 'cancelled')), { code: 'ENOENT' })
  if (standalone) {
    await checkPendingSelection(page, picker, base)
    await checkPickerLimits(page, picker, base)
  }
  await picker.locator('[data-picker-cancel]').click()
  await picker.waitFor({ state: 'hidden' })
  assert.ok((await stat(created)).isDirectory())
  assert.equal(await draft.innerText(), text)
  if (process.env.SEARCH_EVERYWHERE_PACK) {
    await add(page).focus()
    await page.keyboard.press('Slash')
    assert.ok(await draft.evaluate(el => el.matches(':focus')))
    assert.equal(await draft.innerText(), text)
  }
  await setEnabled(page, false)
  await checkNativePicker(page)
  await setEnabled(page, true)
  await checkPickerSource(page, home)
  if (standalone) {
    await checkSubmit(page, home, created, alpha)
    await checkImportPicker(page, home)
  }
  console.log('通过增强目录选择器的单栏导航、路径补全、过滤、快捷入口、创建与原生恢复检查。')
}

/** 暂缓一次真实目录校验。重复确认不能启动第二次提交，取消编辑后迟到的校验也不能选中旧路径。 */
async function checkPendingSelection(page, picker, base) {
  const endpoint = '**/api/directoryPicker/list'
  const gate = Promise.withResolvers()
  const input = picker.locator('input[name="path"]')
  await picker.locator('[data-picker-edit]').click()
  await typeText(input, 'Arena')
  let requests = 0
  async function hold(route) {
    requests++
    await gate.promise
    await route.fallback()
  }
  await page.route(endpoint, hold)
  try {
    await Promise.all([page.waitForRequest(endpoint), picker.locator('[data-picker-confirm]').click()])
    assert.equal(await input.inputValue(), 'Arena', '确认按钮应校验编辑中的路径')
    assert.equal(await picker.locator('[data-picker-confirm]').isDisabled(), true)
    await input.press('Control+Enter')
    await input.press('Escape')
    await input.waitFor({ state: 'detached' })
  } finally {
    gate.resolve()
    await page.unroute(endpoint, hold)
  }
  assert.equal(requests, 1)
  await at(page, base)
}

/** 目录列表由 Host 截断，显式路径和按前缀查找仍应到达尾部。 */
async function checkPickerLimits(page, picker, base) {
  const many = join(base, 'many')
  const tail = join(many, 'zz-end')
  await mkdir(many)
  await Promise.all(Array.from({ length: 1000 }, (_, i) => mkdir(join(many, String(i)))))
  await mkdir(tail)
  const input = picker.locator('input[name="path"]')
  await picker.locator('[data-picker-edit]').click()
  await typeText(input, 'many')
  await input.press('Enter')
  await at(page, many)
  await picker.getByText(/Too many folders/).waitFor()
  assert.equal(await picker.locator(`[data-picker-row="${tail}"]`).count(), 0)
  await page.keyboard.press('Slash')
  await typeText(input, 'zz')
  await picker.locator(`[data-folder-suggestion="${tail}"]`).waitFor()
  await input.press('ArrowDown')
  await input.press('Enter')
  await at(page, tail)
  await picker.locator('[data-picker-create]').click()
  await typeText(picker.locator('[data-picker-name]'), '.hidden-child')
  await picker.locator('[data-picker-confirm]').click()
  await at(page, join(tail, '.hidden-child'))
}
