import assert from 'node:assert/strict'
import { mkdir, rename, symlink, writeFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { checkPathHover } from './file-toolbar-web.mjs'

/** 用两个完全独立的目录模拟 WSL 项目与交付镜像。 */
export async function prepareFiles(workspace, external) {
  await mkdir(join(external, 'manual'), { recursive: true })
  await writeFile(join(external, '.outside.txt'), 'external hidden file')
  await writeFile(join(external, 'manual', 'intro.txt'), 'External directory sample')
  await writeFile(join(external, 'DSH Desktop.ExE'), 'fixture')
  await writeFile(join(external, 'example.unknown'), 'fixture')
  await symlink(workspace, join(external, 'escape'))
  await mkdir(join(workspace, '.hidden', 'docs'), { recursive: true })
  await writeFile(join(workspace, '.private.txt'), 'hidden file')
  await writeFile(join(workspace, '.hidden', 'docs', 'inside.txt'), 'inside file')
  await writeFile(join(workspace, 'test.zip'), new Uint8Array([80, 75, 3, 4, 0, 81]))
  await writeFile(join(workspace, 'nested', '新名字.mp4'), 'video fixture')
  await symlink('新名字.mp4', join(workspace, 'nested', '旧名字.mp4'))
  await symlink('nested/旧名字.mp4', join(workspace, 'alias.mp4'))
  await symlink('missing.mp4', join(workspace, 'broken.mp4'))
  await writeFile(join(external, '归档.mp4'), 'external video fixture')
  await symlink(join(external, '归档.mp4'), join(workspace, 'nested', '历史版本.mp4'))
  await symlink(join(workspace, 'alias.mp4'), join(external, 'linked.mp4'))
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
    '[Preview README](' + workspace + '/README.md)',
    '[Preview guide](' + workspace + '/nested/guide%20%231.md)',
    '[Portable archive](' + workspace + '/test.zip)',
    '[Desktop program](' + external + '/DSH%20Desktop.ExE)',
    '[Unknown file](' + external + '/example.unknown)',
    '[Old video](nested/旧名字.mp4)',
    '[Missing video](' + workspace + '/broken.mp4)',
    '[Archived video](nested/历史版本.mp4)',
    '[Plugin archive](' + workspace + '/dsh-demo.tgz)',
    '[Archive folder](' + workspace + '/dsh-folder.tgz)',
  ].join('\n\n')
}

/** 在同一列表连续打开两组重复目标，切换后验证两个目录标签没有共享导航历史。 */
async function checkBackgroundTabs(page, folder, file, text) {
  const tabs = page.locator('[data-dockkit-tab]:visible')
  const selected = page.locator('[data-dockkit-tab][aria-selected="true"]:visible')
  const source = await selected.getAttribute('data-dockkit-tab')
  const count = await tabs.count()
  const body = page.locator('[data-files-page]:visible')
  const directory = body.locator('[data-files-path="' + folder + '"] > div > button[aria-expanded]')
  const fileButton = body.locator('[data-files-path="' + join(folder, file) + '"] > div > button')
  const search = body.locator('[data-files-search]:visible')
  const query = await search.isVisible() ? await search.inputValue() : undefined
  const entries = [directory, fileButton, directory, fileButton]
  for (const [index, entry] of entries.entries()) {
    await entry.click({ button: 'middle' })
    await tabs.nth(count + index).waitFor()
    assert.equal(await tabs.count(), count + index + 1)
    assert.equal(await selected.getAttribute('data-dockkit-tab'), source)
    assert.equal(await directory.getAttribute('aria-expanded'), 'true')
    if (query !== undefined) {
      assert.equal(await search.inputValue(), query)
      assert.ok(await search.evaluate(field => field.matches(':focus')))
    }
  }
  const back = body.locator('[data-folder-action="back"]')
  const first = tabs.nth(count)
  for (const index of [count, count + 2]) {
    const tab = tabs.nth(index)
    assert.equal(await tab.textContent(), basename(folder))
    await tab.click()
    await body.locator('[data-files-root="' + folder + '"]').waitFor()
    assert.equal(await back.isDisabled(), true)
    if (index === count) {
      await body.locator('[data-folder-action="up"]').click()
      await body.locator('[data-files-root="' + dirname(folder) + '"]').waitFor()
    }
  }
  await first.click()
  await body.locator('[data-files-root="' + dirname(folder) + '"]').waitFor()
  assert.equal(await back.isEnabled(), true)
  for (const index of [count + 1, count + 3]) {
    await tabs.nth(index).click()
    await page.getByText(text, { exact: true }).first().waitFor()
  }
  await page.locator('[data-dockkit-tab="' + source + '"]:visible').click()
  for (const _ of entries) await first.click({ button: 'middle' })
  assert.equal(await tabs.count(), count)
}

export async function checkDirectories(page, workspace, external) {
  const chat = page.locator('[data-chat-flow]:visible')
  const target = chat.getByText('External folder', { exact: true }).first()
  const row = path => page.locator('[data-files-path="' + path + '"]:visible').first()
  await target.click({ button: 'right' })
  const menu = page.getByRole('menu')
  const sidebar = menu.getByText('Open in sidebar', { exact: true })
  const drillDown = menu.getByText('Drill down', { exact: true })
  await sidebar.waitFor()
  assert.equal(await drillDown.count(), 0)
  assert.equal(await sidebar.isEnabled(), true)
  await menu.getByText('Open folder', { exact: true }).waitFor()
  assert.equal(await menu.getByText('Download', { exact: true }).count(), 0)
  await sidebar.click()
  const manual = row(join(external, 'manual'))
  await manual.waitFor()
  const pageBody = page.locator('[data-files-page]:visible')
  const action = key => pageBody.locator('[data-folder-action="' + key + '"]')
  const location = path => pageBody.locator('[data-files-root="' + path + '"]')
  async function checkEnter(item, path) {
    const selected = page.locator('[data-dockkit-tab][aria-selected="true"]:visible')
    const source = await selected.getAttribute('data-dockkit-tab')
    const tabs = page.locator('[data-dockkit-tab]:visible')
    const count = await tabs.count()
    await item.click({ button: 'right' })
    await drillDown.click()
    await location(path).waitFor()
    assert.equal(await selected.getAttribute('data-dockkit-tab'), source)
    assert.equal(await tabs.count(), count)
    await action('back').click()
    await location(dirname(path)).waitFor()
  }
  const title = pageBody.locator('[data-path-label][data-files-path]')
  const step = path => page.locator('[data-folder-step="' + path + '"]:visible')
  const endpoint = new URL('/api/dsh-enhanced-files', page.url()).href
  const openButton = pageBody.locator('[data-open-target="directory"] button')
  const [launch] = await Promise.all([page.waitForRequest('**/open-in-app/open'), openButton.first().click()])
  assert.equal(launch.postDataJSON().path, external)
  await openButton.last().click()
  const [chosen] = await Promise.all([page.waitForRequest('**/open-in-app/open'), menu.getByText(/Visual Studio Code|VS Code/).first().click()])
  assert.deepEqual(chosen.postDataJSON(), { app: 'vscode', path: external })
  await checkEnter(manual.getByText('manual', { exact: true }), join(external, 'manual'))
  await pageBody.locator('[data-files-search-toggle]').click()
  const externalInput = pageBody.locator('[data-files-search]')
  await externalInput.fill('intro.txt')
  await pageBody.locator('[data-files-view="search"]').getByText('intro.txt', { exact: true }).waitFor()
  // 切换搜索范围和进入新目录都必须取消未完成的查询，避免旧结果覆盖目录树。
  const stalled = request => request.url() === endpoint && request.postDataJSON().search?.query === 'delayed'
  const delay = route => { if (!stalled(route.request())) return route.fallback() }
  await page.route(endpoint, delay)
  const [pending] = await Promise.all([page.waitForRequest(stalled), externalInput.fill('delayed')])
  await Promise.all([
    page.waitForEvent('requestfailed', event => event === pending),
    pageBody.locator('[data-files-level-only]').click(),
  ])
  await pageBody.locator('[data-folder-filter-empty]').waitFor()
  assert.equal(await externalInput.inputValue(), './delayed')
  await externalInput.fill('intro.txt')
  await pageBody.locator('[data-files-view="search"]').getByText('intro.txt', { exact: true }).waitFor()
  const [request] = await Promise.all([page.waitForRequest(stalled), externalInput.fill('delayed')])
  const cancelled = page.waitForEvent('requestfailed', event => event === request)
  await manual.locator('[data-folder-action="enter"]').first().click()
  await cancelled
  await page.unroute(endpoint, delay)
  await location(join(external, 'manual')).waitFor()
  assert.equal(await externalInput.count(), 0)
  await action('up').click()
  await manual.locator('button[aria-current="true"]').waitFor()
  await checkPathHover(title)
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
  for (const body of [{ identity: true }, { inspect: true, path: external }, { root: external, path: external }, { root: external, path: external, search: searchOptions },
    { path: join(external, 'linked.mp4'), fileLink: true }]) {
    const guest = await fetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body) })
    assert.ok([401, 403].includes(guest.status), '匿名文件或目录请求应被拒绝，实际 ' + guest.status)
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
  await intro.waitFor()
  await checkBackgroundTabs(page, join(external, 'manual'), 'intro.txt', 'External directory sample')
  // 切回后恢复上跳时的定位，目录已自动展开。
  await manual.locator('button[aria-current="true"][aria-expanded="true"]').waitFor()
  await intro.getByText('intro.txt', { exact: true }).click()
  await page.getByText('External directory sample', { exact: true }).first().waitFor()
  await checkPathHover(page.locator('[data-textpreview-path]:visible').first())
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
    await Promise.all([page.waitForResponse(rpc), option.click()])
    await menu.waitFor({ state: 'hidden' })
  }
  if (launches.length) assert.deepEqual(launches, [
    { path: join(external, 'manual') },
    { path: join(external, 'manual'), action: 'reveal' },
  ])
  await checkFileLinks(page, workspace, external, rpc, launches)
  await page.unroute(rpc, opened)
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
  await page.locator('[data-folder-popup] [role="alert"]:visible').waitFor()
  assert.equal(await address.inputValue(), join(external, 'missing'))
  await location(external).waitFor()
  const suggestion = path => page.locator('[data-folder-suggestion="' + path + '"]:visible')
  await address.fill('ma')
  await suggestion(join(external, 'manual')).waitFor()
  await address.press('ArrowDown')
  await address.press('Tab')
  assert.equal(await address.inputValue(), join(external, 'manual') + '/')
  await suggestion(join(external, 'manual/intro.txt')).waitFor()
  await address.press('Escape')
  assert.equal(await address.isVisible(), true)
  await address.fill('manual/intro.txt#L1')
  const sourceTab = await page.locator('[data-dockkit-tab][aria-selected="true"]:visible').getAttribute('data-dockkit-tab')
  await address.press('Enter')
  await page.locator('[data-textpreview-target="1"]:visible').waitFor()
  await page.locator('[data-dockkit-tab="' + sourceTab + '"]:visible').click()
  await location(external).waitFor()
  await action('address').click()
  await address.fill('./nest')
  await suggestion(join(workspace, 'nested')).getByText('From project root').waitFor()
  await address.fill('../alpha/nested')
  await address.press('Enter')
  await location(join(workspace, 'nested')).waitFor()
  await title.hover()
  await page.locator('[data-folder-children="' + workspace + '"]:visible').click()
  await page.locator('[data-folder-child="' + join(workspace, 'nested') + '"]:visible').waitFor()
  await step(workspace).click()
  await privateFile.waitFor()
  await action('back').click()
  await location(join(workspace, 'nested')).waitFor()
  await action('up').click()
  await privateFile.waitFor()
  assert.equal(await action('forward').isDisabled(), true)
  await title.focus()
  await title.press('Space')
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
  await checkBackgroundTabs(page, join(workspace, '.hidden/docs'), 'inside.txt', 'inside file')
  await match.waitFor()
  assert.equal(await eye.count(), 1)
  await search.click()
  await eye.click()
  await results.locator('[data-files-row="search-empty"]').waitFor()
  await eye.click()
  await match.waitFor()
  await search.click()
  assert.equal(await input.inputValue(), 'inside.txt')
  await checkEnter(results.getByText('.hidden', { exact: true }), join(workspace, '.hidden'))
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
  console.log('通过目录深入、中键后台标签、跨项目导航、标题跳转、系统打开、搜索、隐藏项及越界链接检查。')
}

/** 真实链接通过 DSH 校验，桌面操作只核对浏览器送出的目标，不运行播放器。 */
async function checkFileLinks(page, workspace, external, rpc, launches) {
  const chat = page.locator('[data-chat-flow]:visible')
  const link = label => chat.getByText(label, { exact: true }).first()
  const menu = page.getByRole('menu')
  const option = label => menu.getByText(label, { exact: true })
  const path = join(workspace, 'nested', '新名字.mp4')
  const desktop = launches.length > 0
  const apps = '**/api/desktopFiles/applications'
  const unavailable = route => route.abort()
  await page.route(apps, unavailable)
  async function checkMenu(item, label, expected) {
    await item.click({ button: 'right' })
    const action = option(label)
    await action.waitFor()
    assert.equal(await option('Open in sidebar').isEnabled(), true, '文件符号链接应显示可用的原生文件操作')
    assert.equal(await action.isEnabled(), desktop)
    if (desktop) {
      await Promise.all([page.waitForResponse(rpc), action.click()])
      assert.deepEqual(launches.at(-1), expected)
    } else await page.keyboard.press('Escape')
    await menu.waitFor({ state: 'hidden' })
  }
  const archive = join(external, '归档.mp4')
  await checkMenu(link('Archived video'), 'Open in default application', { path: archive })
  const tree = page.locator('[data-files-page]:visible')
  await checkMenu(tree.getByText('linked.mp4', { exact: true }), 'Open in default application', { path })
  await checkMenu(link('Old video'), 'Open in default application', { path })
  await link('Archived video').click()
  await page.locator('[data-textpreview-unsupported]:visible').waitFor()
  const title = page.locator('[data-textpreview-path]:visible').filter({ hasText: '历史版本.mp4' })
  await checkMenu(title, 'Show in folder', { path: archive, action: 'reveal' })
  // 项目内的链接指向项目外，标题和标签都应按实际文件提供复制格式。
  const tab = page.locator('[data-dockkit-tab][aria-selected="true"]:visible')
  for (const item of [title, tab]) {
    await item.click({ button: 'right' })
    await option('Copy full path').click()
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), archive)
    await item.click({ button: 'right' })
    await option('Copy as').click()
    await option('Name').waitFor()
    assert.equal(await option('Project-relative path').count(), 0)
    await option('Home-relative path (~)').click()
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), '~/outside.dir/归档.mp4')
  }
  await link('Workspace root').click()
  await checkMenu(tree.getByText('alias.mp4', { exact: true }), 'Open in default application', { path })
  await page.unroute(apps, unavailable)
  await link('Missing video').click({ button: 'right' })
  const open = option('Open in default application')
  await open.waitFor()
  assert.equal(await open.isEnabled(), false)
  assert.equal(await option('Open in sidebar').isEnabled(), false)
  await page.keyboard.press('Escape')
  await menu.waitFor({ state: 'hidden' })
  console.log('通过聊天、无法预览标题和内外目录文件树的跨目录符号链接菜单检查。')

  // 先让关联查询完成，再验证已缓存的菜单。切换页面后也可能直接复用上次的空列表。
  const exe = join(external, 'DSH Desktop.ExE')
  const unknown = join(external, 'example.unknown')
  const editor = { id: 'fixture.editor', name: 'Hex Editor', icon: null, default: false }
  let unknownResponse
  const associations = route => {
    const { rpcId, payload } = route.request().postDataJSON()
    const { path } = payload.args.request
    if (path !== exe && path !== unknown) return route.fallback()
    if (path === unknown) unknownResponse = route.request().response()
    return route.fulfill({ json: { type: 'server-response', rpcId, result: { ok: true, value: path === exe ? [editor] : [] } } })
  }
  await page.route(apps, associations)
  const program = link('Desktop program')
  const file = link('Unknown file')
  await file.click({ button: 'right' })
  await option('Open in default application').waitFor()
  assert.equal(await option('Refresh file associations').count(), 0)
  await page.keyboard.press('Escape')
  await menu.waitFor({ state: 'hidden' })
  await program.click()
  await page.locator('[data-textpreview-path]:visible').filter({ hasText: 'DSH Desktop.ExE' }).waitFor()
  await page.locator('[data-open-path-more]:visible').first().click()
  await option('Hex Editor').waitFor()
  await option('Run').waitFor()
  await Promise.all([page.waitForResponse(rpc), option('Hex Editor').click()])
  assert.deepEqual(launches.at(-1), { path: exe, application: editor.id })
  await menu.waitFor({ state: 'hidden' })
  await Promise.all([page.waitForResponse(rpc), page.locator('[data-open-path-open][aria-label="Run"]:visible').first().click()])
  assert.deepEqual(launches.at(-1), { path: exe })
  await checkMenu(program, 'Run', { path: exe })
  await tab.click({ button: 'right' })
  await Promise.all([page.waitForResponse(rpc), option('Run').click()])
  assert.deepEqual(launches.at(-1), { path: exe })
  await menu.waitFor({ state: 'hidden' })
  await tab.click({ button: 'middle' })
  if (unknownResponse) await (await unknownResponse).finished()
  await checkMenu(file, 'Open in default application', { path: unknown })
  await page.unroute(apps, associations)
  console.log('通过无关联文件、EXE 运行、预览和指定应用打开检查。')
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
  const tab = page.locator('[data-dockkit-tab][aria-selected="true"]:visible').filter({ hasText: 'test.zip' })
  const icon = 'data:image/svg+xml;base64,' + Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"/>').toString('base64')
  let calls = 0
  const route = '**/api/desktopFiles/applications'
  const archive = request => request.url().endsWith('/api/desktopFiles/applications')
    && request.postDataJSON().payload.args.request.path.endsWith('/test.zip')
  let held = Promise.withResolvers()
  const query = async request => {
    if (!archive(request.request())) return request.fallback()
    const { rpcId } = request.request().postDataJSON()
    calls++
    // 直到原生菜单和预览按钮都能操作后才返回，避免用机器速度决定是否通过。
    const name = await held.promise
    if (!name) return request.abort()
    return request.fulfill({ json: { type: 'server-response', rpcId, result: { ok: true, value: [
      { id: 'fixture.' + name, name, default: true, icon: name === 'New Viewer' ? icon : null },
    ] } } })
  }
  await page.route(route, query)
  await link.click({ button: 'right' })
  const menu = page.getByRole('menu')
  const fallback = menu.getByText('Open in default application', { exact: true })
  await fallback.waitFor()
  assert.equal(await menu.getByText('Install as plugin', { exact: true }).count(), 0)
  assert.equal(await fallback.isEnabled(), true)
  await page.keyboard.press('Escape')
  await link.click()
  await page.locator('[data-textpreview-path]:visible').filter({ hasText: 'test.zip' }).waitFor()
  // 首次查询还未完成。标签和预览必须复用聊天右键已发出的请求。
  await tab.click({ button: 'right' })
  await fallback.waitFor()
  assert.equal(calls, 1, '文件标签不应另查正在加载的关联')
  await page.keyboard.press('Escape')
  const more = page.locator('[data-open-path-more]:visible').first()
  await more.click()
  await menu.getByText('Show file location', { exact: true }).waitFor()
  held.resolve('Archive Viewer')
  await menu.getByText(/Archive Viewer/).first().waitFor()
  await page.keyboard.press('Escape')
  await link.click({ button: 'right' })
  await menu.getByText(/Archive Viewer/).first().waitFor()
  await page.keyboard.press('Escape')
  assert.equal(calls, 1)

  // 重新载入后暂不返回新结果。此时能显示上次的应用才说明缓存跨页面生效。
  held = Promise.withResolvers()
  async function reopen() {
    await page.reload()
    await page.getByRole('tree').locator('[data-row-key^="session:"]').first().click()
    await link.click()
  }
  await reopen()
  await more.click()
  await menu.getByText(/Archive Viewer/).first().waitFor()
  await page.keyboard.press('Escape')
  await tab.click({ button: 'right' })
  await menu.getByText('Open in Archive Viewer', { exact: true }).waitFor()
  assert.equal(calls, 1, '文件标签应复用跨页面缓存')
  await page.keyboard.press('Escape')
  await link.click({ button: 'right' })
  await menu.getByText(/Archive Viewer/).first().waitFor()
  assert.equal(calls, 1)
  assert.equal(await menu.getByText('Refresh file associations', { exact: true }).count(), 0)
  await page.keyboard.press('Escape')

  // 只推进本次页面的日期，不触发 DSH 的定时器。到期时由展开打开方式列表触发后台查询。
  const originalNow = await page.evaluateHandle(() => Date.now)
  const advance = days => originalNow.evaluate((now, days) => { Date.now = () => now() + days * 24 * 60 * 60 * 1000 }, days)
  await advance(1)
  await Promise.all([page.waitForRequest(archive), more.click()])
  await menu.getByText(/Archive Viewer/).first().waitFor()
  held.resolve('Zip Browser')
  await page.locator('[data-open-path-open][aria-label="Open in Zip Browser"]:visible').first().waitFor()
  await menu.getByText(/Zip Browser/).first().waitFor()
  await page.keyboard.press('Escape')
  assert.equal(calls, 2)

  // 过期查询期间及失败后仍能选原来的应用。
  held = Promise.withResolvers()
  await advance(2)
  await Promise.all([page.waitForRequest(archive), more.click()])
  await menu.getByText(/Zip Browser/).first().waitFor()
  const failed = page.waitForEvent('requestfailed', archive)
  held.resolve(null)
  await failed
  await page.keyboard.press('Escape')
  await more.click()
  await menu.getByText(/Zip Browser/).first().waitFor()
  await page.keyboard.press('Escape')
  assert.equal(calls, 3)
  // 下一次到期由右键触发。旧菜单保持可用，收到新列表后无需重新打开菜单。
  held = Promise.withResolvers()
  await advance(3)
  await Promise.all([page.waitForRequest(archive), link.click({ button: 'right' })])
  await menu.getByText(/Zip Browser/).first().waitFor()
  held.resolve('Archive Manager')
  await menu.getByText(/Archive Manager/).first().waitFor()
  await page.keyboard.press('Escape')
  assert.equal(calls, 4)

  // 标签继承的菜单也应原地替换名称、图标和执行目标，保留本次右击的文件。
  held = Promise.withResolvers()
  await advance(4)
  const [refresh] = await Promise.all([page.waitForRequest(archive), tab.click({ button: 'right' })])
  await menu.getByText('Open in Archive Manager', { exact: true }).waitFor()
  held.resolve('New Viewer')
  const updated = menu.getByRole('menuitem', { name: 'Open in New Viewer', exact: true })
  await updated.waitFor()
  assert.equal(await updated.locator('img').getAttribute('src'), icon)
  const rpc = '**/api/desktopFiles/open'
  await page.route(rpc, route => route.fulfill({ json: {
    type: 'server-response', rpcId: route.request().postDataJSON().rpcId, result: { ok: true, value: { opened: true } },
  } }), { times: 1 })
  const [launch] = await Promise.all([page.waitForRequest(rpc), updated.click()])
  assert.deepEqual(launch.postDataJSON().payload.args.request, {
    path: refresh.postDataJSON().payload.args.request.path, application: 'fixture.New Viewer',
  })
  assert.equal(calls, 5)
  await originalNow.evaluate(now => { Date.now = now })
  await originalNow.dispose()

  // 同站点换 Host 后应单独查询，返回原 Host 仍能复用原来的列表。
  const host = '**/api/present.host'
  const other = request => request.fulfill({ json: { name: 'other', available: true, fileManager: 'directory' } })
  await page.route(host, other)
  held = Promise.withResolvers()
  await Promise.all([page.waitForRequest(archive), reopen()])
  await more.click()
  assert.equal(await menu.getByText(/New Viewer/).count(), 0)
  held.resolve('Other Viewer')
  await menu.getByText(/Other Viewer/).first().waitFor()
  await page.keyboard.press('Escape')
  // 同一个 EXE 在非 Windows 桌面仍走普通文件逻辑。无默认项时不能擅自选中首个候选。
  const program = page.getByText('Desktop program', { exact: true }).first()
  const editor = request => request.fulfill({ json: {
    type: 'server-response', rpcId: request.request().postDataJSON().rpcId,
    result: { ok: true, value: [{ id: 'viewer', name: 'Binary Viewer', icon: null, default: false }] },
  } })
  await page.route(route, editor)
  await program.click()
  await page.locator('[data-textpreview-path]:visible').filter({ hasText: 'DSH Desktop.ExE' }).waitFor()
  await more.click()
  await menu.getByText('Binary Viewer', { exact: true }).waitFor()
  await fallback.waitFor()
  await page.keyboard.press('Escape')
  await program.click({ button: 'right' })
  await fallback.waitFor()
  assert.equal(await fallback.isEnabled(), true)
  assert.equal(await menu.getByText('Run', { exact: true }).count(), 0)
  await page.keyboard.press('Escape')
  await page.unroute(route, editor)
  await page.unroute(host, other)
  await reopen()
  await more.click()
  await menu.getByText(/New Viewer/).first().waitFor()
  await page.keyboard.press('Escape')
  assert.equal(calls, 6)
  await page.unroute(route, query)
  console.log('通过文件标签与预览共享查询、跨页面缓存、主机隔离和过期刷新成功与失败检查。')
}
