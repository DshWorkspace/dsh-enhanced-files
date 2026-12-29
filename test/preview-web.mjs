import assert from 'node:assert/strict'
import { writeFile, unlink } from 'node:fs/promises'
import { join } from 'node:path'

/** 在当前分栏区分预览、主动保留和原生新开。使用本轮独有的文件，避免暴露已有标签触发的自动定位。 */
export async function checkTemporaryPreview(page, workspace) {
  const tabs = page.locator('[data-dockkit-tab]:visible')
  const selected = page.locator('[data-dockkit-tab][aria-selected="true"]:visible')
  const source = await selected.getAttribute('data-dockkit-tab')
  const original = page.locator('[data-dockkit-tab="' + source + '"]:visible')
  const count = await tabs.count()
  const names = ['preview-a.txt', 'preview-b.txt', 'preview-c.txt', 'preview-d.txt']
  const [first, second, third, fourth] = names
  const files = page.locator('[data-files-page]:visible')
  const row = file => files.locator('[data-files-entry][data-files-path="' + join(workspace, file) + '"] button').first()
  const marker = '[data-file-tab-preview]'
  const tab = file => tabs.filter({ hasText: file })
  const active = async (file, temporary) => {
    await selected.filter({ hasText: file }).waitFor()
    await page.locator('[data-textpreview-path]:visible').filter({ hasText: file }).waitFor()
    assert.equal(await tab(file).locator(marker).count(), temporary ? 1 : 0)
  }
  const toggle = async enabled => {
    await page.getByRole('button', { name: 'Plugins', exact: true }).click()
    await page.locator('[data-plugin-package="dsh-enhanced-files"]').getByText('Enhanced Files', { exact: true }).click()
    const option = { name: 'Temporary preview tabs', exact: true }
    await page.getByRole('switch', { ...option, checked: !enabled }).click()
    await page.getByRole('switch', { ...option, checked: enabled }).waitFor()
    await page.getByRole('tree').locator('[data-row-key^="session:"]').first().click()
    await original.click()
    await row(first).waitFor()
  }
  await Promise.all(names.map(file => writeFile(join(workspace, file), file)))
  try {
    await toggle(true)
    await row(first).click()
    await active(first, true)
    await original.click()
    await row(second).click()
    await active(second, true)
    assert.equal(await tab(first).count(), 0)
    assert.equal(await tabs.count(), count + 1)

    // 双击文件时，第一次单击不能先卸载目录页。原来的临时标签也不应丢失。
    await original.click()
    await row(third).dblclick()
    await active(third, false)
    await original.click()
    await row(fourth).click({ button: 'middle' })
    await tab(fourth).waitFor()
    assert.equal(await selected.getAttribute('data-dockkit-tab'), source)
    assert.equal(await tab(fourth).locator(marker).count(), 0)
    assert.equal(await tab(second).locator(marker).count(), 1)
    await tab(second).dblclick()
    await tab(second).locator(marker).waitFor({ state: 'detached' })

    await original.click()
    await row(first).click()
    await active(first, true)
    await tab(first).click({ button: 'right' })
    await page.getByRole('menu').getByText('Pin Tab', { exact: true }).click()
    await tab(first).locator('[data-file-tab-pin]').waitFor()
    assert.equal(await tabs.locator(marker).count(), 0)
    assert.equal(await tabs.count(), count + names.length)

    // 释放一个文件作最后一次预览。关闭设置后它留在原处，恢复普通标签行为。
    await tab(second).click({ button: 'middle' })
    await original.click()
    await row(second).click()
    await active(second, true)
    await toggle(false)
    assert.equal(await tabs.locator(marker).count(), 0)
    assert.equal(await tabs.count(), count + names.length)
    for (const file of names) await tab(file).click({ button: 'middle' })
    assert.equal(await selected.getAttribute('data-dockkit-tab'), source)
    assert.equal(await tabs.count(), count)
    console.log('通过可选临时预览、同栏替换、双击保留、中键新开、固定和关闭设置检查。')
  } finally {
    await Promise.all(names.map(file => unlink(join(workspace, file))))
  }
}
