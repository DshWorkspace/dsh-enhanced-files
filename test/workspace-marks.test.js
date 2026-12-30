import assert from 'node:assert/strict'
import { test } from 'node:test'
import { directoryKey } from '../src/quick-records.js'
import { workspaceDirectory } from '../src/workspace-marks.js'
import { directoryRoute } from '../src/directories.js'

function source(value) {
  const listeners = new Set()
  return {
    getSnapshot: () => value,
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener) },
    set(next) { value = next; for (const listener of listeners) listener() },
  }
}

const folder = (workspaceId, path, extra) => ({ workspaceId, path, sessionIds: [], ...extra })
const mark = (directory, path) => directory.getSnapshot()?.marks.get(directoryKey(path))

test('多根、嵌套与重复成员按工作区去重。同路径的不同工作区各计一次，本目录自身不计', () => {
  const list = source({ items: [
    folder('a', '/Projects/Tools', { roots: ['/Projects/Tools/lib', '/Projects/Tools', '/Projects/SDK'] }),
    folder('a', '/Projects/SDK'),
    folder('b', '/Projects/Tools/lib'),
    folder('c', '/Projects/Tools/lib'),
    folder('d', '/Projects/.hidden/app', { registered: false }),
    folder('e', '/Projects-other/src'),
    folder('f', '/projects'),
  ] })
  const index = workspaceDirectory({ list }, source({ enabled: true }))
  assert.deepEqual(mark(index, '/'), { root: false, count: 6 })
  assert.deepEqual(mark(index, '/Projects'), { root: false, count: 4 })
  assert.deepEqual(mark(index, '/Projects/Tools'), { root: true, count: 2 })
  assert.deepEqual(mark(index, '/Projects/SDK'), { root: true, count: 0 })
  assert.deepEqual(mark(index, '/Projects/Tools/lib'), { root: true, count: 0 })
  assert.deepEqual(mark(index, '/projects'), { root: true, count: 0 })
  assert.equal(mark(index, '/Project'), undefined)
})

test('聚合页的工作区与环境独立推送，替换所有旧根，连接撤销时清空，卸载后不再通知', () => {
  const native = folder('native', '/old', { defaultEnvironmentId: 'e', roots: ['/old', '/old2'] })
  const list = source({ items: [native] })
  const environments = source([])
  const access = source({ enabled: false })
  const index = workspaceDirectory({ list, environments }, access)
  const snapshots = []
  const stop = index.subscribe(() => snapshots.push(index.getSnapshot()))
  assert.equal(index.getSnapshot(), null)
  access.set({ enabled: true })
  assert.equal(index.getSnapshot(), snapshots[0])
  assert.equal(mark(index, '/old2').root, true)
  const late = folder('aggregate', '/new/project', { sessionIds: ['a', 'codex:b'] })
  list.set({ items: [native, late] })
  assert.deepEqual(mark(index, '/new'), { root: false, count: 1 })
  environments.set([{ environmentId: 'e', resources: [
    { kind: 'dir', path: '/new' }, { kind: 'dir', path: '/new/secondary' },
  ] }])
  assert.equal(index.getSnapshot(), snapshots[2])
  assert.equal(index.getSnapshot().items[0].path, '/new')
  assert.deepEqual(mark(index, '/new'), { root: true, count: 1 })
  assert.deepEqual(mark(index, '/new/secondary'), { root: true, count: 0 })
  assert.equal(mark(index, '/old'), undefined)
  assert.equal(mark(index, '/old2'), undefined)
  list.set({ items: [native] })
  assert.equal(mark(index, '/new').count, 0)
  access.set({ enabled: false })
  assert.equal(index.getSnapshot(), null)
  stop()
  access.set({ enabled: true })
  environments.set([])
  list.set({ items: [] })
  assert.equal(snapshots.length, 5)
})

test('匹配真实路径段，保留 POSIX 大小写和空格，兼容盘符与共享根的不同写法', () => {
  const list = source({ items: [
    folder('a', 'D:\\Projects\\示例\\'),
    folder('b', '\\\\server\\share\\Projects\\中文'),
    folder('c', '/mnt/d/Projects/示例 '),
  ] })
  const index = workspaceDirectory({ list }, source({ enabled: true }))
  assert.equal(mark(index, 'd:/projects/示例').root, true)
  assert.equal(mark(index, 'D:/').count, 1)
  assert.equal(mark(index, '//SERVER/share/Projects').count, 1)
  assert.equal(mark(index, '/mnt/d/Projects/示例 ').root, true)
  assert.equal(mark(index, '/mnt/d/Projects/示例'), undefined)
  assert.equal(mark(index, '/mnt/d/projects'), undefined)
})

test('排除预览、无效路径、远程工作区及执行主机的占位目录，不误伤同名前缀', async () => {
  const route = directoryRoute({ get: name => name === 'execHostOption' ? { store: '/reserved' } : undefined })
  const reply = await route.fetch(new Request('http://localhost' + route.path, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identity: true }),
  }))
  const { remoteStore } = await reply.json()
  const list = source({ items: [
    folder('a', '/projects/tmp', { preview: true }),
    folder('b', '/projects/remote', { hostId: 'other' }),
    folder('c', 'relative'), folder('d', '/reserved/id/title'),
    folder('e', '/reserved-other', { roots: ['/reserved-other', '/reserved/id/child', 'relative'] }),
  ] })
  const index = workspaceDirectory({ list }, source({ enabled: true, remoteStore }))
  assert.equal(mark(index, '/projects'), undefined)
  assert.equal(mark(index, '/reserved'), undefined)
  assert.equal(mark(index, '/reserved-other').root, true)
  assert.equal(mark(index, '/').count, 1)
})
