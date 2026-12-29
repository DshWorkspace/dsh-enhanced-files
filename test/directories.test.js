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

test('补全先匹配末段再截断，按需显示隐藏项，不能沿链接自动跳出浏览目录', async () => {
  const level = [
    ['a.txt', 'file'], ['b.txt', 'file'], ['DOC.txt', 'file'], ['document', 'directory'],
    ['dock', 'directory'], ['.dot', 'directory'], ['outside', 'directory', '/unrelated'],
  ].map(([name, type, value]) => ({ name, type, target: value ?? '/base/' + name }))
  const route = directoryRoute({
    workspaceFiles: { config: { maxEntries: 2 } },
    fs: {
      resolve: path => path.replace('/base/outside', '/unrelated'),
      contains: (base, target) => target === base || target.startsWith(base + '/'),
      listDir: () => level,
    },
  })
  const request = (prefix, options, path = '/base') => route.fetch(new Request('http://localhost' + route.path, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ root: '/base', path, completion: { prefix, directoriesOnly: false, includeHidden: false, ...options } }),
  }))
  const matches = async (...args) => (await request(...args)).json()
  const directories = [{ name: 'document', type: 'directory' }, { name: 'dock', type: 'directory' }]
  assert.deepEqual(await matches('doc'), { entries: directories, truncated: true })
  assert.deepEqual(await matches('DOC', { directoriesOnly: true }), { entries: directories, truncated: false })
  assert.deepEqual(await matches('.'), { entries: [{ name: '.dot', type: 'directory' }], truncated: false })
  assert.deepEqual(await matches('out'), { entries: [], truncated: false })
  assert.deepEqual(await matches('', { directoriesOnly: true }), { entries: directories, truncated: false })
  assert.deepEqual(await matches('', { directoriesOnly: true, includeHidden: true }), { entries: directories, truncated: true })
  assert.equal((await request('', {}, '/base/outside')).status, 403)
  assert.equal((await request(null)).status, 400)
})

test('打开前只返回存在的文件或目录类型，不能读取远程或相对位置', async () => {
  const route = directoryRoute({ fs: {
    resolve: path => path,
    processPath: path => path === '/directory' ? import.meta.dirname : import.meta.filename,
    stat: path => path === '/missing' ? undefined : { type: path.slice(1), size: 500, version: 'private' },
  } })
  const check = (path, extra) => route.fetch(new Request('http://localhost' + route.path, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path, inspect: true, ...extra }),
  }))
  assert.deepEqual(await (await check('/directory')).json(), { type: 'directory' })
  assert.deepEqual(await (await check('/file')).json(), { type: 'file' })
  assert.equal((await check('/missing')).status, 404)
  assert.equal((await check('/other')).status, 403)
  assert.equal((await check('/file', { hostId: 'remote' })).status, 400)
  assert.equal((await check('file')).status, 400)
})
