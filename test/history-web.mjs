import assert from 'node:assert/strict'
import { mkdtemp, rmdir, unlink, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

// 单独 detach 会清除 Playwright 为页面设定的鼠标悬停能力。每页共用连接，随页面关闭。
const mouseSessions = new WeakMap()

/** Playwright Mouse 仅封装三个主按键，用 Chromium 原生输入接口在目标区域按下、释放侧键。 */
export async function pressSideButton(body, button, pressed) {
  const page = body.page()
  if (!mouseSessions.has(page)) mouseSessions.set(page, page.context().newCDPSession(page))
  const cdp = await mouseSessions.get(page)
  const rect = await body.boundingBox()
  const point = { x: rect.x + 10, y: rect.y + 10, button, clickCount: 1 }
  await cdp.send('Input.dispatchMouseEvent', { ...point, type: 'mousePressed', buttons: button === 'back' ? 8 : 16 })
  try {
    await pressed?.()
  } finally {
    await cdp.send('Input.dispatchMouseEvent', { ...point, type: 'mouseReleased', buttons: 0 })
  }
}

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
  // 把两个位置留在最近目录中，其中一个稍后删除。它们不属于接下来的前进分支。
  const manual = join(workspace, 'manual')
  const stale = await mkdtemp(join(dirname(workspace), 'stale-folder-'))
  const input = page.locator('[data-folder-popup] input:visible')
  for (const path of [manual, stale]) {
    await action('address').click()
    await input.fill(path)
    await input.press('Enter')
    await root(path)
    await files.locator('[data-directory-count]').waitFor()
    await action('back').click()
    await root(nested)
  }
  await rmdir(stale)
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
  // 下拉列表展示同一标签的全部位置。选早期记录时保留原来的前进分支和搜索状态。
  const history = page.locator('[data-folder-history]:visible')
  const entry = index => history.locator('[data-history-index="' + index + '"]')
  await action('history').click()
  await history.waitFor()
  assert.deepEqual(await history.locator('[data-history-index]').evaluateAll(nodes => nodes.map(node => node.title)),
    [nested, workspace, dirname(workspace)])
  const previous = history.locator('[data-history-recent="' + manual + '"]')
  await previous.waitFor()
  assert.equal(await history.locator('[data-history-recent="' + nested + '"]').count(), 0)
  assert.equal(await entry(2).getAttribute('aria-current'), 'location')
  assert.ok(await entry(2).evaluate(node => node.matches(':focus')))
  // 让上一位置的搜索在再次打开历史下拉之后完成，验证迟到的恢复不会抢走新的焦点。
  const endpoint = '**/api/dsh-enhanced-files'
  async function whilePending(matches, interact) {
    const gate = Promise.withResolvers()
    const delay = async route => {
      if (matches(route.request().postDataJSON())) await gate.promise
      await route.fallback()
    }
    await page.route(endpoint, delay)
    try { await interact(gate.resolve) } finally {
      gate.resolve()
      await page.unroute(endpoint, delay)
    }
  }
  const restoring = input => input?.search?.query === 'linked.txt'
  await whilePending(restoring, async () => {
    await Promise.all([
      page.waitForRequest(request => request.url().endsWith('/api/dsh-enhanced-files') && restoring(request.postDataJSON())),
      entry(0).click(),
    ])
    await root(nested)
    assert.equal(await search.inputValue(), 'linked.txt')
    assert.equal(await action('forward').isEnabled(), true)
    await action('history').click()
    await entry(0).waitFor()
  })
  await files.locator('[data-files-view="search"]').getByText('linked.txt', { exact: true }).waitFor()
  assert.ok(await entry(0).evaluate(node => node.matches(':focus')))
  await page.keyboard.press('ArrowDown')
  assert.ok(await entry(1).evaluate(node => node.matches(':focus')))
  await page.keyboard.press('Enter')
  await root(workspace)
  await action('history').click()
  await entry(1).waitFor()
  // 键盘改选其他记录时取消先前的有效请求，迟到的结果不得覆盖提示或切换位置。
  const removed = history.locator('[data-history-recent="' + stale + '"]')
  const inspecting = input => input?.inspect && input.path === manual
  const replacePending = button => whilePending(inspecting, async release => {
    const [pending] = await Promise.all([
      page.waitForRequest(request => request.url().endsWith('/api/dsh-enhanced-files') && inspecting(request.postDataJSON())),
      previous.press('Enter'),
    ])
    const cancelled = page.waitForEvent('requestfailed', request => request === pending)
    await button.press('Enter')
    release()
    await cancelled
  })
  await replacePending(removed)
  const error = history.getByRole('alert')
  await error.filter({ hasText: 'Path not found' }).waitFor()
  await writeFile(stale, 'No longer a folder')
  try {
    await removed.press('Enter')
    await error.filter({ hasText: 'no longer a folder' }).waitFor()
  } finally { await unlink(stale) }
  assert.equal(await entry(1).getAttribute('aria-current'), 'location')
  assert.equal(await action('forward').isEnabled(), true)
  await page.keyboard.press('Escape')
  await history.waitFor({ state: 'hidden' })
  await root(workspace)
  await action('history').click()
  await replacePending(entry(2))
  await root(dirname(workspace))
  await action('history').click()
  await history.getByRole('button', { name: 'View all recent items…', exact: true }).click()
  await page.locator('[role=tab][aria-selected=true] [data-quick-filter=recent]').waitFor()
  await page.locator('[data-quick-clear]').waitFor()
  await page.keyboard.press('Escape')
  await page.locator('[data-quick-panel]').waitFor({ state: 'hidden' })

  const menu = page.getByRole('menu')
  await action('back').click({ button: 'right' })
  await menu.getByText(nested, { exact: true }).click()
  await root(nested)
  assert.equal(await action('back').isDisabled(), true)
  await action('forward').press('Shift+F10')
  await menu.getByText(dirname(workspace), { exact: true }).click()
  await root(dirname(workspace))
  assert.equal(await action('forward').isDisabled(), true)

  // 在按下、松开侧键之间，用加载完成的列表替换鼠标所在的提示行。
  await whilePending(request => request.path === workspace, async release => {
    await pressSideButton(body, 'back')
    await root(workspace)
    await body.locator('[data-files-row="loading"]').first().waitFor()
    await pressSideButton(body, 'forward', async () => {
      release()
      await files.locator('[data-files-entry][data-files-path="' + nested + '"]').waitFor()
    })
    await root(dirname(workspace))
  })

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
  assert.equal(await input.inputValue(), dirname(workspace))
  assert.ok(await input.evaluate(el => el.matches(':focus')))
  // 已收藏的 Beta 与当前目录都应可见，名称与父目录不挤在同一行。
  await input.fill('')
  const suggestions = page.locator('[data-folder-options][role="listbox"]:visible')
  await suggestions.locator('[data-address-star]').first().waitFor()
  await suggestions.getByText('Recent', { exact: true }).waitFor()
  const caption = suggestions.locator('[data-folder-suggestion="' + nested + '"] [data-address-caption]')
  await caption.waitFor()
  assert.ok(await caption.evaluate(element => {
    const [name, parent] = element.children
    return name.textContent === 'nested' && name.scrollWidth <= name.clientWidth &&
      parent.getBoundingClientRect().top >= name.getBoundingClientRect().bottom
  }))
  await input.press('Escape')
  await suggestions.waitFor({ state: 'hidden' })
  await input.press('Escape')
  await action('history').click()
  await previous.click()
  await root(manual)
  assert.equal(await current.getAttribute('data-dockkit-tab'), await added.getAttribute('data-dockkit-tab'))
  await page.locator('[data-dockkit-tab="' + source + '"]:visible').click()
  await added.click({ button: 'middle' })
  await root(workspace)
  console.log('通过独立标签历史下拉、候选分组、右键跳转、鼠标侧键和快捷键绑定检查。')
}
