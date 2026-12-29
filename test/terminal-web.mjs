import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdir, readlink, rmdir } from 'node:fs/promises'
import { join } from 'node:path'

/** 允许正常的附加、调焦和尺寸变化。打开目录不得以敲入命令的方式切换终端。 */
export function observeTerminalInput(page) {
  const input = { attached: 0, writes: 0 }
  page.on('websocket', socket => {
    if (!new URL(socket.url()).pathname.endsWith('/api/dsh-global-terminal')) return
    socket.on('framesent', ({ payload }) => {
      const message = JSON.parse(payload)
      if (message.type === 'attach' && message.id) input.attached++
      if (message.type === 'input' && message.command.type === 'write') input.writes++
    })
  })
  return input
}

/** 在真实 PTY 中核对进程和 cwd。重复打开同一目录也必须创建独立标签。 */
export async function checkTerminalMenu(page, workspace, input) {
  const files = page.locator('[data-files-page]:visible')
  const row = path => files.locator('[data-files-entry][data-files-path="' + path + '"] > div > button[aria-expanded]')
  const menu = page.getByRole('menu')
  const action = menu.getByText('Open terminal here', { exact: true })
  if (!input) {
    await row(join(workspace, 'nested')).click({ button: 'right' })
    await menu.getByText('Drill down', { exact: true }).waitFor()
    assert.equal(await action.count(), 0)
    await page.keyboard.press('Escape')
    return
  }
  const folder = join(workspace, 'Terminal folder #1')
  const child = join(folder, 'child')
  await mkdir(child, { recursive: true })
  const panel = page.locator('.dgt')
  const tabs = panel.getByRole('tab')
  const sidebar = page.locator('[data-dockkit-tab]:visible')
  const source = sidebar.and(page.locator('[aria-selected="true"]'))
  const id = await source.getAttribute('data-dockkit-tab')
  const original = page.locator('[data-dockkit-tab="' + id + '"]:visible')
  const extra = sidebar.nth(await sidebar.count())
  const session = page.locator('[data-conversation-session]:visible')
  const sessionId = await session.getAttribute('data-conversation-session')
  const draft = page.locator('[data-slot="main"] [data-composer-input]:visible')
  await draft.fill('Keep the terminal draft')
  const pids = new Set()
  const screen = panel.locator('[data-global-screen] .xterm-rows')
  async function open(target, cwd) {
    const count = await panel.locator('[role=tab]').count()
    if (target) await target.click({ button: 'right' })
    else await files.locator('[data-files-body]').press('Shift+F10')
    await action.click()
    await page.waitForFunction(([count, cwd]) => {
      const tabs = document.querySelectorAll('.dgt [role=tab]')
      const last = tabs[count]
      const hint = last?.title.split('\n')
      return tabs.length === count + 1 && last.getAttribute('aria-selected') === 'true'
        && hint.includes(cwd) && hint.includes('空闲')
    }, [count, cwd])
    await panel.locator('[data-global-screen] textarea:focus').waitFor({ state: 'attached' })
    assert.equal(await session.getAttribute('data-conversation-session'), sessionId)
    assert.equal(await draft.textContent(), 'Keep the terminal draft')
    if (cwd.startsWith('/')) {
      await screen.filter({ hasText: /DGT_PID=\d+/ }).waitFor()
      const pid = /DGT_PID=(\d+)/.exec(await screen.textContent())[1]
      assert.equal(await readlink('/proc/' + pid + '/cwd'), cwd)
      assert.ok(!pids.has(pid))
      pids.add(pid)
    }
  }
  await open(row(folder), folder)
  await page.locator('[data-sidebar-right-mode="fullscreen"]:visible').click()
  await open(row(folder), folder)
  assert.ok(await panel.isVisible())
  await row(folder).click({ button: 'middle' })
  await extra.click()
  await files.locator('[data-files-path="' + child + '"] [data-folder-action="enter"]').click()
  await files.locator('[data-files-root="' + child + '"] [data-files-row="empty"]').waitFor()
  await open(null, child)
  await original.click()
  await open(extra, child)
  assert.equal(await source.getAttribute('data-dockkit-tab'), id)
  assert.ok(input.attached >= pids.size)
  assert.equal(input.writes, 0)

  // 独立标签的目标已删除。底栏应报告失败，保留原标签，绝不能改在项目或主目录启动。
  await rmdir(child)
  await extra.click({ button: 'right' })
  await action.click()
  await panel.locator('.dgt-message[role="status"] button').waitFor()
  assert.equal(await tabs.count(), pids.size)
  await tabs.first().click()
  const [first] = pids
  await screen.filter({ hasText: 'DGT_PID=' + first }).waitFor()
  assert.equal(await readlink('/proc/' + first + '/cwd'), folder)
  assert.equal(input.writes, 0)

  if (existsSync('/mnt/c/Program Files/PowerShell/7/pwsh.exe')) {
    await extra.click()
    await files.locator('[data-folder-action="address"]').click()
    const address = page.locator('[data-folder-popup] input:visible')
    await address.fill('C:\\Windows')
    await address.press('Enter')
    await files.locator('[data-files-root="/mnt/c/Windows"] [data-files-entry]').first().waitFor()
    await open(null, 'C:\\Windows')
    assert.equal(await tabs.last().getAttribute('aria-description'), 'PowerShell 7')
    await original.click()
  }
  await extra.click({ button: 'middle' })
  for (let index = await tabs.count() - 1; index >= 0; index--) {
    await tabs.nth(index).click({ button: 'middle' })
    await tabs.nth(index).waitFor({ state: 'detached' })
  }
  await panel.locator('[aria-expanded="false"]').waitFor()
  await draft.fill('')
  await rmdir(folder)
  console.log('通过目录行、空白处和后台标签按目录新建终端、重复打开与失效目录检查。')
}
