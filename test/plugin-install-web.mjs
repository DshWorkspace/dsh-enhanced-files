import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

/** 联动验收复用重装插件的真实测试包和 Host 路由，普通验收不要求安装另一个项目。 */
export async function prepareReinstall(project, workspace) {
  const root = resolve(project)
  const { name, version } = JSON.parse(await readFile(join(root, 'package.json')))
  const sample = await import(pathToFileURL(join(root, 'test/fixture.mjs')))
  const archive = join(workspace, 'dsh-build', '测试 package.tar.gz')
  await sample.fixture(archive, 'first')
  await sample.fixture(join(workspace, 'dsh-build', 'dsh-background.tgz'), 'background', { packageName: 'dsh-background' })
  await sample.fixture(join(workspace, 'dsh-build', 'dsh-example-2.0.0.tgz'), 'third', { version: '2.0.0' })
  return { pack: join(root, 'artifacts', name + '-' + version + '.tgz'), sample, archive }
}

/** 右键后直接等待安装结果，保留原生的失败提示和启用选择。 */
export async function checkPluginInstall(page, workspace, reinstall) {
  const chat = page.locator('[data-chat-flow]:visible')
  const dialog = page.locator('[role="dialog"][aria-modal="true"]')
  const originalChat = await chat.elementHandle()
  const checkInPlace = async () => {
    assert.equal(await originalChat.isVisible(), true, '右键安装应保留原会话')
    assert.equal(await page.locator('[data-plugin-panel]').count(), 0, '不应挂载插件页')
  }
  const install = async target => {
    await target.click({ button: 'right' })
    await page.getByRole('menu').getByText('Install as plugin', { exact: true }).click()
  }
  await install(chat.getByText('Plugin archive', { exact: true }))
  await dialog.locator('[data-install-phase="failed"]').getByText(join(workspace, 'dsh-demo.tgz'), { exact: true }).waitFor()
  await dialog.getByRole('button', { name: 'Retry', exact: true }).waitFor()
  await checkInPlace()
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'hidden' })
  await checkInPlace()
  console.log('通过聊天菜单直接提交安装、原地展示损坏包的失败结果和重试入口。')
  if (!reinstall) return

  const { sample, archive } = reinstall
  await chat.getByText('Workspace root', { exact: true }).click()
  const files = page.locator('[data-files-page]:visible')
  const folder = files.getByRole('button', { name: 'dsh-build', exact: true })
  if (await folder.getAttribute('aria-expanded') === 'false') await folder.click()
  const file = files.getByText('测试 package.tar.gz', { exact: true })
  const check = async marker => {
    await page.getByText('client-' + marker, { exact: true }).waitFor()
    assert.equal(await (await page.request.get(new URL(sample.path, page.url()).href)).text(), marker)
    await checkInPlace()
    assert.equal(await file.isVisible(), true)
  }
  // 让真实安装停在应用阶段，此时关闭向导不会取消安装。后台完成后 DSH 仍保留原请求。
  const release = Promise.withResolvers()
  await page.route('**/api/pluginManager/installBundle', async route => {
    const response = await route.fetch()
    await release.promise
    await route.fulfill({ response })
  }, { times: 1 })
  try {
    await install(files.getByText('dsh-background.tgz', { exact: true }))
    await dialog.locator('[data-install-phase="applying"]').waitFor()
    await page.keyboard.press('Escape')
    await dialog.waitFor({ state: 'hidden' })
  } finally {
    release.resolve()
  }
  await page.getByText('Installation finished. View installation details.', { exact: true }).waitFor()
  await install(file)
  await dialog.locator('[data-install-phase="done"]').waitFor()
  assert.equal(await dialog.locator('[data-install-subject]').getAttribute('data-install-subject'), archive)
  await dialog.getByText('Version 1.0.0', { exact: true }).waitFor()
  await checkInPlace()
  await dialog.getByRole('button', { name: 'Enable now' }).click()
  await check('first')
  await sample.fixture(archive, 'second')
  await install(file)
  await dialog.getByText('Reinstalled', { exact: true }).waitFor()
  await dialog.getByRole('button', { name: 'Done' }).click()
  await check('second')
  await install(files.getByText('dsh-example-2.0.0.tgz', { exact: true }))
  await dialog.getByText('Version 2.0.0', { exact: true }).waitFor()
  await dialog.getByRole('button', { name: 'Enable now' }).click()
  await check('third')
  console.log('通过文件树直接安装、同路径同版本重装和不同路径升级，Host 与客户端内容均已替换。')
}
