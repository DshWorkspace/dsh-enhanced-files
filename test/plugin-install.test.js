import assert from 'node:assert/strict'
import { test } from 'node:test'
import { openInstaller, pluginArchivePath } from '../src/plugin-install.js'

test('文件名或任一父目录的前缀都有效，使用 Host 返回的完整路径', async () => {
  const check = (path, absolutePath) => pluginArchivePath({ path }, () => ({ ok: true, value: { absolutePath } }))
  for (const path of ['/out/dsh-demo.tgz', '/projects/dsh-demo/out/测试 包.tar.gz', 'D:\\DSH-demo\\out\\build.TGZ']) {
    assert.equal(await check(path.split(/[/\\]/).at(-1), path), path)
  }
  for (const path of ['/out/demo.tgz', '/out/my-dsh-demo.tgz', '/my-dsh-build/demo.tar.gz', '/dsh-demo/../other/demo.tgz']) {
    assert.equal(await check(path, path), undefined)
  }
  for (const path of ['/out/dsh-demo.zip', '/dsh-out/demo.tar.gz.bak', '/out/dsh-demo.gz']) {
    assert.equal(await pluginArchivePath({ path }, assert.fail), undefined)
  }
  assert.equal(await pluginArchivePath({ path: 'dsh-missing.tgz' }, () => ({ ok: false })), undefined)
})

test('撤销安装权限后忽略刚返回的清单，不打开向导或提交重装', async () => {
  const request = Promise.withResolvers()
  const ctx = {
    remote: { pluginManager: { listBundles: () => request.promise } },
    pluginNavigation: { openList: assert.fail },
    get: () => ({ tryReinstall: assert.fail }),
  }
  const controller = new AbortController()
  const manager = { hooks: { pluginManager: { getSnapshot: () => ({ install: { open: false } }) } } }
  const click = openInstaller(ctx, manager, '/out/dsh-demo.tgz', controller.signal)
  controller.abort()
  request.resolve({ ok: true, value: [] })
  await click
})

test('原生向导正在后台安装时只重新显示，保留已有的安装来源', async () => {
  const install = { open: false, requestId: 'active', phase: 'running', spec: '/out/dsh-old.tgz' }
  const ctx = { pluginNavigation: { openList() {} }, get: assert.fail }
  const manager = {
    hooks: { pluginManager: { getSnapshot: () => ({ install }) } },
    openInstall() { install.open = true },
    editInstallSpec(path) { install.spec = path },
  }
  await openInstaller(ctx, manager, '/out/dsh-new.tgz')
  assert.equal(install.open, true)
  assert.equal(install.spec, '/out/dsh-old.tgz')
})
