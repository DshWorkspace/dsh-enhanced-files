import assert from 'node:assert/strict'
import { readFile, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

/** 在独立手机浏览器中使用真正的 dsh-mobile。只模拟 WebView 另一端，保存接收原始字节，分享走取消分支。 */
async function checkMobile(page, bytes, url) {
  const phone = await page.context().browser().newPage({
    viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, locale: 'en-US',
    userAgent: 'Mozilla/5.0 (Linux; Android 16; Mobile) AppleWebKit/537.36 Chrome/133.0.0.0 Mobile Safari/537.36',
  })
  const errors = []
  phone.setDefaultTimeout(12000)
  phone.on('pageerror', error => errors.push(error.message))
  phone.on('download', file => errors.push(file.suggestedFilename()))
  try {
    await phone.addInitScript(() => {
      const port = window.dshFileTransfer = new EventTarget()
      window.transfers = []
      port.postMessage = data => {
        if (typeof data === 'string') window.transfers.push(JSON.parse(data))
        const request = window.transfers.at(-1)
        if (data instanceof ArrayBuffer) request.bytes = [...new Uint8Array(data)]
        const state = request.action === 'share' ? 'cancelled' : request.bytes ? 'done' : 'ready'
        port.dispatchEvent(new MessageEvent('message', { data: JSON.stringify({ id: request.id, state }) }))
      }
    })
    await phone.goto(url)
    const expand = phone.locator('[data-sidebar-right-expand]:visible').first()
    const welcome = phone.getByRole('button', { name: 'Continue', exact: true })
    await welcome.or(expand).first().waitFor()
    if (await welcome.isVisible()) await welcome.click()
    await expand.click()
    await phone.getByText('Workspace files', { exact: true }).first().click()
    await phone.locator('[data-files-page]:visible').getByText('sample.apk', { exact: true }).tap()
    const title = phone.locator('[data-textpreview-path]:visible').locator('..')
    await title.getByRole('button', { name: 'More actions' }).tap()
    await phone.getByRole('menuitem', { name: 'Share', exact: true }).tap()
    await phone.waitForFunction(() => window.transfers.length === 1)
    await phone.locator('[data-textpreview-body]:visible').getByRole('button', { name: 'Download to this device' }).tap()
    await phone.waitForFunction(() => window.transfers.at(-1)?.bytes)
    const transfers = await phone.evaluate(() => window.transfers)
    assert.deepEqual(transfers.map(item => item.action), ['share', 'save'])
    assert.equal(transfers[0].name, 'sample.apk')
    assert.deepEqual(transfers[1].bytes, [...bytes])
    assert.deepEqual(errors, [])
    console.log('通过窄屏 Android 模拟客户端与 dsh-mobile 的分享取消及原文件保存。')
  } catch (error) {
    if (process.env.DEBUG_WEB) {
      console.error('手机视口', errors, (await phone.locator('body').innerText()).slice(-850))
      console.error(await phone.locator('button:visible').evaluateAll(nodes => nodes.map(node => node.ariaLabel || node.textContent).slice(0, 32)))
    }
    throw error
  } finally { await phone.close() }
}

// 仅在本次刷新中为隔离 Profile 挂接可选服务。真实插件仍由 DSH 装载，分享时必须通过传入的 read 读取。
function mobileFixture() {
  const loader = window.__ModuleLoader__
  const load = loader.load
  loader.load = entry => {
    if (entry.id !== 'dsh-enhanced-files') return load(entry)
    loader.load = load
    load({ ...entry, factory(require) {
      const plugin = entry.factory(require)
      return { ...plugin, apply(ctx, config) {
        window.attachMobile = () => ctx.provide('mobileFiles', {
          async share(source) {
            const blob = await source.read(new AbortController().signal)
            window.sharedFile = {
              path: new URL(source.url).searchParams.get('path'), name: source.name, type: source.mediaType,
              bytes: [...new Uint8Array(await blob.arrayBuffer())],
            }
          },
        })
        return plugin.apply(ctx, config)
      } }
    } })
  }
}

/** 选择偏好后重载同一客户端，核对文件操作实际使用的原始字节和主机请求。 */
export async function checkFileMode(page, workspace, url) {
  const path = join(workspace, 'sample.apk')
  const bytes = Buffer.from([80, 75, 3, 4, 0, 255, 9])
  const chat = page.locator('[data-chat-flow]:visible')
  const link = name => chat.getByText(name, { exact: true }).first()
  const session = page.getByRole('tree').locator('[data-row-key^="session:"]').first()
  const files = page.locator('[data-files-page]:visible')
  const row = name => files.getByText(name, { exact: true })
  const menu = page.getByRole('menu')
  const item = name => menu.getByRole('menuitem', { name, exact: true })
  const download = 'Download to this device'
  const host = 'Actions on host'
  const right = { button: 'right' }
  const switchMode = async (from, to) => {
    await page.getByRole('button', { name: 'Plugins', exact: true }).click()
    await page.locator('[data-plugin-package="dsh-enhanced-files"]').getByText('Enhanced Files', { exact: true }).click()
    const modes = page.getByRole('tablist', { name: 'File action mode' })
    await modes.getByRole('tab', { name: from, selected: true }).waitFor()
    await modes.getByRole('tab', { name: to }).click()
    await modes.getByRole('tab', { name: to, selected: true }).waitFor()
    await session.click()
    await link('Workspace root').waitFor()
  }
  const launches = []
  const rpc = '**/api/desktopFiles/open'
  const capture = route => {
    const { rpcId, payload } = route.request().postDataJSON()
    launches.push(payload.args.request)
    return route.fulfill({ json: { type: 'server-response', rpcId, result: { ok: true, value: { opened: true } } } })
  }
  await page.route(rpc, capture)
  const apps = '**/api/desktopFiles/applications'
  const associations = route => {
    const { rpcId, payload } = route.request().postDataJSON()
    if (!payload.args.request.path.endsWith('DSH Desktop.ExE')) return route.fallback()
    const editor = { id: 'fixture.editor', name: 'Hex Editor', icon: null, default: false }
    return route.fulfill({ json: { type: 'server-response', rpcId, result: { ok: true, value: [editor] } } })
  }
  await page.route(apps, associations)
  await writeFile(path, bytes)
  try {
    await switchMode('Auto', 'Remote')
    const batch = await page.evaluate(() => {
      const entry = window.__DSH_BOOT__.batches.find(batch => batch.entries.includes('dsh-enhanced-files'))
      return new URL(entry.url, document.baseURI).href
    })
    await page.route(url => url.href === batch, async route => {
      const response = await route.fetch()
      await route.fulfill({ response, body: '(' + mobileFixture + ')();\n' + await response.text() })
    }, { times: 1 })
    await page.reload()
    await session.click()
    await link('Workspace root').click()
    await row('sample.apk').click(right)
    await item(download).waitFor()
    assert.equal(await menu.getByRole('menuitem').first().textContent(), download)
    assert.equal(await item('Share').count(), 0)
    assert.equal(await item('Show in folder').count(), 0)
    await item('Add to chat').waitFor()
    await item('Copy full path').click()
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), path)
    await row('sample.apk').click()
    const body = page.locator('[data-textpreview-body]:visible')
    const [saved] = await Promise.all([
      page.waitForEvent('download'), body.getByRole('button', { name: download }).click(),
    ])
    assert.equal(saved.suggestedFilename(), 'sample.apk')
    assert.deepEqual(await readFile(await saved.path()), bytes)
    await saved.delete()
    assert.equal(await page.locator('[data-open-target="file"]:visible').count(), 0)

    await link('the fixture').click(right)
    await item('Preview').waitFor()
    assert.equal(await menu.getByRole('menuitem').first().textContent(), 'Preview')
    await item('Preview').click()
    await page.locator('[data-textpreview-path]:visible').filter({ hasText: 'lines.txt' }).waitFor()
    const toolbar = page.locator('[data-textpreview-path]:visible').locator('..')
    await toolbar.getByRole('button', { name: download }).waitFor()
    await toolbar.getByRole('button', { name: 'More actions' }).click()
    await item(host).waitFor()
    await item('Copy full path').click()
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), join(workspace, 'lines.txt'))
    await link('Plugin archive').click(right)
    await item('Install as plugin').waitFor()
    await page.keyboard.press('Escape')
    await link('Missing video').click(right)
    assert.equal(await item(download).isDisabled(), true)
    assert.equal(await item(host).isDisabled(), true)
    await page.keyboard.press('Escape')
    assert.deepEqual(launches, [])

    // 标签复用原文件下载，即使已切换至另一个文档也不能读当前标签。
    const apkTab = page.locator('[data-dockkit-tab]:visible').filter({ hasText: 'sample.apk' })
    await apkTab.click(right)
    await item(host).waitFor()
    const [fromTab] = await Promise.all([page.waitForEvent('download'), item(download).click()])
    assert.deepEqual(await readFile(await fromTab.path()), bytes)
    await fromTab.delete()
    await apkTab.click({ button: 'middle' })

    await link('Workspace root').click()
    await row('nested').click(right)
    await item(host).waitFor()
    assert.equal(await item('Open folder').count(), 0)
    assert.equal(await item('Open in VS Code').count(), 0)
    assert.equal(await item(download).count(), 0)
    await item(host).click()
    await item('Open in VS Code').waitFor()
    assert.equal(await item('Open in').count(), 0, '主机应用不再嵌套子菜单')
    await Promise.all([page.waitForResponse(rpc), item('Open folder').click()])
    assert.deepEqual(launches, [{ path: join(workspace, 'nested') }])
    await link('Desktop program').click(right)
    await item(host).waitFor()
    assert.equal(await item('Run').count(), 0)
    await item(host).click()
    await item('Run').waitFor()
    await Promise.all([page.waitForResponse(rpc), item('Open in Hex Editor').click()])
    assert.deepEqual(launches.at(-1), { path: join(workspace, '..', 'outside.dir', 'DSH Desktop.ExE'), application: 'fixture.editor' })

    // 强制本机应覆盖已接入的移动服务。自动模式则应跟随服务注册和撤销即时切换。
    await switchMode('Remote', 'Auto')
    await link('Workspace root').click()
    const folderAction = files.locator('[data-open-target="directory"]')
    await folderAction.waitFor()
    await page.evaluate(() => { window.detachMobile = window.attachMobile() })
    await folderAction.waitFor({ state: 'hidden' })
    await link('Missing video').click(right)
    await item(download).waitFor()
    assert.equal(await item('Share').count(), 0)
    await page.keyboard.press('Escape')
    await row('sample.apk').click(right)
    await item('Share').click()
    await page.waitForFunction(() => !!window.sharedFile)
    assert.deepEqual(await page.evaluate(() => window.sharedFile), {
      path, name: 'sample.apk', type: 'application/vnd.android.package-archive', bytes: [...bytes],
    })
    await switchMode('Auto', 'Local')
    await link('Desktop program').click(right)
    await item('Run').waitFor()
    assert.equal(await item(host).count(), 0)
    await page.keyboard.press('Escape')
    await switchMode('Local', 'Auto')
    await link('Workspace root').click()
    await row('sample.apk').waitFor()
    await page.evaluate(() => window.detachMobile())
    await folderAction.waitFor()
    if (process.env.MOBILE_PACK) await checkMobile(page, bytes, url)
    console.log('通过文件操作模式切换、APK 下载、授权分享、预览菜单和主机目录操作检查。')
  } finally {
    await page.unroute(rpc, capture)
    await page.unroute(apps, associations)
    await unlink(path)
  }
}
