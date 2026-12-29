import assert from 'node:assert/strict'
import { test } from 'node:test'
import { folderInput, folderSteps } from '../src/path.js'
import { historyFor, remember, visit, visitRoot } from '../src/folder-history.js'
import { localSessionFile, useSessionLocation } from '../src/preview-slots.js'
import { sessionFileAddress } from '@deepseek-ai/dsh-util-workspace-path'

test('远程资源不能作为同名本机文件打开，文件名中的问号保持原义', () => {
  const path = '/repo/guide?host=test'
  const address = sessionFileAddress('demo', path)
  assert.equal(localSessionFile(address)?.path, path)
  assert.equal(localSessionFile(address + '?host=build%20server'), undefined)
})

test('目录跟随工作目录投影，只有会话列表提供目录时仍可定位项目', () => {
  const projection = {}
  const session = {}
  const props = {
    sessionId: 'demo',
    useSession: select => select(session),
    useSessions: select => select({ byId: { demo: { cwd: '/listed' } }, projectionsBySession: {} }),
    useProjection: key => projection[key],
  }
  assert.equal(useSessionLocation(props).cwd, '/listed')
  session.cwd = '/project'
  assert.equal(useSessionLocation(props).cwd, '/project')
  projection.workingDirectory = '/checkout'
  assert.equal(useSessionLocation(props).cwd, '/checkout')
  projection.workingDirectoryHost = { id: 'remote', cwd: '/elsewhere' }
  assert.equal(useSessionLocation(props).hostId, 'remote')
})

test('逐级跳转保留目录原名，到盘符、共享和 POSIX 根即停止', () => {
  const paths = path => folderSteps(path).map(step => step.path)
  assert.deepEqual(paths('/home/me/.hidden/文 档/'), ['/', '/home', '/home/me', '/home/me/.hidden', '/home/me/.hidden/文 档'])
  assert.deepEqual(paths('D:\\Projects\\报告'), ['D:/', 'D:/Projects', 'D:/Projects/报告'])
  assert.deepEqual(paths('\\\\server\\share\\folder'), ['//server/share', '//server/share/folder'])
  assert.deepEqual(paths('/../../'), ['/'])
})

test('地址栏按当前浏览位置解析输入，支持主目录、带引号的 Windows 路径和 WSL 挂载', () => {
  assert.equal(folderInput('../other folder', '/home/me/repo'), '/home/me/other folder')
  assert.equal(folderInput('~/repo/./docs', '/mnt/c', '/home/me'), '/home/me/repo/docs')
  assert.equal(folderInput('~', '/home', '/home/me'), '/home/me')
  assert.equal(folderInput('"D:\\My Documents\\资料"', '/home/me'), '/mnt/d/My Documents/资料')
  assert.equal(folderInput('D:/', 'C:\\projects'), 'D:/')
  assert.equal(folderInput('..', '\\\\server\\share'), '//server/share')
  assert.equal(folderInput('  ', '/home'), undefined)
})

test('浏览位置在同一标签内保留，外部导航、前进分支和会话工作树各自独立', () => {
  const tab = { signal: new AbortController().signal, navigation: { revision: 1 } }
  const first = historyFor(tab, '/repo', '/repo')
  const away = visit(visit(first, '/'), '/other')
  remember(tab, away)
  assert.equal(historyFor(tab, '/repo', '/repo'), away)
  const other = { ...tab, signal: new AbortController().signal }
  assert.deepEqual(historyFor(other, '/repo', '/repo').entries, [{ root: '/repo' }])
  const branch = visit({ ...away, index: 1 }, '/new')
  assert.deepEqual(branch.entries.map(item => item.root), ['/repo', '/', '/new'])
  assert.deepEqual(historyFor(tab, '/checkout', '/checkout').entries, [{ root: '/checkout' }])
  tab.navigation = { revision: 2, params: { directoryPath: '.hidden' } }
  const linked = historyFor(tab, '/repo', '/repo')
  assert.deepEqual(linked.entries[linked.index], { root: '/repo', reveal: '.hidden' })
})

test('回到 Windows 项目时交还原生树，使用 Host 的原始拼写', () => {
  const cwd = 'C:\\Projects\\Demo\\'
  const first = historyFor({ signal: {}, navigation: { revision: 0 } }, cwd, cwd)
  assert.equal(first.entries.length, 1)
  assert.equal(visit(visit(first, 'C:/'), 'C:/Projects/Demo').entries.at(-1).root, cwd)
})

test('目录选择器从空历史起步，刷新当前层时保留 Host 的盘符拼写和前进分支', () => {
  const root = 'D:\\项目'
  const first = visitRoot({ entries: [], index: -1 }, root)
  const child = visitRoot(first, root + '\\docs')
  const back = { ...child, index: 0 }
  assert.equal(visitRoot(back, root), back)
  assert.deepEqual(back.entries.map(item => item.root), [root, root + '\\docs'])
})
