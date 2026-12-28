import assert from 'node:assert/strict'
import { test } from 'node:test'
import { directoryRoute } from '../src/directories.js'

const search = { query: 'notes', excludedPaths: [], includeHidden: true, respectGitignore: false }

for (const location of [false, true]) {
  test('独立目录搜索只授权解析后的本机目标，使用' + (location ? '位置对象' : '工作区根'), async () => {
    const parameters = (location ? ['workspaceFileScope', 'location', 'request'] : ['workspaceFileScope', 'request'])
      .map(name => ({ name }))
    const calls = []
    const result = { matches: [{ path: 'notes.md', type: 'file' }], truncated: false, incomplete: false }
    const route = directoryRoute({
      typert: { local: { get: endpoint => endpoint === 'workspaceFiles/search' ? { parameters } : undefined } },
      fs: {
        resolve: path => path.replace('/link', '/real'),
        contains: (base, target) => target === base || target.startsWith(base + '/'),
        processPath: path => path,
      },
      workspaceFiles: { search(...args) { calls.push(args); return result } },
    })
    const request = body => new Request('http://localhost' + route.path, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ root: '/link', path: '/link/docs', search, ...body }),
    })
    const local = request({ roots: [{ host: { kind: 'local' }, rootDir: '/' }] })
    assert.deepEqual(await (await route.fetch(local)).json(), result)
    const path = '/real/docs'
    assert.deepEqual(calls, [location
      ? [{ roots: [{ host: { kind: 'local' }, rootDir: path }] }, { path }, search, local.signal]
      : [{ workspaceRoot: path }, search, local.signal]])
    assert.equal((await route.fetch(request({ path: '/other' }))).status, 403)
    assert.equal((await route.fetch(request({ hostId: 'remote' }))).status, 400)
    assert.equal(calls.length, 1)
  })
}
