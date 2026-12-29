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
  assert.equal(await pluginArchivePath({ path: '/dsh-remote.tgz', hostId: 'remote' }, assert.fail), undefined)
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

function installer(install, runInstall = assert.fail) {
  return {
    hooks: { pluginManager: { getSnapshot: () => ({ install }) } },
    openInstall() { install.open = true },
    closeInstall() { Object.assign(install, { open: false, phase: 'idle', spec: '', requestId: undefined }) },
    editInstallSpec(path) { install.spec = path },
    runInstall,
  }
}

test('未启用重装联动时直接提交来源，重复点击不覆盖或重复提交', async () => {
  const install = { open: false, phase: 'idle', spec: '' }
  const ctx = { pluginNavigation: { openList: assert.fail }, get: () => undefined }
  const submitted = []
  const manager = installer(install, () => submitted.push(install.spec))
  assert.equal(await openInstaller(ctx, manager, '/out/dsh-first.tgz'), true)
  assert.equal(await openInstaller(ctx, manager, '/out/dsh-other.tgz'), true)
  assert.equal(install.open, true)
  assert.equal(install.spec, '/out/dsh-first.tgz')
  assert.deepEqual(submitted, ['/out/dsh-first.tgz'])
})

function withReinstall(installed, tryReinstall = (path, packages) => packages[0].source === 'file:' + path) {
  return {
    remote: { pluginManager: { listBundles: async () => ({ ok: true, value: [{ source: 'file:' + installed }] }) } },
    get: () => ({ tryReinstall }),
  }
}

test('重装插件未接管新来源时直接提交，已接管时不再普通安装', async () => {
  const installed = '/out/dsh-demo-1.0.tgz'
  const next = '/out/dsh-demo-2.0.tgz'
  const ctx = withReinstall(installed)
  const install = { open: false, phase: 'idle', spec: '' }
  const submitted = []
  const manager = installer(install, () => submitted.push(install.spec))
  const { signal } = new AbortController()
  assert.equal(await openInstaller(ctx, manager, installed, signal), undefined)
  assert.equal(install.open, false)
  assert.deepEqual(submitted, [])
  assert.equal(await openInstaller(ctx, manager, next, signal), true)
  assert.deepEqual(submitted, [next])
})

test('等待总包组件识别，仅未匹配时提交普通安装', async () => {
  const path = '/out/dsh-component.tgz'
  const { signal } = new AbortController()
  const submitted = []
  const install = { open: false, phase: 'idle', spec: '' }
  const manager = installer(install, () => submitted.push(install.spec))
  for (const handled of [true, false]) {
    const ctx = withReinstall('/out/dsh-workspace.tgz', async (file, packages, current) => {
      assert.equal(file, path)
      assert.equal(packages[0].source, 'file:/out/dsh-workspace.tgz')
      assert.equal(current, signal)
      return handled
    })
    assert.equal(await openInstaller(ctx, manager, path, signal), handled ? undefined : true)
    assert.deepEqual(submitted, handled ? [] : [path])
  }
})

test('组件识别失败或取消时不转普通安装', async () => {
  const controller = new AbortController()
  const install = { open: false, phase: 'idle', spec: '' }
  const click = tryReinstall => openInstaller(withReinstall('/out/dsh-workspace.tgz', tryReinstall),
    installer(install), '/out/dsh-component.tgz', controller.signal)
  await assert.rejects(click(async () => { throw new Error('inspection failed') }), /inspection failed/)
  await click(async () => {
    controller.abort()
    return false
  })
  assert.equal(install.open, false)
})

test('等待组件识别期间保留其他安装输入', async () => {
  const install = { open: false, phase: 'idle', spec: '' }
  const ctx = withReinstall('/out/dsh-workspace.tgz', async () => {
    Object.assign(install, { open: true, spec: '/out/dsh-other.tgz' })
    return false
  })
  await openInstaller(ctx, installer(install), '/out/dsh-component.tgz', new AbortController().signal)
  assert.equal(install.spec, '/out/dsh-other.tgz')
})

test('原生向导正在后台安装时只重新显示，保留已有的安装来源', async () => {
  const install = { open: false, requestId: 'active', phase: 'running', spec: '/out/dsh-old.tgz' }
  const ctx = { pluginNavigation: { openList: assert.fail }, get: assert.fail }
  assert.equal(await openInstaller(ctx, installer(install), '/out/dsh-new.tgz'), true)
  assert.equal(install.open, true)
  assert.equal(install.spec, '/out/dsh-old.tgz')
})

test('后台安装失败后，第一次右键就提交新文件', async () => {
  const install = { open: false, requestId: 'old', phase: 'failed', spec: '/out/dsh-old.tgz' }
  const submitted = []
  const manager = installer(install, () => submitted.push(install.spec))
  assert.equal(await openInstaller({ get: () => undefined }, manager, '/out/dsh-new.tgz'), true)
  assert.deepEqual(submitted, ['/out/dsh-new.tgz'])
})

test('热重载后原生向导仍标为打开，旧结果不应拦截本次重装', async () => {
  const install = { open: true, requestId: 'old', phase: 'done', spec: '/out/dsh-enhanced-files.tgz' }
  const path = '/out/dsh-demo.tgz'
  assert.equal(await openInstaller(withReinstall(path), installer(install), path, new AbortController().signal), undefined)
  assert.equal(install.open, false)
})

test('安装完成后正在启用时保留向导，不切换到新文件', async () => {
  const install = { open: true, requestId: 'old', phase: 'done', enabling: true, spec: '/out/dsh-old.tgz' }
  assert.equal(await openInstaller({ get: assert.fail }, installer(install), '/out/dsh-new.tgz'), true)
  assert.equal(install.spec, '/out/dsh-old.tgz')
})
