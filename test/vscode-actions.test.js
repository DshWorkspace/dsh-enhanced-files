import assert from 'node:assert/strict'
import { test } from 'node:test'
import { installCodeActions } from '../src/vscode-actions.js'
import { vscodeEndpoint } from '../src/preferences.js'

/** 不在桌面测试中触发实际启动。模拟连接切换，验证卸载时恢复原有动作。 */
test('只转发桌面 VS Code，原生回退必须等 Host 明确返回未启动', async t => {
  const calls = []
  let status = 204
  const native = t.mock.method(globalThis, 'fetch', async (input, init) => {
    calls.push([input, JSON.parse(init.body)])
    return new Response(null, { status: input === vscodeEndpoint.slice(1) ? status : 200 })
  })
  const original = async input => { calls.push(['desktop', input]); return { ok: true } }
  const desktop = { open: original }
  const controller = new AbortController()
  const ctx = { remote: { desktopFiles: desktop }, slots: { entries: () => [] } }
  const route = 'open-in-app/open'
  const launch = app => fetch(route, { method: 'POST', body: JSON.stringify({ app, path: '/dir' }) })
  const editor = vscodeEndpoint.slice(1)
  installCodeActions(ctx, controller.signal)
  try {
    const file = { path: '/file' }
    await desktop.open(file)
    assert.deepEqual(calls.splice(0), [[editor, { kind: 'file', ...file }], ['desktop', file]])
    for (const other of [{ action: 'reveal' }, { application: 'D:\\Other.exe' }, { hostId: 'remote' }]) {
      const target = { ...file, ...other }
      await desktop.open(target)
      assert.deepEqual(calls.splice(0), [['desktop', target]])
    }
    await launch('cursor')
    assert.deepEqual(calls.splice(0), [[route, { app: 'cursor', path: '/dir' }]])
    await launch('vscode')
    assert.deepEqual(calls.splice(0), [[editor, { kind: 'directory', path: '/dir' }], [route, { app: 'vscode', path: '/dir' }]])
    status = 502
    assert.equal((await launch('vscode')).status, 502)
    await assert.rejects(desktop.open(file))
    assert.deepEqual(calls.map(([path]) => path), [editor, editor])
  } finally {
    controller.abort()
  }
  assert.equal(globalThis.fetch, native)
  assert.equal(desktop.open, original)
})
