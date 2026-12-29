import assert from 'node:assert/strict'
import { test } from 'node:test'
import { quickResults } from '../src/quick-results.js'

const panel = { sessionId: 'test' }
const docs = { kind: 'directory', path: '/repo/docs' }
const file = path => ({ kind: 'file', path })
const workspaces = [{ ...docs, title: '项目说明' }, { kind: 'directory', path: '/empty', title: '空项目' }]
const tabs = [
  { ...docs, sessionId: 'other', tabId: 'a', title: '查阅说明', workspace: 'Example', source: 'Codex' },
  { ...file('/other/docs'), sessionId: 'test', tabId: 'a', title: '当前' },
  { ...docs, sessionId: 'other', tabId: 'b', title: '查阅说明' },
]
const state = { panel, favorites: [docs], recent: [file('/README.md'), docs], workspaces, tabs }

test('快速访问合并重复目标，保留来源、最近顺序和星标，不切换到特定会话的标签', () => {
  const rows = quickResults(state, 'all', '')
  assert.deepEqual(rows.map(item => item.path), ['/repo/docs', '/README.md', '/other/docs', '/empty'])
  assert.equal(rows[0].favorite, true)
  assert.equal(rows[0].recency, 1)
  assert.deepEqual(rows[0].workspaceNames, ['项目说明'])
  assert.deepEqual(rows[0].tabs, [tabs[0], tabs[2]])
  assert.equal(rows[0].tab, undefined)
  assert.deepEqual(quickResults(state, 'recent', '').map(row => row.path), ['/README.md', '/repo/docs'])
  assert.equal(quickResults(state, 'workspaces', '空项目')[0].path, '/empty')
})

test('标签分类按会话保留副本，当前会话在前，单独命中不带入其他标签的会话信息', () => {
  const result = quickResults(state, 'tabs', 'docs')
  assert.deepEqual(result.map(item => item.tab), [tabs[1], tabs[0], tabs[2]])
  assert.equal(new Set(result.map(row => row.key)).size, 3)
  assert.deepEqual(quickResults(state, 'tabs', 'codex 查阅').map(row => row.tab), [tabs[0]])
  assert.equal(quickResults(state, 'all', 'example')[0].tabs.length, 2)
  assert.equal(quickResults(state, 'favorites', '项目说明')[0].path, docs.path)
})

test('按名称和路径精确、前缀、包含关系以及最近访问排序，搜索可命中首页摘要外的目标', () => {
  const recent = ['/other/a-foo', '/repo/foob', '/repo/fooa', '/repo/a-foo', '/repo/foo'].map(file)
  const snapshot = { ...state, recent }
  assert.deepEqual(quickResults(snapshot, 'all', 'FOO').map(row => row.path),
    ['/repo/foo', '/repo/foob', '/repo/fooa', '/other/a-foo', '/repo/a-foo'])
  assert.equal(quickResults(snapshot, 'all', '/repo/foo')[0].path, '/repo/foo')
  assert.deepEqual(quickResults(snapshot, 'all', 'unmatched'), [])
})

test('共享盘符拼写不合并不同 POSIX 路径、工作树或目标类型', () => {
  const recent = ['C:\\repo\\README', 'c:/repo/readme', '/repo/README', '/repo/readme', '/other/readme', '/repo/docs'].map(file)
  const snapshot = { ...state, recent }
  assert.equal(quickResults(snapshot, 'all', 'readme').length, 4)
  assert.equal(quickResults(snapshot, 'all', 'c:/repo/readme').length, 1)
  assert.deepEqual(quickResults(snapshot, 'all', '/repo/docs').map(row => row.kind), ['file', 'directory'])
})

test('首页只对已经展示的目标去重，旧收藏仍能从最近访问和已打开找到', () => {
  const favorites = ['p1', 'p2', 'p3', 'p4', 'p5', 'p6'].map(name => ({ kind: 'directory', path: '/' + name }))
  const recent = [favorites[2], favorites[4]]
  const tabs = [favorites[4], favorites[5]].map((item, index) => ({ ...item, sessionId: 'other', tabId: String(index) }))
  const rows = quickResults({ panel, favorites, recent, tabs, workspaces: [] }, 'all', '')
  assert.deepEqual(rows.map(row => row.path), favorites.map(item => item.path))
  assert.deepEqual(rows.map(row => row.category), ['favorites', 'favorites', 'favorites', 'favorites', 'recent', 'tabs'])
  assert.ok(rows.every(row => row.favorite))
  assert.equal(rows[4].recency, 1)
  assert.deepEqual(rows[4].tabs, [tabs[0]])
})
