import assert from 'node:assert/strict'
import { dirname, join } from 'node:path'
import { setPickerEnabled } from './picker-web.mjs'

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
  await body.press('Shift+F10')
  await page.getByRole('menu').getByText('Details', { exact: true }).click()
  await row(nested).locator('[data-file-details]').waitFor()
  await mark(nested).waitFor()
  await row(nested).hover()
  await capture('details')
  await row(nested).locator('[data-folder-action="enter"]').click()
  await root(nested)
  await files.locator('[data-folder-action="back"]').click()
  await root(beta)

  await files.locator('[data-files-search-toggle]').click()
  await files.locator('[data-files-search]').fill('linked.txt')
  await files.locator('[data-files-view="search"]').waitFor()
  await linked.waitFor()
  await mark(nested).waitFor()
  await capture('search')
  await page.locator(`[data-dockkit-tab="${source}"]:visible`).click()
  await added.click({ button: 'middle' })
  await root(home)
  await files.locator('[data-folder-action="back"]').click()
  await root(alpha)
  await setPickerEnabled(page, true)
  await root(alpha)
  console.log('通过文件页、独立目录、详情与搜索结果的工作区标记及目录操作检查。')
}
