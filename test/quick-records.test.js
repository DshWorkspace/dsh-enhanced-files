import assert from 'node:assert/strict'
import { test } from 'node:test'
import { sessionFileAddress } from '@deepseek-ai/dsh-util-workspace-path'
import { distinctTitle, localWorkspaces, readRecords, recordKey, tabKey, tabTarget, updateTargets } from '../src/quick-records.js'
import { historyFor } from '../src/folder-history.js'

const list = { byId: { a: { cwd: '/a' }, b: { cwd: '/b' } }, projectionsBySession: {} }
const tab = { kind: 'files', contentId: 'sidebar://files', sessionId: 'a', tabId: 'tab2' }

test('工作区快捷入口包含无会话的本机项目，过滤预览、远程和无绝对路径的记录', () => {
  const items = localWorkspaces([
    { path: '/work/alpha', sessionIds: [] }, { path: 'D:\\test', title: '测试', sessionIds: ['s'] },
    { path: '/other', hostId: 'h' }, { path: '/preview', preview: true }, {}, { path: 'local' },
  ])
  assert.deepEqual(items.map(item => [item.title, item.path]), [['alpha', '/work/alpha'], ['测试', 'D:\\test']])
})

test('标签当前位置按会话、资源和工作目录隔离，恢复不加入旧导航历史', () => {
  const positions = { [tabKey(tab)]: { initial: '/a', project: '/a', contentId: tab.contentId, path: '/a/docs' } }
  assert.equal(tabTarget(tab, list, positions).path, '/a/docs')
  assert.equal(tabTarget({ ...tab, sessionId: 'b' }, list, positions).path, '/b')
  const moved = { ...list, projectionsBySession: { a: { values: { workingDirectory: '/a-new' } } } }
  assert.equal(tabTarget(tab, moved, positions).path, '/a-new')
  const restored = historyFor({ signal: {}, navigation: { revision: 0 } }, '/a', '/a', '/a/docs')
  assert.deepEqual(restored.entries, [{ root: '/a/docs' }])
  assert.deepEqual(historyFor({ signal: {}, navigation: { revision: 1, params: { path: 'other' } } },
    '/a', '/a', '/a/docs').entries, [{ root: '/a', reveal: 'other' }])
})

test('只有已知会话的本地文件参与检索，工作树、远程主机和临时内容不混用', () => {
  const record = { ...tab, kind: 'text', contentId: sessionFileAddress('a', 'src/app.js') }
  assert.equal(tabTarget(record, list, {}).path, '/a/src/app.js')
  for (const item of [
    { ...record, contentId: record.contentId + '?host=remote' }, { ...record, sessionId: 'b' },
    { ...record, kind: 'terminal' }, { ...tab, sessionId: 'deleted' },
    { ...record, contentId: 'sidebar://text/content/temp' },
  ]) assert.equal(tabTarget(item, list, {}), undefined)
  assert.equal(tabTarget(tab, { ...list, projectionsBySession: { a: { values: { workingDirectoryHost: { id: 'remote' } } } } }, {}), undefined)
  const names = ['/app/src/README.md', '/other/src/README.md', '/repo/README.md']
  assert.deepEqual(names.map(path => distinctTitle(path, names)), ['app/src/README.md', 'other/src/README.md', 'repo/README.md'])
})

test('访问记录仅保存路径和类型。区分主机并限制最近数量，不能把收藏清理掉', () => {
  let items = []
  for (let i = 0; i < 102; i++) items = updateTargets(items, { path: '/p/' + i, kind: 'file', title: 'private' })
  items = updateTargets(items, items[8])
  assert.equal(items.length, 102)
  assert.deepEqual(items[0], { path: '/p/93', kind: 'file' })
  const a = recordKey('/', 'a')
  assert.notEqual(a, recordKey('/', 'b'))
  assert.notEqual(a, recordKey('/other', 'a'))
  const storage = { getItem: key => key === a ? JSON.stringify({ recent: items, favorites: items, positions: {} }) : null }
  const saved = readRecords(storage, a)
  assert.equal(saved.recent.length, 100)
  assert.equal(saved.favorites.length, 102)
  assert.deepEqual(readRecords(storage, recordKey('/', 'b')).recent, [])
  assert.deepEqual(readRecords({ getItem: () => { throw new Error('denied') } }, a).recent, [])
})
