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
  return { pack: join(root, 'artifacts', name + '-' + version + '.tgz'), sample, archive }
}

/** 只有显式打开向导并确认才安装新包，同路径替换直接展示重装进度。 */
export async function checkPluginInstall(page, workspace, reinstall) {
  const chat = page.locator('[data-chat-flow]:visible')
  const dialog = page.locator('[role="dialog"][aria-modal="true"]')
  const spec = dialog.getByRole('textbox', { name: 'Package name or address' })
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
  assert.equal(await spec.inputValue(), join(workspace, 'dsh-demo.tgz'))
  await checkInPlace()
  await spec.fill(join(workspace, 'dsh-missing.tgz'))
  await dialog.getByRole('button', { name: 'Install', exact: true }).click()
  await dialog.getByRole('alert').filter({ hasText: 'The path does not exist' }).waitFor()
  await checkInPlace()
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'hidden' })
  await checkInPlace()
  console.log('通过聊天菜单原地打开向导、预填路径、Host 拒绝无效来源和取消安装。')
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
  await install(file)
  assert.equal(await spec.inputValue(), archive)
  await checkInPlace()
  await dialog.getByRole('button', { name: 'Install', exact: true }).click()
  await dialog.getByRole('button', { name: 'Enable now' }).click()
  await check('first')
  await sample.fixture(archive, 'second')
  await install(file)
  await dialog.getByText('Reinstalled', { exact: true }).waitFor()
  await dialog.getByRole('button', { name: 'Done' }).click()
  await check('second')
  console.log('通过文件树 .tar.gz 安装、启用和同路径同版本重装，Host 与客户端内容均已替换。')
}
