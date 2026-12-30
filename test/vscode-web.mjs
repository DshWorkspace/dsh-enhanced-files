import assert from 'node:assert/strict'
import { join } from 'node:path'
import { vscodeEndpoint } from '../src/preferences.js'

/** 模拟只有 Windows 能找到 VS Code 的主机。保留原生会话菜单、目录启动控制器和文件预览。 */
export async function checkCodeActions(page, workspace) {
  // 直接请求已安装的 Host，不经过下面的浏览器拦截。把目录传给文件分支不会唤起应用。
  const url = new URL(vscodeEndpoint, page.url()).href
  const response = await page.request.get(url)
  assert.ok(response.ok(), '已安装的 Host 应提供 VS Code 探测接口')
  if (response.status() !== 204) assert.equal(typeof (await response.json()).available, 'boolean')
  assert.equal((await page.request.post(url, { data: { kind: 'file', path: workspace } })).status(), 204)
  assert.ok([401, 403].includes((await fetch(url)).status))
  const target = '**' + vscodeEndpoint
  const apps = '**/open-in-app/apps'
  const host = '**/api/present.host'
  const files = '**/api/desktopFiles/applications'
  const rpc = '**/api/desktopFiles/open'
  const code = { id: 'D:\\Microsoft VS Code\\Code.exe', name: 'VS Code', default: true, icon: null }
  const launches = []
  const calls = []
  const detect = route => route.fulfill({ json: { name: 'wsl-host', available: true, fileManager: 'explorer' } })
  const list = route => route.fulfill({ json: { apps: ['explorer', 'cursor'] } })
  const open = route => {
    if (route.request().method() === 'GET') return route.fulfill({ json: { available: true } })
    calls.push(route.request().postDataJSON())
    return route.fulfill({ json: { opened: true } })
  }
  const associations = route => route.fulfill({ json: {
    type: 'server-response', rpcId: route.request().postDataJSON().rpcId, result: { ok: true, value: [code] },
  } })
  const native = route => {
    launches.push(route.request().url())
    return route.abort()
  }
  const routes = [[target, open], [apps, list], [host, detect], [files, associations], [rpc, native], ['**/open-in-app/open', native]]
  for (const [url, handler] of routes) await page.route(url, handler)
  try {
    await page.reload()
    const session = page.getByRole('tree').locator('[data-row-key^="session:"]').first()
    await session.click()
    const menu = page.getByRole('menu')
    const choose = async (button, body) => {
      await Promise.all([page.waitForResponse(response => response.url().endsWith(vscodeEndpoint) &&
        response.request().method() === 'POST'), button.click()])
      assert.deepEqual(calls.shift(), body)
    }
    await page.locator('[data-chat-flow]:visible').getByText('Workspace root', { exact: true }).first().click()
    const directory = { kind: 'directory', path: workspace }
    const buttons = page.locator('[data-files-page]:visible [data-open-target="directory"] button')
    const command = name => menu.getByText(name, { exact: true })
    const title = app => buttons.first().and(page.locator(`[aria-label="Open in ${app}"]:enabled`)).waitFor()
    const selectNative = async (button, app, path, status = 200) => {
      const route = '**/open-in-app/open'
      await page.route(route, request => request.fulfill({ status, json: { ok: status === 200 } }), { times: 1 })
      const [response] = await Promise.all([page.waitForResponse(route), button.click()])
      assert.deepEqual(response.request().postDataJSON(), { app, path })
    }
    await buttons.nth(1).click()
    await choose(menu.getByText(/^VS Code(?: \(default\))?$/), directory)
    await title('VS Code')
    const body = page.locator('[data-files-page]:visible [data-files-body]')
    const nested = body.getByText('nested', { exact: true })
    const childPath = join(workspace, 'nested')
    const right = { button: 'right' }
    await nested.click(right)
    await choose(command('Open in VS Code'), { kind: 'directory', path: childPath })

    // 失败不改变默认选择，成功后一级菜单和标题栏一起切换。
    for (const status of [502, 200]) {
      await nested.click(right)
      await command('Open in VS Code').waitFor()
      assert.equal(await command('Open folder').count(), 1)
      await command('Open in').click()
      await command('Cursor').waitFor()
      assert.equal(await command('VS Code').count(), 0)
      assert.equal(await command('File Explorer').count(), 0)
      await selectNative(command('Cursor'), 'cursor', childPath, status)
      await title(status === 200 ? 'Cursor' : 'VS Code')
    }
    await body.press('Shift+F10')
    await selectNative(command('Open in Cursor'), 'cursor', workspace)
    await page.locator('[data-folder-more]:visible button').click()
    await command('Open in').click()
    await choose(command('VS Code'), directory)
    await title('VS Code')

    // 标题栏换回文件管理器后，后台目录标签也只保留「打开文件夹」，子菜单操作该标签指向的目录。
    await buttons.nth(1).click()
    await selectNative(command('File Explorer'), 'explorer', workspace)
    await title('File Explorer')
    const tabs = page.locator('[data-dockkit-tab]:visible')
    const background = tabs.nth(await tabs.count())
    await nested.click({ button: 'middle' })
    await background.click(right)
    await command('Open in').click()
    await command('VS Code').waitFor()
    assert.equal(await command('Open folder').count(), 1)
    assert.equal(await command('Open in File Explorer').count(), 0)
    assert.equal(await command('File Explorer').count(), 0)
    await choose(command('VS Code'), { kind: 'directory', path: childPath })
    await title('VS Code')
    await background.click({ button: 'middle' })
    await session.click({ button: 'right' })
    await menu.getByText('Open in', { exact: true }).click()
    await choose(menu.getByText('VS Code', { exact: true }), directory)

    const file = { kind: 'file', path: join(workspace, 'lines.txt') }
    const row = page.locator('[data-files-body]:visible').getByText('lines.txt', { exact: true })
    await row.click({ button: 'right' })
    await choose(menu.getByText('Open in VS Code', { exact: true }), { ...file, application: code.id })
    await row.click()
    await choose(page.locator('[data-open-path-open][aria-label="Open in VS Code"]:visible').first(), file)
    await page.locator('[data-open-path-more]:visible').first().click()
    await choose(menu.getByText('VS Code (default)', { exact: true }), { ...file, application: code.id })
    await page.locator('[data-dockkit-tab][aria-selected="true"]:visible').filter({ hasText: 'lines.txt' }).click({ button: 'right' })
    await choose(menu.getByText('Open in VS Code', { exact: true }), { ...file, application: code.id })
    assert.deepEqual(launches, [], '成功后不能二次启动原生入口')
    assert.deepEqual(calls, [])
    console.log('通过补充 Windows VS Code、目录、会话、文件右键与预览的默认和指定应用检查。')
  } finally {
    for (const [url, handler] of routes) await page.unroute(url, handler)
  }
}
