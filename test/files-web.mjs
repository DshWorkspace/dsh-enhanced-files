import assert from 'node:assert/strict'
import { mkdir, rename, symlink, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

/** 用两个完全独立的目录模拟 WSL 项目与交付镜像。 */
export async function prepareFiles(workspace, external) {
  await mkdir(join(external, 'manual'), { recursive: true })
  await writeFile(join(external, '.outside.txt'), 'external hidden file')
  await writeFile(join(external, 'manual', 'intro.txt'), 'External directory sample')
  await symlink(workspace, join(external, 'escape'))
  await mkdir(join(workspace, '.hidden', 'docs'), { recursive: true })
  await writeFile(join(workspace, '.private.txt'), 'hidden file')
  await writeFile(join(workspace, '.hidden', 'docs', 'inside.txt'), 'inside file')
  await writeFile(join(workspace, 'test.zip'), new Uint8Array([80, 75, 3, 4, 0, 81]))
  await writeFile(join(workspace, 'icon file.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="10"><circle r="5"/></svg>')
  await writeFile(join(workspace, 'invalid.svg'), 'ordinary text')
  await writeFile(join(workspace, 'nested', 'preview.html'), [
    '<!doctype html><title>Test</title><body><p>HTML content</p>',
    '<img src="../icon%20file.svg?v=2"><img src="../icon file.svg">',
    '<img src="../missing.png"><img src="../invalid.svg"><img src="/absolute.png">',
    '<script>document.body.dataset.running="yes"</script></body>',
  ].join(''))
}

export function fileLinks(workspace, external) {
  return [
    '[External folder](' + external + ')',
    '[Local folder](' + workspace + '/.hidden/docs)',
    '[Workspace root](' + workspace + ')',
    '[Preview HTML](' + workspace + '/nested/preview.html)',
    '[Portable archive](' + workspace + '/test.zip)',
    '[Plugin archive](' + workspace + '/dsh-demo.tgz)',
    '[Archive folder](' + workspace + '/dsh-folder.tgz)',
  ].join('\n\n')
}

export async function checkDirectories(page, workspace, external) {
  const chat = page.locator('[data-chat-flow]:visible')
  const target = chat.getByText('External folder', { exact: true }).first()
  const row = path => page.locator('[data-files-path="' + path + '"]:visible').first()
  await target.click({ button: 'right' })
  const menu = page.getByRole('menu')
  const sidebar = menu.getByText('Open in sidebar', { exact: true })
  await sidebar.waitFor()
  assert.equal(await sidebar.isEnabled(), true)
  await menu.getByText('Open folder', { exact: true }).waitFor()
  assert.equal(await menu.getByText('Download', { exact: true }).count(), 0)
  await sidebar.click()
  const manual = row(join(external, 'manual'))
  await manual.waitFor()
  const pageBody = page.locator('[data-files-page]:visible')
  const action = key => pageBody.locator('[data-folder-action="' + key + '"]')
  const location = path => pageBody.locator('[data-files-root="' + path + '"]')
  const title = pageBody.locator('[data-path-label][data-files-path]')
  const step = path => page.locator('[data-folder-step="' + path + '"]:visible')
  const endpoint = new URL('/api/dsh-enhanced-files', page.url()).href
  const openButton = pageBody.locator('[data-open-target="directory"] button')
  const [launch] = await Promise.all([page.waitForRequest('**/open-in-app/open'), openButton.first().click()])
  assert.equal(launch.postDataJSON().path, external)
  await openButton.last().click()
  const [chosen] = await Promise.all([page.waitForRequest('**/open-in-app/open'), menu.getByText(/Visual Studio Code|VS Code/).first().click()])
  assert.deepEqual(chosen.postDataJSON(), { app: 'vscode', path: external })
  await pageBody.locator('[data-files-search-toggle]').click()
  const externalInput = pageBody.locator('[data-files-search]')
  await externalInput.fill('intro.txt')
  await pageBody.locator('[data-files-view="search"]').getByText('intro.txt', { exact: true }).waitFor()
  // 保留一次未完成的查询，确认切换目录会取消请求，不把旧查询带到新的根。
  const stalled = request => request.url() === endpoint && request.postDataJSON().search?.query === 'delayed'
  const delay = route => { if (!stalled(route.request())) return route.fallback() }
  await page.route(endpoint, delay)
  const [request] = await Promise.all([page.waitForRequest(stalled), externalInput.fill('delayed')])
  const cancelled = page.waitForEvent('requestfailed', event => event === request)
  await manual.locator('[data-folder-action="enter"]').first().click()
  await cancelled
  await page.unroute(endpoint, delay)
  await location(join(external, 'manual')).waitFor()
  assert.equal(await externalInput.count(), 0)
  await action('up').click()
  await manual.locator('button[aria-current="true"]').waitFor()
  await title.hover()
  await step(dirname(external)).click()
  await location(dirname(external)).waitFor()
  await action('back').click()
  await manual.waitFor()
  const eye = page.locator('[data-files-page]:visible [data-files-show-hidden]:visible')
  assert.equal(await eye.getAttribute('aria-pressed'), 'false')
  const hidden = row(join(external, '.outside.txt'))
  assert.equal(await hidden.count(), 0)
  await eye.click()
  await hidden.waitFor()
  const data = { root: external, path: join(external, 'escape') }
  assert.equal((await page.request.post(endpoint, { data })).status(), 403)
  const searchOptions = { query: 'intro.txt', includeHidden: false, respectGitignore: true, excludedPaths: [] }
  assert.equal((await page.request.post(endpoint, { data: { ...data, search: searchOptions } })).status(), 403)
  for (const search of [undefined, searchOptions]) {
    const guest = await fetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ root: external, path: external, search }) })
    assert.ok([401, 403].includes(guest.status), '匿名目录请求应被拒绝，实际 ' + guest.status)
  }
  assert.equal(await row(join(external, 'escape')).getAttribute('data-files-entry'), 'other')
  await row(join(external, 'escape')).locator('[data-folder-action="enter"]').click()
  await row(join(external, 'escape/lines.txt')).waitFor()
  await action('back').click()
  await manual.waitFor()
  const child = manual.getByText('manual', { exact: true })
  // 上跳时原生定位已展开刚离开的目录。后退恢复该次定位，先折叠再检查重新展开。
  await manual.locator('button[aria-current="true"][aria-expanded="true"]').waitFor()
  await child.click()
  await manual.locator('button[aria-expanded="false"]').waitFor()
  await child.click()
  const intro = row(join(external, 'manual/intro.txt'))
  await intro.waitFor()
  const moved = join(external, 'updated')
  const refresh = page.locator('[data-files-page]:visible').getByRole('button', { name: 'Reload', exact: true })
  await rename(join(external, 'manual'), moved)
  await refresh.click()
  await row(moved).waitFor()
  assert.equal(await intro.count(), 0)
  assert.equal(await manual.count(), 0)
  await rename(moved, join(external, 'manual'))
  await refresh.click()
  await child.click()
  await row(join(external, 'manual/intro.txt')).getByText('intro.txt', { exact: true }).click()
  await page.getByText('External directory sample', { exact: true }).first().waitFor()
  await page.locator('[data-textpreview-path]:visible').first().hover()
  await step(join(external, 'manual')).click()
  await location(join(external, 'manual')).waitFor()
  await action('project').click()
  await location(workspace).waitFor()
  await target.click()
  await manual.waitFor()
  // 验证系统操作交给 Host 的目标。测试不应在开发者桌面上真正打开窗口。
  const launches = []
  const opened = route => {
    const { rpcId, payload } = route.request().postDataJSON()
    launches.push(payload.args.request)
    return route.fulfill({ json: { type: 'server-response', rpcId, result: { ok: true, value: { opened: true } } } })
  }
  const rpc = '**/api/desktopFiles/open'
  await page.route(rpc, opened)
  for (const text of ['Open folder', 'Show in folder']) {
    await child.click({ button: 'right' })
    const option = menu.getByText(text, { exact: true })
    await option.waitFor()
    if (!await option.isEnabled()) {
      await page.keyboard.press('Escape')
      continue
    }
    await Promise.all([page.waitForRequest(rpc), option.click()])
    await menu.waitFor({ state: 'hidden' })
  }
  await page.unroute(rpc, opened)
  if (launches.length) assert.deepEqual(launches, [
    { path: join(external, 'manual') },
    { path: join(external, 'manual'), action: 'reveal' },
  ])
  const root = chat.getByText('Workspace root', { exact: true }).first()
  await root.click()
  const privateFile = row(join(workspace, '.private.txt'))
  await privateFile.waitFor()
  await action('up').click()
  await location(dirname(workspace)).waitFor()
  await row(external).locator('[data-folder-action="enter"]').first().click()
  await manual.waitFor()
  await action('back').click()
  await location(dirname(workspace)).waitFor()
  await action('forward').click()
  await manual.waitFor()
  await action('address').click()
  const address = page.locator('[data-folder-popup] input:visible')
  await address.fill(join(external, 'missing'))
  await address.press('Enter')
  await pageBody.locator('[data-files-row="failed"]').waitFor()
  await action('back').click()
  await manual.waitFor()
  await action('address').click()
  await address.fill('../alpha/nested')
  await address.press('Enter')
  await location(join(workspace, 'nested')).waitFor()
  await title.hover()
  await step(workspace).click()
  await privateFile.waitFor()
  await action('back').click()
  await location(join(workspace, 'nested')).waitFor()
  await action('up').click()
  await privateFile.waitFor()
  assert.equal(await action('forward').isDisabled(), true)
  await title.focus()
  await title.press('Enter')
  await step('/').click()
  await location('/').waitFor()
  assert.equal(await action('up').isDisabled(), true)
  await action('project').click()
  await privateFile.waitFor()
  const search = page.locator('[data-files-search-toggle]:visible')
  const input = page.locator('[data-files-search]:visible')
  const button = await search.boundingBox()
  const toggle = await eye.boundingBox()
  assert.ok(toggle.x >= button.x + button.width - 1 && Math.abs(toggle.y - button.y) < 1)
  assert.equal(await eye.getAttribute('aria-pressed'), 'true')
  if (!await input.isVisible()) await search.click()
  await input.fill('inside.txt')
  const results = page.locator('[data-files-view="search"]:visible')
  const match = results.getByText('inside.txt', { exact: true })
  await match.waitFor()
  assert.equal(await eye.count(), 1)
  await search.click()
  await eye.click()
  await results.locator('[data-files-row="search-empty"]').waitFor()
  await eye.click()
  await match.waitFor()
  await search.click()
  assert.equal(await input.inputValue(), 'inside.txt')
  await input.fill('')
  await search.click()
  await privateFile.waitFor()
  await eye.click()
  await privateFile.waitFor({ state: 'hidden' })
  await chat.getByText('Local folder', { exact: true }).first().click()
  await row(join(workspace, '.hidden/docs/inside.txt')).waitFor()
  assert.equal(await eye.getAttribute('aria-pressed'), 'false')
  assert.equal(await privateFile.count(), 0)
  await root.click()
  await page.locator('[data-files-root="'+workspace+'"]:visible').first().waitFor()
  const install = menu.getByText('Install as plugin', { exact: true })
  for (const label of ['Archive folder', 'Plugin archive']) {
    await chat.getByText(label, { exact: true }).first().click({ button: 'right' })
    await sidebar.waitFor()
    assert.equal(await install.count(), label === 'Plugin archive' ? 1 : 0, label)
    await page.keyboard.press('Escape')
    await menu.waitFor({ state: 'hidden' })
  }
  console.log('通过跨项目导航、三级标题路径跳转、系统打开、搜索联动、隐藏项、访问失败及越界链接检查。')
}

export async function checkPreview(page) {
  const chat = page.locator('[data-chat-flow]:visible')
  await chat.getByText('Preview HTML', { exact: true }).first().click()
  const preview = page.locator('iframe[data-html-preview]:visible').first()
  await preview.waitFor()
  const frame = preview.contentFrame()
  await frame.getByText('HTML content').waitFor()
  const images = frame.locator('img')
  await images.first().evaluate(el => el.decode())
  assert.deepEqual(await images.evaluateAll(nodes => nodes.map(node => node.naturalWidth)), [32, 32, 0, 0, 0])
  const sandbox = await preview.getAttribute('sandbox')
  assert.equal(sandbox, process.env.STATIC_HTML ? '' : 'allow-scripts')
  assert.equal(await frame.locator('body').getAttribute('data-running'), sandbox === '' ? null : 'yes')
  console.log('通过 HTML 相对路径图片和沙箱检查，模式', sandbox || 'static')
}

export async function checkApplications(page) {
  const link = page.getByText('Portable archive', { exact: true }).first()
  const calls = []
  const route = '**/api/desktopFiles/applications'
  const held = Promise.withResolvers()
  const query = async request => {
    const { rpcId, payload } = request.request().postDataJSON()
    const path = payload.args.request.path
    if (!path.endsWith('/test.zip')) return request.fallback()
    calls.push(path)
    // 直到原生菜单和预览按钮都能操作后才返回，避免用机器速度决定是否通过。
    await held.promise
    return request.fulfill({ json: { type: 'server-response', rpcId, result: { ok: true, value: [
      { id: 'fixture.application', name: 'Archive Viewer', default: true, icon: null },
    ] } } })
  }
  await page.route(route, query)
  await link.click({ button: 'right' })
  const menu = page.getByRole('menu')
  const fallback = menu.getByText('Open in default application', { exact: true })
  await fallback.waitFor()
  assert.equal(await menu.getByText('Install as plugin', { exact: true }).count(), 0)
  if (!await fallback.isEnabled()) {
    assert.equal(calls.length, 0)
    await page.keyboard.press('Escape')
    await page.unroute(route, query)
    console.log('无桌面能力，默认打开不可用。')
    return
  }
  await page.keyboard.press('Escape')
  await link.click()
  await page.locator('[data-textpreview-path]:visible').filter({ hasText: 'test.zip' }).waitFor()
  const more = page.locator('[data-open-path-more]:visible').first()
  await more.click()
  await menu.getByText('Show file location', { exact: true }).waitFor()
  held.resolve()
  await menu.getByText(/Archive Viewer/).first().waitFor()
  await page.keyboard.press('Escape')
  await link.click({ button: 'right' })
  await menu.getByText(/Archive Viewer/).first().waitFor()
  await page.keyboard.press('Escape')
  assert.equal(calls.length, 1)
  await page.unroute(route, query)
  console.log('通过右键、预览及打开方式下拉共享一次系统查询。')
}
