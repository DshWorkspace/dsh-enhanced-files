import assert from 'node:assert/strict'
import { execFile, spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdir, mkdtemp, readFile, rm, unlink, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { delimiter, dirname, join, relative, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { setTimeout } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { chromium, firefox } from 'playwright-core'
import pkg from '../package.json' with { type: 'json' }
import { checkQuick, checkCrossSession, checkQuickSource } from './quick-web.mjs'
import { checkPicker, checkPickerSource, checkNativePicker } from './picker-web.mjs'
import { checkSidebarMarks } from './sidebar-workspaces-web.mjs'
import { checkCodeActions } from './vscode-web.mjs'
import { checkMultiselect } from './multiselect-web.mjs'
import { checkView } from './view-web.mjs'
import { checkTemporaryPreview } from './preview-web.mjs'
import { checkHistory } from './history-web.mjs'
import { checkTabManagement } from './tab-web.mjs'
import { checkFileToolbar } from './file-toolbar-web.mjs'
import { checkFileMode } from './file-mode-web.mjs'
import { checkMenus } from './menu-web.mjs'
import { checkTerminalMenu, observeTerminalInput } from './terminal-web.mjs'
import { checkLabelUpdates } from './labels-web.mjs'
import { prepareFiles, fileLinks, checkDirectories, checkPreview, checkApplications } from './files-web.mjs'
import { startCodexFixture, verifyCodexTurnChanges } from './codex-fixture.mjs'
import { prepareReinstall, checkPluginInstall } from './plugin-install-web.mjs'
import { prepareMarkdown, checkMarkdown, checkFirefoxMarkdown } from './markdown-web.mjs'

const root = fileURLToPath(new URL('..', import.meta.url))
const runtime = join(root, '.runtime')
const command = promisify(execFile)
const dsh = process.env.DSH_BIN ?? 'dsh'
const chromiumPath = process.env.CHROMIUM_BIN
const codexPack = process.env.CODEX_PACK
const terminalPack = process.env.GLOBAL_TERMINAL_PACK
const pickerOnly = process.env.PICKER_ONLY === '1'
const fileModeOnly = process.env.FILE_MODE_ONLY === '1'
const pack = resolve(process.argv[2] ?? join(root, 'artifacts', `${pkg.name}-${pkg.version}.tgz`))
await mkdir(runtime, { recursive: true })
const home = await mkdtemp(join(runtime, 'web-'))
const external = join(home, 'outside.dir')
const alpha = join(home, 'alpha')
const beta = join(home, 'beta')
const betaWorkspace = join(beta, 'nested')
const textFile = join(alpha, 'lines.txt')
const changedFile = join(alpha, 'changes.txt')
const secondChangedFile = join(alpha, 'nested', 'name with spaces.txt')
const wslPath = '/mnt/c/Fixture Drive/report.txt'
const plainWslPath = '/mnt/d/report.txt'
const logs = []
const pageErrors = []
const git = (...args) => command('git', args, { cwd: alpha, env: { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' } })

async function seedWorkspaces() {
  await mkdir(alpha)
  await writeFile(textFile, Array.from({ length: 70 }, (_, index) => `Fixture line ${index + 1}`).join('\n') + '\n')
  await writeFile(changedFile, 'Before the change\n')
  await mkdir(join(alpha, 'nested'))
  await writeFile(join(alpha, 'nested', 'linked.txt'), 'Before the worktree change\n')
  await writeFile(secondChangedFile, 'Before the second change\n')
  await git('init', '--initial-branch=main')
  await git('add', 'lines.txt', 'changes.txt', 'nested/linked.txt', 'nested/name with spaces.txt')
  await git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-m', 'Fixture')
  // Forge 的本地分支审阅从默认分支的合并基点计算差异。只用本机引用，无需 fetch。
  await git('remote', 'add', 'origin', alpha)
  await git('update-ref', 'refs/remotes/origin/main', 'HEAD')
  await git('symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main')
  await git('worktree', 'add', '-b', 'beta', beta)
  await writeFile(join(betaWorkspace, 'linked.txt'), 'After the worktree change\n')
  await writeFile(join(betaWorkspace, '.beta.txt'), 'hidden in the second workspace')
  const now = new Date().toISOString()
  const workspaces = Object.fromEntries([
    ['Alpha', alpha], ['Beta', betaWorkspace], ['Windows paths', '/mnt/c/Fixture Drive'],
  ].map(([title, path]) => [randomUUID(), { path, title, sessionIds: [], createdAt: now, updatedAt: now }]))
  const workspaceIds = Object.keys(workspaces)
  await mkdir(join(home, 'storages'))
  await writeFile(join(home, 'storages', 'workspace.json'), JSON.stringify({
    unit: { name: 'workspace', version: 2 },
    global: { initialized: true, workspaceIds, archivedSessionIds: [], pinnedSessionIds: [], defaultWorkspaceId: workspaceIds[0] },
    tables: { workspaces },
  }))
}

/** 在隔离的 Web profile 中用同一个本地模型夹具生成真实的 DSH 工具调用及聊天消息。 */
async function startModel() {
  const server = createServer(async (request, response) => {
    const chunks = []
    for await (const chunk of request) chunks.push(chunk)
    const payload = JSON.parse(Buffer.concat(chunks).toString() || '{}')
    const toolTurn = payload.messages?.some(message => JSON.stringify(message.content).includes('Write a fixture change'))
      && !payload.messages?.some(message => message.content?.some?.(block => block.type === 'tool_result'))
      && payload.tools?.some(tool => tool.name === 'write')
    const text = [
      `Navigate to [${textFile}:42](${textFile}#L42).`,
      `Inline path \`${wslPath}\`.`,
      `Bare path ${plainWslPath}.`,
      `Read [the fixture](${textFile}).`,
      `\`\`\`text\n${wslPath}\n\`\`\``,
      fileLinks(alpha, external),
      `[Beta root](${betaWorkspace})`,
      'Fixture response complete.',
    ].join('\n\n')
    const blocks = toolTurn ? [changedFile, secondChangedFile].map((file, index) => ({
      block: { type: 'tool_use', id: `toolu_fixture_write_${index}`, name: 'write', input: {} },
      delta: { type: 'input_json_delta', partial_json: JSON.stringify({ file_path: file, content: 'After the change\n' }) },
    })) : [{ block: { type: 'text', text: '' }, delta: { type: 'text_delta', text } }]
    const message = { id: `msg_${randomUUID().replaceAll('-', '')}`, model: 'deepseek-v4-flash', usage: { input_tokens: 24, output_tokens: 0 } }
    if (!payload.stream) {
      response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({
        ...message, type: 'message', role: 'assistant', content: [{ type: 'text', text: 'Fixture title' }], stop_reason: 'end_turn',
      }))
      return
    }
    const events = [
      { type: 'message_start', message },
      ...blocks.flatMap(({ block, delta }, index) => [
        { type: 'content_block_start', index, content_block: block },
        { type: 'content_block_delta', index, delta },
        { type: 'content_block_stop', index },
      ]),
      { type: 'message_delta', delta: { stop_reason: toolTurn ? 'tool_use' : 'end_turn' }, usage: { output_tokens: 150 } },
      { type: 'message_stop' },
    ]
    response.writeHead(200, { 'content-type': 'text/event-stream' })
    response.end(events.map(event => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join(''))
  }).listen(0, '127.0.0.1')
  await once(server, 'listening')
  return server
}

function startWeb(environment) {
  const host = spawn(dsh, ['web', '--no-open', '--port', '0'], { cwd: root, env: environment, stdio: ['ignore', 'pipe', 'pipe'] })
  const url = new Promise((accept, reject) => {
    createInterface({ input: host.stdout }).on('line', line => {
      if (line.startsWith('dsh web: ')) accept(line.slice('dsh web: '.length))
      else logs.push(line)
    })
    createInterface({ input: host.stderr }).on('line', line => logs.push(line))
    host.once('error', reject)
    host.once('exit', code => reject(new Error(`DSH 启动失败（${code}）`)))
  })
  return { host, url: Promise.race([url, setTimeout(25_000, undefined, { ref: false }).then(() => { throw new Error('DSH 启动超时') })]) }
}

let model
let codex
let host
let browser
let page
async function runWeb() {
  await seedWorkspaces()
  await prepareFiles(alpha, external)
  await prepareMarkdown(root, alpha)
  await writeFile(join(alpha, 'dsh-demo.tgz'), 'invalid archive')
  await mkdir(join(alpha, 'dsh-folder.tgz'))
  const reinstall = process.env.REINSTALL_PROJECT && await prepareReinstall(process.env.REINSTALL_PROJECT, alpha)
  await mkdir(join(home, 'tmp'))
  process.env.TMPDIR = runtime
  model = await startModel()
  if (codexPack) codex = await startCodexFixture(home, alpha, fileLinks(alpha, external), pickerOnly)
  const environment = {
    ...process.env,
    PATH: `${dirname(dsh)}${delimiter}${process.env.PATH}`,
    DSH_HOME: home, HOME: home, CODEX_HOME: join(home, 'codex'), XDG_DATA_HOME: join(home, '.local'),
    // 测试 Host 的 Web 浏览后端，避免在有桌面的 Linux 上唤起系统选择窗口。
    DISPLAY: '', WAYLAND_DISPLAY: '',
    TMPDIR: join(home, 'tmp'),
    // CLI 初始化和 Web 安装使用同一仓库。跨 Profile 共享硬链接会因 ctime 变化触发 DSH 热重载。
    CI: '1', PNPM_HOME: join(home, 'pnpm'),
    pnpm_config_store_dir: join(runtime, 'pnpm-store'), pnpm_config_package_import_method: 'copy',
    npm_config_cache: join(runtime, 'npm-cache'),
    DEEPSEEK_API_KEY: 'enhanced-files-fixture',
    DEEPSEEK_BASE_URL: `http://127.0.0.1:${model.address().port}`,
    ...(codex && { DSH_CODEX_SOCKET: codex.socketPath }),
    ...(terminalPack && { SHELL: '/bin/zsh', ZDOTDIR: home }),
  }
  const packages = codex ? [pack, resolve(codexPack)] : [pack]
  if (process.env.MOBILE_PACK) packages.push(resolve(process.env.MOBILE_PACK))
  if (terminalPack) packages.push(resolve(terminalPack))
  if (reinstall) packages.push(reinstall.pack)
  if (process.env.LEGACY_PACK) packages.push(resolve(process.env.LEGACY_PACK))
  if (process.env.SEARCH_EVERYWHERE_PACK) packages.push(resolve(process.env.SEARCH_EVERYWHERE_PACK))
  const installed = await command(dsh, ['plugin', '--profile', 'web', 'add', ...packages], {
    // Codex 夹具只回放本地 RPC。明确跳过依赖脚本，pnpm 11 不再因 protobufjs 未获构建授权而中止。
    cwd: root, env: codex ? { ...environment, pnpm_config_ignore_scripts: 'true' } : environment, timeout: 180_000,
  })
  logs.push(installed.stdout, installed.stderr)
  const patches = []
  if (process.env.STATIC_HTML) patches.push('- id: ui-settings\n  config:\n    enabled: false')
  if (terminalPack) {
    const settings = join(home, 'terminal-settings.json')
    await writeFile(settings, '{}')
    await writeFile(join(home, '.zshrc'), 'print -r -- "DGT_PID=$$"\n')
    patches.push('- id: dsh-global-terminal\n  config:\n    settingsPath: ' + JSON.stringify(settings))
  }
  if (patches.length) await writeFile(join(home, 'profiles/web/cordis.patch.yml'), patches.join('\n') + '\n')
  const running = startWeb(environment)
  host = running.host
  const url = await running.url

  const useFirefox = pickerOnly && process.env.FIREFOX_BIN
  browser = await (useFirefox ? firefox : chromium).launch({
    executablePath: useFirefox || chromiumPath, headless: true, env: { ...process.env, TMPDIR: runtime },
  })
  if (!pickerOnly && !fileModeOnly) await checkLabelUpdates(browser)
  const context = await browser.newContext({ viewport: { width: 1440, height: 950 }, locale: 'en-US',
    permissions: useFirefox ? [] : ['clipboard-read', 'clipboard-write'] })
  page = await context.newPage()
  const terminalInput = terminalPack && observeTerminalInput(page)
  page.setDefaultTimeout(14_000)
  page.on('pageerror', error => pageErrors.push(error.message))
  if (process.env.DEBUG_WEB) page.on('pageerror', e => console.error(e.stack))
  if (process.env.DEBUG_WEB) {
    page.on('response', async response => {
      const url = new URL(response.url())
      if (/workspaceFiles|desktopFiles|enhanced-files|present.host/.test(url.pathname)) {
        const sample = url.pathname.endsWith('/applications') ? response.request().postData()?.slice(0,260) : ''
        console.error(url.pathname, response.status(), sample)
      }
    })
  }
  page.on('console', message => {
    if (message.type() === 'error' || message.type() === 'warning') logs.push(message.text())
  })
  const origin = new URL(url).origin
  await page.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort())
  // 无桌面的测试机也要跑文件关联缓存和目录菜单，所有启动请求都在浏览器内截获。
  await page.route('**/open-in-app/apps', route => route.fulfill({ json: { apps: ['explorer', 'vscode'] } }))
  await page.route('**/open-in-app/open', route => route.fulfill({ json: { ok: true } }))
  await page.route('**/api/dsh-enhanced-files/vscode', route => route.fulfill({ status: 204 }))
  await page.route('**/api/present.host', route => route.fulfill({ json: { name: 'fixture', available: true, fileManager: 'explorer' } }))
  await page.route('**/api/desktopFiles/canOpen', route => route.fulfill({ json: {
    type: 'server-response', rpcId: route.request().postDataJSON().rpcId, result: { ok: true, value: true },
  } }))
  await page.goto(url)
  const welcome = page.getByRole('button', { name: 'Continue', exact: true })
  await welcome.click()
  await page.locator('[data-row-key^="workspace:"]').first().waitFor()
  if (codex) {
    const native = new URL(page.url())
    native.searchParams.set('mode', 'dsh')
    const codexUrl = new URL(native)
    codexUrl.searchParams.set('mode', 'codex')
    await page.goto(codexUrl.href)
    const checkCodexFiles = async () => {
      await checkMarkdown(page)
      await checkDirectories(page, alpha, external)
      await checkQuickSource(page, alpha)
      await checkPluginInstall(page, alpha)
    }
    await checkPickerSource(page, home, 'codex', pickerOnly)
    if (!pickerOnly) await verifyCodexTurnChanges(page, codex.literalCode, checkCodexFiles)
    const aggregate = new URL(native)
    aggregate.searchParams.set('mode', 'aggregate')
    // 通过聚合入口自己的当前会话恢复逻辑打开同一条历史。新 Profile 默认会自动建立原生草稿。
    await page.evaluate(() => localStorage.setItem('dsh.aggregate.sessions.current', JSON.stringify({ sessionId: 'codex:codex-path-fixture' })))
    await page.goto(aggregate.href)
    await checkPickerSource(page, home, 'aggregate', pickerOnly)
    if (!pickerOnly) await checkCodexFiles()
    await page.goto(native.href)
    if (!pickerOnly) console.log('通过 dsh-codex 的历史文件变更列表、差异标题、展开更多文件和工作树选择器。')
  }
  const tree = page.getByRole('tree')
  // 初始草稿插入列表后其他工作区会下移，等待它占位再悬停。
  await tree.locator('[data-row-key^="session:"]').first().waitFor()
  if (!fileModeOnly) await checkPicker(page, home, alpha, pickerOnly)
  if (pickerOnly) return
  const alphaRow = tree.getByText('Alpha', { exact: true })
  await tree.getByText('Windows paths', { exact: true }).hover()
  await page.getByText('C:/Fixture Drive', { exact: true }).waitFor()
  await alphaRow.hover()
  await page.getByRole('button', { name: 'New session in Alpha', exact: true }).click()
  const chat = page.locator('[data-chat-flow]:visible')
  const draft = page.locator('[data-slot="main"] [contenteditable="true"]:visible')
  const send = page.getByRole('button', { name: 'Send message', exact: true })
  await draft.click()
  await draft.pressSequentially('Show the path fixtures')
  await send.click()
  await chat.getByText('Fixture response complete.', { exact: true }).waitFor()
  if (fileModeOnly) {
    await checkFileMode(page, alpha, url)
    return checkCodeActions(page, alpha)
  }
  await checkMarkdown(page, true)
  if (process.env.FIREFOX_BIN) await checkFirefoxMarkdown(url, runtime)
  await checkDirectories(page, alpha, external)
  await checkQuick(page, alpha, betaWorkspace)
  await checkSidebarMarks(page, alpha, betaWorkspace)
  await checkTerminalMenu(page, alpha, terminalInput)
  await checkMenus(page, alpha, external)
  await checkFileToolbar(page, home, alpha)
  await checkHistory(page, alpha)
  await checkTabManagement(page, alpha)
  await checkMultiselect(page, alpha)
  await checkView(page, alpha)
  await checkTemporaryPreview(page, alpha)
  // 回到项目后由宿主继续观察目录。没有点击刷新，新增和删除也应反映在树上。
  const watched = join(alpha, 'watch-fixture.txt')
  const observed = page.locator('[data-files-page]:visible').getByText('watch-fixture.txt', { exact: true })
  await writeFile(watched, 'watch')
  await observed.waitFor()
  await unlink(watched)
  await observed.waitFor({ state: 'detached' })
  await checkPreview(page)
  await checkApplications(page)
  await checkFileMode(page, alpha, url)
  await checkCodeActions(page, alpha)
  await checkPluginInstall(page, alpha, reinstall)
  if (process.env.LEGACY_PACK) {
    await chat.getByText('Local folder', { exact: true }).click({ button: 'right' })
    const menu = page.getByRole('menu')
    await menu.getByText('Copy as', { exact: true }).click()
    await menu.getByText('Home-relative path (~)', { exact: true }).waitFor()
    assert.equal(await menu.getByText('Copy simplified path', { exact: true }).count(), 0)
    await menu.getByText('Project-relative path', { exact: true }).click()
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), '.hidden/docs')
    await page.getByRole('button', { name: 'Plugins', exact: true }).click()
    await page.locator('[data-plugin-package="dsh-enhanced-files"]').getByText('Enhanced Files', { exact: true }).click()
    await page.getByText(/Simplify paths controls path display and the home-relative copy option/).waitFor()
    console.log('通过与「简化文件路径」共存和复制简化路径去重检查。')
  } else await checkPathSettings()

  async function checkPathSettings() {
    await chat.getByText('C:/Fixture Drive/report.txt', { exact: true }).waitFor()
    await chat.getByText('Bare path D:/report.txt.', { exact: true }).waitFor()
    await chat.locator('pre').getByText(wslPath, { exact: true }).waitFor()
    await chat.getByText('the fixture', { exact: true }).waitFor()
    const workspaceLocation = `~/${relative(home, alpha)}`
    await chat.getByText('Workspace root', { exact: true }).first().click()
    const filesRoot = page.locator(`[data-files-page] [data-path-label][title="${workspaceLocation}"]:visible`)
    await filesRoot.waitFor()
    assert.equal(await filesRoot.textContent(), workspaceLocation)
    await filesRoot.click({ button: 'right' })
    await page.getByRole('menu').getByText('Copy as', { exact: true }).click()
    await page.getByRole('menu').getByText('Home-relative path (~)', { exact: true }).click()
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), workspaceLocation)

    const link = chat.getByRole('button', { name: './lines.txt:42', exact: true })
    await link.click()
    const filePath = page.locator('[data-textpreview-path][title="./lines.txt"]:visible')
    await filePath.waitFor()
    assert.equal(await filePath.textContent(), './lines.txt')
    await page.locator('[data-textpreview-target="42"]').waitFor()
    // 文件预览需要异步识别路径，菜单准备完成前后的悬浮路径也要让出位置。
    await filePath.hover()
    await page.locator('[data-folder-popup]:visible').waitFor()
    await filePath.click({ button: 'right' })
    const fileMenu = page.getByRole('menu')
    await fileMenu.getByText('Copy full path', { exact: true }).waitFor()
    assert.equal(await page.locator('[data-folder-popup]:visible').count(), 0)
    assert.equal(await fileMenu.getByText('Open in sidebar', { exact: true }).count(), 0)
    await page.keyboard.press('Escape')
    await fileMenu.waitFor({ state: 'hidden' })
    await link.click({ button: 'right' })
    await fileMenu.getByText('Open in sidebar', { exact: true }).waitFor()
    await fileMenu.getByText('Copy as', { exact: true }).click()
    await fileMenu.getByText('Project-relative path', { exact: true }).waitFor()
    assert.equal(await fileMenu.getByText('Name', { exact: true }).count(), 0)
    await fileMenu.getByText('Home-relative path (~)', { exact: true }).click()
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), '~/alpha/lines.txt')
    await link.click({ button: 'right' })
    await fileMenu.getByText('Copy as', { exact: true }).click()
    await fileMenu.getByText('Project-relative path', { exact: true }).click()
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), 'lines.txt')
    await link.click({ button: 'right' })
    await page.getByText('Copy full path', { exact: true }).click()
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), textFile)
    const treeFile = page.locator('[data-files-body]:visible').getByText('changes.txt', { exact: true })
    if ((await treeFile.count()) === 0) await page.locator('[data-files-navigator-toggle]:visible').click()
    await treeFile.first().waitFor()
    const preview = page.locator('[data-files-navigator-mode]:visible')
    // 预览旁的工作区导航与目录页共享 FileNavigator，手势只应安装在目录页。
    const nested = preview.getByText('nested', { exact: true })
    await nested.click({ button: 'right' })
    const previewMenu = page.getByRole('menu')
    await previewMenu.getByText('Open folder', { exact: true }).waitFor()
    assert.equal(await previewMenu.getByText('Drill down', { exact: true }).count(), 0)
    await page.keyboard.press('Escape')
    const tabs = page.locator('[data-dockkit-tab]:visible')
    const count = await tabs.count()
    await nested.click({ button: 'middle' })
    assert.equal(await tabs.count(), count)
    const previewToggle = preview.locator('[data-files-show-hidden]')
    assert.equal(await preview.locator('[data-files-level-only]').count(), 0)
    const previewField = await preview.locator('[data-files-search]').locator('..').boundingBox()
    const previewEye = await previewToggle.boundingBox()
    assert.ok(previewEye.x >= previewField.x + previewField.width)
    await previewToggle.click()
    await preview.getByText('.private.txt', { exact: true }).waitFor()
    await preview.locator('[data-files-search-settings-toggle]').click()
    await preview.locator('[data-files-respect-gitignore]').uncheck()
    await page.keyboard.press('Escape')
    console.log('通过 Workspace、聊天路径、行号跳转、Files 和不同路径格式的剪贴板内容。')

    const plugins = page.getByRole('button', { name: 'Plugins', exact: true })
    const openSettings = async () => {
      await plugins.click()
      await page.locator('[data-plugin-package="dsh-enhanced-files"]').getByText('Enhanced Files', { exact: true }).click()
    }
    await openSettings()
    const simplify = page.getByRole('switch', { name: 'Simplify paths', exact: true })
    assert.equal(await simplify.isChecked(), true)
    await simplify.click()
    await page.getByRole('switch', { name: 'Simplify paths', checked: false, exact: true }).waitFor()
    await tree.locator('[data-row-key^="session:"]').first().click()
    await chat.getByRole('button', { name: textFile + ':42', exact: true }).waitFor()
    await chat.getByText('External folder', { exact: true }).click({ button: 'right' })
    await page.getByRole('menu').getByText('Open folder', { exact: true }).waitFor()
    await fileMenu.getByText('Copy as', { exact: true }).click()
    await fileMenu.getByText('Name', { exact: true }).waitFor()
    assert.equal(await fileMenu.getByText('Home-relative path (~)', { exact: true }).count(), 0)
    assert.equal(await fileMenu.getByText('Project-relative path', { exact: true }).count(), 0)
    await fileMenu.getByText('Name', { exact: true }).click()
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), 'outside.dir')
    await openSettings()
    await simplify.click()
    await page.getByRole('switch', { name: 'Simplify paths', checked: true, exact: true }).waitFor()
    const convertWsl = page.getByRole('switch', { name: 'Convert WSL drive paths', exact: true })
    const backslashes = page.getByRole('switch', { name: 'Use backslashes in Windows drive paths', exact: true })
    const copySimplified = page.getByRole('switch', { name: 'Allow copying home-relative paths (~)', exact: true })
    const nativeSwitch = page.getByRole('switch', { name: 'Enable Enhanced Files', exact: true })
    const switchAppearance = element => {
      const { width, height, borderRadius, backgroundColor } = getComputedStyle(element)
      return { width, height, borderRadius, backgroundColor }
    }
    // 新版详情页用文字按钮启停整个插件，组件行在两版中都使用原生 Switch。
    const rowSwitch = page.locator('[data-plugin-row] [role="switch"]:visible').first()
    const appearance = await rowSwitch.evaluate(switchAppearance)
    assert.deepEqual(await convertWsl.evaluate(switchAppearance), appearance)
    assert.deepEqual(await copySimplified.evaluate(switchAppearance), appearance)
    const preferenceLayout = element => {
      const row = element.closest('label')
      const label = row.firstElementChild.firstElementChild
      const range = document.createRange()
      range.selectNodeContents(label)
      const text = range.getBoundingClientRect()
      const control = element.getBoundingClientRect()
      const { right } = element.closest('[data-plugin-config]').getBoundingClientRect()
      return {
        labelBeforeSwitch: text.right < control.left,
        rightAligned: Math.abs(control.right - right) < 1,
        verticallyCentered: Math.abs((text.top + text.bottom - control.top - control.bottom) / 2) <= 2,
        fontSize: getComputedStyle(label.firstElementChild ?? label).fontSize,
      }
    }
    const expectedLayout = { labelBeforeSwitch: true, rightAligned: true, verticallyCentered: true, fontSize: '14px' }
    for (const option of [convertWsl, backslashes, copySimplified]) {
      assert.deepEqual(await option.evaluate(preferenceLayout), expectedLayout)
    }
    const desktopViewport = page.viewportSize()
    await page.setViewportSize({ width: 420, height: desktopViewport.height })
    // 宿主经 ResizeObserver 调整侧栏占宽，等布局提交后再测量文字与开关的实际间距。
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    for (const option of [convertWsl, backslashes, copySimplified]) {
      assert.deepEqual(await option.evaluate(preferenceLayout), expectedLayout)
    }
    await page.setViewportSize(desktopViewport)
    assert.equal(await convertWsl.isChecked(), true)
    assert.equal(await backslashes.isChecked(), false)
    assert.equal(await copySimplified.isChecked(), true)
    await page.getByText('Use backslashes in Windows drive paths', { exact: true }).click()
    await page.getByRole('switch', { name: 'Use backslashes in Windows drive paths', checked: true, exact: true }).waitFor()
    await copySimplified.click()
    await page.getByRole('switch', { name: 'Allow copying home-relative paths (~)', checked: false, exact: true }).waitFor()
    const alphaSession = tree.locator('[data-row-key^="session:"]').first()
    await alphaSession.click()
    await chat.getByText('C:\\Fixture Drive\\report.txt', { exact: true }).waitFor()
    await link.click({ button: 'right' })
    await page.getByText('Copy full path', { exact: true }).waitFor()
    await fileMenu.getByText('Copy as', { exact: true }).click()
    await fileMenu.getByText('Project-relative path', { exact: true }).waitFor()
    assert.equal(await fileMenu.getByText('Home-relative path (~)', { exact: true }).count(), 0)
    await fileMenu.getByText('Project-relative path', { exact: true }).click()
    await openSettings()
    await convertWsl.click()
    await page.getByRole('switch', { name: 'Convert WSL drive paths', checked: false, exact: true }).waitFor()
    await alphaSession.click()
    await chat.getByText('Bare path /mnt/d/report.txt.', { exact: true }).waitFor()
    console.log('通过路径简化开关、子选项及实时更新。')

    await draft.fill('Write a fixture change')
    await send.click()
    await chat.getByText('Fixture response complete.', { exact: true }).nth(1).waitFor()
    const changes = page.locator('[data-changed-files]:visible')
    const checkChanges = async () => {
      // 静态 HTML 和关闭变更卡片由同一个开发者工具开关控制。
      if (process.env.STATIC_HTML) {
        for (const file of [changedFile, secondChangedFile]) {
          assert.equal(await readFile(file, 'utf8'), 'After the change\n')
        }
        assert.equal(await changes.count(), 0)
        return
      }
      await changes.getByText('./changes.txt', { exact: true }).waitFor()
      await changes.getByText('./nested/name with spaces.txt', { exact: true }).waitFor()
    }
    await checkChanges()
    if (!process.env.STATIC_HTML) {
      await changes.getByText('Edited 2 files', { exact: true }).waitFor()
      const reviewChanges = changes.getByRole('button', { name: /\.\/changes\.txt/ }).first()
      await reviewChanges.hover()
      await page.locator('[data-changes-preview-path]').getByText('./changes.txt', { exact: true }).waitFor()
      await reviewChanges.click()
      const review = page.locator('[data-changes-review]:visible')
      await review.locator('[data-path-label][title="./changes.txt"]').waitFor()
      await review.locator('[data-review-file]').click()
      await page.getByRole('menu').getByText('./nested/name with spaces.txt', { exact: true }).click()
      await review.locator('[data-path-label][title="./nested/name with spaces.txt"]').waitFor()
      console.log('通过 File changes 卡片、悬浮预览及审阅面板。')
    }

    await plugins.click()
    // 文件菜单关闭后，管理页应只显示自己的空白安装向导。
    await page.getByRole('button', { name: 'Add plugin', exact: true }).click()
    const dialog = page.locator('[role="dialog"][aria-modal="true"]')
    assert.equal(await dialog.getByRole('textbox', { name: 'Package name or address' }).inputValue(), '')
    assert.equal(await dialog.count(), 1)
    await page.keyboard.press('Escape')
    await dialog.waitFor({ state: 'hidden' })
    const forge = page.getByRole('switch', { name: 'Enable Change requests & worktrees', exact: true })
    // 新版插件列表把启停操作移到了详情页。
    if (!await forge.isVisible()) {
      await page.locator('[data-plugin-package]').getByText('Change requests & worktrees', { exact: true }).click()
    }
    if ((await forge.getAttribute('aria-checked')) !== 'true') await forge.click()
    await page.waitForFunction(() => [...document.querySelectorAll('[role="switch"]')]
      .some(node => node.getAttribute('aria-label') === 'Enable Change requests & worktrees' && node.getAttribute('aria-checked') === 'true'))
    await tree.getByText('Beta', { exact: true }).hover()
    await page.getByRole('button', { name: 'New session in Beta', exact: true }).click()
    await draft.fill('Show the path fixtures in the linked worktree')
    await send.click()
    await chat.getByRole('button', { name: `~/${relative(home, textFile)}:42`, exact: true }).waitFor()
    await chat.getByText('Beta root', { exact: true }).click()
    const files = page.locator('[data-files-page]:visible')
    await files.getByText('.beta.txt', { exact: true }).waitFor()
    const eye = files.locator('[data-files-show-hidden]:visible')
    assert.equal(await eye.getAttribute('aria-pressed'), 'true')
    const openSearch = async () => {
      if (!await files.locator('[data-files-search]').isVisible()) await files.locator('[data-files-search-toggle]').click()
    }
    await openSearch()
    await files.locator('[data-files-search-settings-toggle]').click()
    assert.equal(await files.locator('[data-files-respect-gitignore]').isChecked(), true)
    await page.keyboard.press('Escape')
    console.log('通过预览导航、跨工作区显示隐藏项和独立忽略设置检查。')
    const panel = page.locator('[data-session-panel-toggle]:visible')
    if ((await panel.getAttribute('aria-expanded')) !== 'true') await panel.click()
    await page.locator('[data-session-panel]:visible').waitFor()
    const checkout = page.locator('[data-forge-checkout]:not([data-failed]):visible')
    await page.locator('[data-session-panel-project]:visible').getByText('nested', { exact: true }).hover()
    await page.getByRole('tooltip').filter({ hasText: `~/${relative(home, betaWorkspace)}` }).waitFor()
    await checkout.getByText('beta', { exact: true }).hover()
    await page.getByRole('tooltip').getByText(`Worktree: ~/${relative(home, beta)}`, { exact: true }).waitFor()
    await page.locator('[data-forge-local]:visible button[data-row-part="body"]').click()
    const forgeFile = page.locator('[data-forge-diff-file="nested/linked.txt"] [data-forge-file-label]')
    await forgeFile.hover()
    await page.getByRole('tooltip').getByText('nested/linked.txt', { exact: true }).waitFor()
    console.log('通过真实 Git Worktree 的路径标签和双会话上下文。')

    await page.reload()
    await checkCrossSession(page, alpha, betaWorkspace)
    await alphaSession.click()
    await checkChanges()
    // 停用后独立目录也由原生文件页绘制，须继续检查最初的工作区标签。
    const filesId = await page.getByRole('tab').filter({ hasText: /^Files$/ }).getAttribute('data-dockkit-tab')
    const filesTab = page.locator('[data-dockkit-tab="' + filesId + '"]:visible')
    await filesTab.click()
    await files.getByText('.private.txt', { exact: true }).waitFor()
    assert.equal(await eye.getAttribute('aria-pressed'), 'true')
    await openSettings()
    await page.getByRole('switch', { name: 'Convert WSL drive paths', checked: false, exact: true }).waitFor()
    assert.equal(await backslashes.isChecked(), true)
    assert.equal(await copySimplified.isChecked(), false)
    await nativeSwitch.click()
    await page.getByRole('switch', { name: 'Enable Enhanced Files', checked: false, exact: true }).waitFor()
    await alphaSession.click()
    await checkNativePicker(page)
    await chat.getByRole('button', { name: `${textFile}:42`, exact: true }).nth(1).waitFor()
    await chat.getByText('Preview README', { exact: true }).first().click()
    const readme = page.locator('[data-document-markdown]:visible')
    await readme.locator('h1').filter({ hasText: '<img src=' }).waitFor()
    assert.equal(await readme.getByRole('button', { name: '安装与使用' }).count(), 0)
    await filesTab.click()
    await files.getByText('changes.txt', { exact: true }).waitFor()
    await openSearch()
    const original = files.locator('[data-files-navigator] [data-files-show-hidden]:visible')
    assert.equal(await original.getAttribute('aria-pressed'), 'false')
    await files.locator('[data-files-search-settings-toggle]').click()
    assert.equal(await files.locator('[data-files-respect-gitignore]').isChecked(), false)
    await page.keyboard.press('Escape')
    assert.equal(await files.getByText('.private.txt', { exact: true }).count(), 0)
    await original.click()
    await files.getByText('.private.txt', { exact: true }).waitFor()
    console.log('通过配置持久化和停用后的原始路径恢复。')
  }
}

try {
  await runWeb()
  assert.deepEqual(pageErrors, [])
  assert.deepEqual(logs.filter(message => message.includes('slot entry crashed')), [])
} catch (error) {
  if (process.env.DEBUG_WEB) {
    if (page) {
      console.error((await page.locator('body').innerText()).slice(-1800))
      console.error(await page.evaluate(() => ({
        rows: [...document.querySelectorAll('[data-row-key]')].map(el => [el.dataset.rowKey, el.getAttribute('aria-expanded'), el.textContent.slice(0, 36)]),
        paths: [...document.querySelectorAll('[class*="hoverPath"]')].map(node => node.outerHTML),
        pluginEntries: window.__DSH_BOOT__?.entries?.filter(row => JSON.stringify(row).includes('enhanced-files')),
      })))
    }
    console.error(logs.slice(-24).join('\n'))
  }
  throw error
} finally {
  await browser?.close()
  if (host && host.exitCode === null && host.signalCode === null) {
    const exited = once(host, 'close')
    host.kill()
    await exited
  }
  model?.close()
  await codex?.close()
  await rm(home, { recursive: true, force: true })
}
