import assert from 'node:assert/strict'
import { dirname, join } from 'node:path'
import { setPickerEnabled } from './picker-web.mjs'

/** 让已展开的父子层同时受限，检查间距不能撑宽列表，也不能把星标推回名称上。 */
async function checkStarLimit(body, gap) {
  const { overflow, rows } = await body.evaluate((list, gap) => {
    list.style.setProperty('--favorite-star-gap', gap + 'px')
    const rows = Array.from(list.querySelectorAll('[data-row-star]'), star => {
      const row = star.closest('[data-files-entry] > div')
      const label = row.firstElementChild
      const next = row.querySelector('[data-file-details], [data-folder-action="enter"]')
      const { left, right } = star.getBoundingClientRect()
      return {
        left, right, nameEnd: label.lastElementChild.getBoundingClientRect().right,
        limit: next?.getBoundingClientRect().left ?? row.getBoundingClientRect().right,
      }
    })
    const overflow = list.scrollWidth - list.clientWidth
    list.style.removeProperty('--favorite-star-gap')
    return { overflow, rows }
  }, gap)
  assert.equal(overflow, 0, '星标间距不能导致文件列表横向溢出')
  assert.ok(rows.length > 0)
  for (const { left, right, nameEnd, limit } of rows) {
    assert.ok(left >= nameEnd - 1, '星标不能遮挡文件名或图标')
    assert.ok(right <= limit + 1, '星标不能越过行末或遮挡详情、深入按钮')
  }
  assert.ok(Math.abs(rows[0].right - rows[0].limit) <= 1, '空间不足时星标应贴近详情或深入按钮，不能提前截断名称')
}

/** 在标记实际占据的位置操作，确保图标和数字不会截获目录行的点击。 */
export async function checkSidebarMarks(page, alpha, nested) {
  const home = dirname(alpha)
  const beta = dirname(nested)
  const files = page.locator('[data-files-page]:visible')
  const body = files.locator('[data-files-body]')
  const root = path => files.locator(`[data-files-root="${path}"]`).waitFor()
  const row = path => body.locator(`[data-files-entry][data-files-path="${path}"] > div`)
  const mark = path => row(path).locator('[data-folder-workspace]')
  const count = row(beta).locator('[data-folder-workspace-count]')
  async function capture(view) {
    if (process.env.PICKER_CAPTURE) await files.screenshot({
      path: join(dirname(home), 'sidebar-marks-' + view + '.png'), animations: 'disabled',
    })
  }
  await root(alpha)
  // 选择器是独立偏好，停用后仍应能在侧栏按现有工作区翻目录。
  await setPickerEnabled(page, false)
  await root(alpha)
  await files.locator('[data-folder-action="up"]').click()
  await root(home)
  await mark(alpha).waitFor()
  assert.equal(await row(alpha).locator('[data-folder-workspace-count]').count(), 0)
  assert.equal(await count.innerText(), '1')
  assert.equal(await mark(beta).count(), 0)
  await capture('tree')
  await count.click()
  await mark(nested).waitFor()
  await row(beta).locator('button[aria-expanded="true"]').waitFor()
  await mark(nested).click()
  const linked = row(join(nested, 'linked.txt'))
  await linked.waitFor()
  assert.equal(await linked.locator('[data-folder-workspace-count], [data-folder-workspace]').count(), 0)

  // 同一行中键开独立目录，开启详情后仍可使用原来的行尾操作。
  const tabs = page.locator('[data-dockkit-tab]:visible')
  const source = await page.locator('[data-dockkit-tab][aria-selected="true"]:visible').getAttribute('data-dockkit-tab')
  const added = tabs.nth(await tabs.count())
  await count.click({ button: 'middle' })
  await added.click()
  await root(beta)
  await mark(nested).waitFor()
  const file = join(beta, 'lines.txt')
  const starX = async path => (await row(path).locator('[data-row-star]').boundingBox()).x
  const name = text => body.getByText(text, { exact: true })
  const parentX = await starX(nested)
  const longest = await name('changes.txt').boundingBox()
  assert.equal(await starX(file), parentX, '同一父目录的文件与目录共用星标列')
  assert.ok(Math.abs(parentX - longest.x - longest.width - 12) <= 1, '星标点击区默认离同级最长名称 12 px')
  const folderName = await name('nested').boundingBox()
  const starBox = await row(nested).locator('[data-row-star]').boundingBox()
  assert.ok(Math.abs(starBox.y + starBox.height / 2 - folderName.y - folderName.height / 2) <= 1,
    '星标和名称应在同一行')

  // 在另一窗口修改 Profile，保持本窗口的目录和展开状态，直接检查同一行的实际间距。
  const settings = await page.context().newPage()
  settings.setDefaultTimeout(14000)
  const origin = new URL(page.url()).origin
  await settings.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort())
  try {
    const open = async () => {
      await settings.goto(page.url())
      await settings.getByRole('button', { name: 'Plugins', exact: true }).click()
      await settings.locator('[data-plugin-package="dsh-enhanced-files"]').getByText('Enhanced Files', { exact: true }).click()
    }
    const input = settings.getByRole('spinbutton', { name: 'Favorite star spacing' })
    const setGap = async gap => {
      await input.fill(String(gap))
      await input.press('Enter')
      await page.waitForFunction(([path, x]) => {
        const star = document.querySelector(`[data-files-path="${path}"] > div [data-row-star]`)
        return star && Math.abs(star.getBoundingClientRect().x - x) <= 1
      }, [nested, parentX - 12 + gap])
    }
    await open()
    assert.equal(await input.inputValue(), '12')
    await setGap(0)
    await open()
    assert.equal(await input.inputValue(), '0')
    await setGap(24)
    await setGap(12)
  } finally {
    await settings.close()
  }

  // 星标前后的空白仍属于原目录按钮，支持多选和展开。
  const folder = row(nested)
  const saved = await folder.locator('[data-row-star]').getAttribute('aria-pressed')
  const bounds = await folder.boundingBox()
  const position = { x: bounds.width / 2, y: bounds.height / 2 }
  await folder.click({ position, modifiers: ['Control'] })
  await folder.locator('[aria-expanded=false][aria-pressed=true]').waitFor()
  await folder.click({ position: { x: parentX - bounds.x - 4, y: position.y } })
  await linked.waitFor()
  assert.equal(await folder.locator('[data-row-star]').getAttribute('aria-pressed'), saved, '点击间隙不能改变收藏')
  const child = join(nested, 'linked.txt')
  const long = join(nested, 'name with spaces.txt')
  assert.equal(await starX(nested), parentX, '子目录不能撑宽父目录的名称列')
  assert.equal(await starX(child), await starX(long))
  assert.ok(await starX(child) > parentX)
  await checkStarLimit(body, 10000)
  await checkStarLimit(body, Number.MAX_SAFE_INTEGER)
  const viewport = page.viewportSize()
  await page.locator('[data-sidebar-right-mode="fullscreen"]:visible').click()
  await page.setViewportSize({ width: 250, height: 760 })
  await checkStarLimit(body, 100)
  await page.setViewportSize(viewport)
  await page.locator('[data-sidebar-right-mode="push"]:visible').click()
  await body.press('Shift+F10')
  await page.getByRole('menu').getByText('Details', { exact: true }).click()
  await row(nested).locator('[data-file-details]').waitFor()
  await mark(nested).waitFor()
  const columns = path => row(path).locator('[data-file-details] > span:visible')
    .evaluateAll(cells => cells.map(cell => cell.getBoundingClientRect().right))
  const edges = await columns(file)
  assert.ok(edges.length > 0)
  assert.deepEqual(await columns(child), edges, '缩进只影响名称和星标，详情仍跨层对齐')
  assert.equal(await starX(nested), parentX)
  await row(nested).hover()
  assert.deepEqual(await columns(nested), edges, '目录行的深入按钮不能挤动详情列')
  await row(file).hover()
  assert.deepEqual(await columns(file), edges, '悬停显示星标不能挤动详情列')
  await row(nested).hover()
  await capture('details')
  await page.locator('[data-sidebar-right-mode="fullscreen"]:visible').click()
  await page.setViewportSize({ width: 180, height: 760 })
  await checkStarLimit(body, 10000)
  assert.deepEqual(await columns(long), await columns(nested), '极窄时子层缩进不能挤动行尾详情')
  await page.setViewportSize({ width: 340, height: 760 })
  const text = name('name with spaces.txt')
  await text.hover()
  assert.ok(await text.evaluate(el => el.scrollWidth > el.clientWidth), '窄栏应缩略长名称')
  assert.equal(await starX(child), await starX(long))
  assert.deepEqual(await columns(long), await columns(nested))
  await checkStarLimit(body, Number.MAX_SAFE_INTEGER)
  await row(long).locator('[data-row-star]').click()
  await row(long).locator('[data-row-star][aria-pressed=true]').click()
  await capture('compact')
  await page.setViewportSize(viewport)
  await page.locator('[data-sidebar-right-mode="push"]:visible').click()
  await row(nested).locator('[data-folder-action="enter"]').click()
  await root(nested)
  await files.locator('[data-folder-action="back"]').click()
  await root(beta)

  await files.locator('[data-files-search-toggle]').click()
  await files.locator('[data-files-search]').fill('linked.txt')
  await files.locator('[data-files-view="search"]').waitFor()
  await linked.waitFor()
  await mark(nested).waitFor()
  const match = await name('linked.txt').boundingBox()
  assert.ok(Math.abs(await starX(child) - match.x - match.width - 12) <= 1, '搜索结果与可见同级名称保留相同间距')
  await capture('search')
  await page.locator(`[data-dockkit-tab="${source}"]:visible`).click()
  await added.click({ button: 'middle' })
  await root(home)
  await files.locator('[data-folder-action="back"]').click()
  await root(alpha)
  await setPickerEnabled(page, true)
  await root(alpha)
  console.log('通过文件页、独立目录、详情与搜索结果的工作区标记、星标对齐及目录操作检查。')
}
