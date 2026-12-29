import assert from 'node:assert/strict'
import { cp, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { firefox } from 'playwright-core'
import { checkPathHover } from './file-toolbar-web.mjs'

/** 真实的 README 加上独立的多页文档，不依赖外网和桌面。 */
export async function prepareMarkdown(root, workspace) {
  for (const entry of ['README.md', 'assets', 'manual']) {
    await cp(join(root, entry), join(workspace, entry), { recursive: true })
  }
  await writeFile(join(workspace, 'nested', 'guide #1.md'), [
    '---', 'note: "<img src=invalid>"', '---', '',
    '[Late][ref] [Repeat](#配置-1) [Custom](#custom) [Missing](#missing)', '',
    '[ref]: #%E8%BF%9C%E5%A4%84', '',
    '[Line](../lines.txt#L42) [Home](../README.md) [Folder](../.hidden/docs) [Absent](no-such-file.txt)', '',
    '[Chapter](../manual/安装指南.md#目录) [Quick](#advanced-settings) [Absolute](' + workspace + '/README.md)', '',
    '<p align="center">', '<a href="https://example.org/"><img src="../icon%20file.svg" width="64" title="badge" alt="badge" onload="window.bad=true"></a>',
    '<br><a href="../README.md"><img src="../icon file.svg" alt="linked"></a>', '</p>', '',
    '<div align="center"><img src="missing.png" alt="missing badge"></div>', '',
    '<div align="center"><img src="https://example.invalid/local-test.svg" alt="remote"></div>', '',
    '<svg width="18" height="14"><title>Multi-line</title>', '',
    '<rect width="18" height="14" style="fill:#137a45"/>', '</svg>', '',
    'Inline <svg viewBox="0 0 32 12" width="32" height="12" onload="window.bad=true"><title>Gradient</title>',
    '<defs><linearGradient id="paint"><stop stop-color="red"/><stop offset="1" stop-color="blue"/></linearGradient></defs>',
    '<rect width="32" height="12" fill="url(#paint)"/><text x="1" y="10">A</text>',
    '<image href="https://example.invalid/forbidden.svg"/><script>window.bad=true</script></svg> text', '',
    '`<img src="code.svg">`', '', '\\<img src="escaped.svg">', '',
    '```html', '<img src="sample.svg">', '```', '',
    '| One | Two |', '| --- | --- |', '| **test**<br>after | $a+b$ |', '',
    '![Native](../icon%20file.svg)', '',
    '[Illustration][image] ![Referenced][image]', '', '[image]: ../icon%20file.svg#section', '',
    '<a href="javascript:bad()"><img src="../icon file.svg" alt="inert"></a>', '',
    '## Advanced *Settings*', '', '## 配置', '', 'one', '', 'filler\n\n'.repeat(50), '## 配置', '', 'two',
    '', 'filler\n\n'.repeat(50), '<a id="custom"></a>', '', '## Named target',
    '', 'after target\n\n'.repeat(40), '\n'.repeat(5001), '## 远处', '', 'Last page[^1]', '', '[^1]: Footnote', '', 'filler\n\n'.repeat(45),
  ].join('\n'))
}

export async function checkMarkdown(page, full = false) {
  const chat = page.locator('[data-chat-flow]:visible')
  const open = label => chat.getByText(label, { exact: true }).first().click()
  const doc = page.locator('[data-document-markdown]:visible')
  const link = text => doc.getByRole('button', { name: text, exact: true })
  const tabs = page.locator('[data-dockkit-tab]:visible')
  const image = alt => doc.locator('img[alt="' + alt + '"]')
  const dimensions = el => el.evaluate(async node => {
    await node.decode()
    return [node.naturalWidth, node.width, node.height]
  })
  const landing = async (fragment, heading) => {
    await page.locator('[data-textpreview-mark="' + fragment + '"]:visible').waitFor()
    const offset = await heading.evaluate(el => el.getBoundingClientRect().top -
      el.closest('[data-textpreview-body]').getBoundingClientRect().top)
    assert.ok(Math.abs(offset) < 2, fragment + ' offset ' + offset)
  }

  await open('Preview README')
  assert.deepEqual((await dimensions(doc.locator('h1 img'))).slice(1), [30, 30])
  assert.ok(await link('安装与使用').evaluate(el => getComputedStyle(el).color !== getComputedStyle(el.parentNode).color))
  await link('安装与使用').click()
  await doc.getByRole('heading', { name: '文件增强安装指南', exact: true }).waitFor()
  const requests = []
  const collect = request => requests.push(new URL(request.url()))
  page.on('request', collect)
  const remote = 'https://example.invalid/local-test.svg'
  const badge = route => route.fulfill({ contentType: 'image/svg+xml',
    body: '<svg xmlns="http://www.w3.org/2000/svg" width="23" height="15"/>' })
  await page.route(remote, badge)
  await open('Preview guide')
  await link('Repeat').waitFor()
  assert.deepEqual(await dimensions(image('badge')), [32, 64, 20])
  assert.equal(await image('badge').evaluate(el => getComputedStyle(el.closest('p')).textAlign), 'center')
  assert.equal(await image('badge').evaluate(el => el.closest('a').href), 'https://example.org/')
  assert.equal(await image('linked').evaluate(el => el.closest('p').querySelectorAll('br').length), 1)
  assert.deepEqual(await dimensions(image('Gradient')), [32, 32, 12])
  assert.deepEqual(await dimensions(image('Multi-line')), [18, 18, 14])
  assert.deepEqual(await image('Multi-line').evaluate(node => {
    const canvas = document.createElement('canvas').getContext('2d')
    canvas.drawImage(node, 0, 0)
    return [...canvas.getImageData(1, 1, 1, 1).data]
  }), [19, 122, 69, 255])
  assert.deepEqual(await dimensions(image('remote')), [23, 23, 15])
  assert.equal(await image('remote').evaluate(el => getComputedStyle(el.closest('p')).textAlign), 'center')
  assert.equal(await image('inert').evaluate(el => !!el.closest('a,button')), false)
  assert.equal(await page.evaluate(() => window.bad), undefined)
  assert.deepEqual(await dimensions(image('Native')), [32, 32, 10])
  assert.deepEqual(await dimensions(image('Referenced')), [32, 32, 10])
  await doc.getByText('missing badge', { exact: true }).waitFor()
  assert.ok((await doc.innerText()).includes('<img src="code.svg">'))
  await doc.locator('table .katex').first().waitFor()
  assert.equal(await doc.locator('tbody tr').count(), 1)
  assert.equal(await doc.locator('td').first().innerText(), 'test\nafter')
  assert.equal(await doc.locator('img').count(), 8)
  assert.equal(await doc.getByText('远处', { exact: true }).count(), 0)
  const url = page.url()
  await link('Repeat').click()
  await landing('配置-1', doc.getByRole('heading', { name: '配置', exact: true }).last())
  assert.equal(page.url(), url)
  if (full) {
    await link('Quick').click()
    await landing('advanced-settings', doc.getByRole('heading', { name: 'Advanced Settings' }))
    await link('Custom').click()
    await landing('custom', doc.getByText('Named target', { exact: true }))
    const count = await tabs.count()
    await link('Chapter').click()
    await landing('目录', doc.getByRole('heading', { name: '目录', exact: true }))
    assert.equal(await tabs.count(), count)
    const manual = tabs.filter({ hasText: '安装指南.md' })
    const pageTop = () => doc.evaluate(el => el.closest('[data-textpreview-body]').scrollTop)
    await doc.evaluate(el => { el.closest('[data-textpreview-body]').scrollTop = 0 })
    await page.waitForFunction(() => !document.querySelector('[data-textpreview-body] [data-textpreview-mark]'))
    await tabs.filter({ hasText: 'guide #1.md' }).click()
    await manual.click()
    await doc.getByRole('heading', { name: '文件增强安装指南', exact: true }).waitFor()
    assert.equal(await pageTop(), 0)
    await open('Preview guide')
    await link('Line').click({ button: 'right' })
    await page.getByRole('menu').getByText('Copy full path', { exact: true }).waitFor()
    await page.keyboard.press('Escape')
    await link('Line').click({ button: 'middle' })
    assert.equal(await tabs.count(), count + 1)
    await link('Line').waitFor()
    await link('Line').press('Enter')
    await page.locator('[data-textpreview-target="42"]:visible').waitFor()
    await open('Preview guide')
    // 第二页还在途中时改点当前页的链接。旧响应抵达后不能抢走新的定位。
    const held = Promise.withResolvers()
    await page.route('**/api/workspaceFiles/read', async route => {
      await held.promise
      await route.continue()
    }, { times: 1 })
    try {
      await Promise.all([page.waitForRequest('**/api/workspaceFiles/read'), link('Late').click()])
      await link('Repeat').click()
      await landing('配置-1', doc.getByRole('heading', { name: '配置', exact: true }).last())
    } finally {
      held.resolve()
    }
    await doc.getByText('远处', { exact: true }).waitFor()
    await landing('配置-1', doc.getByRole('heading', { name: '配置', exact: true }).last())
    await link('Late').click()
    await landing('远处', doc.getByText('远处', { exact: true }))
    await doc.getByText('Footnote', { exact: false }).first().waitFor()
    await link('Missing').click()
    await page.getByText('Anchor not found in this document', { exact: true }).first().waitFor()
    assert.ok(await pageTop() < 2)
    await link('Folder').click()
    await page.locator('[data-files-page]:visible').getByText('inside.txt', { exact: true }).waitFor()
    await open('Preview guide')
    await link('Absent').click()
    await page.locator('[data-textpreview-failed]:visible').first().waitFor()
    await open('Preview guide')
    await link('Absolute').click()
    await doc.locator('h1 img').waitFor()
    await open('Preview guide')
    await image('linked').click()
    await doc.locator('h1 img').waitFor()
  }
  page.off('request', collect)
  await page.unroute(remote, badge)
  assert.deepEqual(requests.filter(url => /forbidden|escaped\.svg|sample\.svg|code\.svg|dsh-md-/.test(url.href)), [])
  console.log('通过 Markdown 链接、图片和定位检查', full ? '含长文档分页' : '')
}

/** 复用测试 Host 上已经生成的会话。另一个浏览器有独立的侧栏布局和连接。 */
export async function checkFirefoxMarkdown(url, runtime) {
  const browser = await firefox.launch({ executablePath: process.env.FIREFOX_BIN, env: { ...process.env, TMPDIR: runtime } })
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 950 }, locale: 'en-US' })
    page.setDefaultTimeout(14000)
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    await page.route('**/*', route => new URL(route.request().url()).origin === new URL(url).origin ? route.continue() : route.abort())
    await page.goto(url)
    await page.getByRole('tree').locator('[data-row-key^="session:"]').filter({ hasText: 'Navigate to' }).first().click()
    await checkMarkdown(page, true)
    await checkPathHover(page.locator('[data-textpreview-path]:visible').first())
    await page.keyboard.press('Escape')
    await page.locator('[data-chat-flow]:visible').getByText('External folder', { exact: true }).first().click()
    await checkPathHover(page.locator('[data-files-page]:visible [data-folder-action="address"]'))
    assert.deepEqual(errors, [])
    console.log('通过 Firefox', browser.version(), 'Markdown 预览和路径浮层验收。')
  } finally {
    await browser.close()
  }
}
