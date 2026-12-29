import assert from 'node:assert/strict'
import { stat } from 'node:fs/promises'
import { basename } from 'node:path'
import { test } from 'node:test'
import { directoryOrder, visibleEntries } from '../src/directory-order.js'
import { directoryRoute } from '../src/directories.js'

test('当前层过滤保留匹配目录下的树，排除仅子项命中的目录，根和尾分隔符的计数一致', () => {
  for (const root of ['', '/', '/project', '/project/', 'D:/', 'D:\\project\\']) {
    const rows = ['docs', 'docs/file', 'other', 'other/docs', 'DOCS.md', 'README.md'].map(relative => ({
      path: root.replace(/[/\\]+$/, '') + '/' + relative, name: relative.split('/').at(-1),
      meta: { kind: ['docs', 'other'].includes(relative) ? 'directory' : 'file' },
    }))
    const { count, rows: visible } = visibleEntries(root, rows, 'DocS')
    assert.deepEqual(visible, [rows[0], rows[1], rows[4]])
    assert.deepEqual(count, { directory: 1, file: 1, other: 0 })
    assert.equal(visibleEntries(root, rows).rows, rows)
  }
})

test('排序保持目录在前，未知值在后，类型相同按名称自然排序', () => {
  const byName = new Intl.Collator('en', { numeric: true, sensitivity: 'base' })
  const node = (name, kind, type, size, modified) => ({ kind, entry: { name, meta: { type, size, modified } } })
  const items = [
    node('file11.txt', 'file', 'TXT', 1, 2),
    node('file2.txt', 'file', 'TXT', 300, 1),
    node('z', 'directory', 'Folder'),
    node('z.jpg', 'file', 'JPG'),
  ]
  function order(field, descending) {
    return directoryOrder(items, byName, field, descending)
  }
  assert.deepEqual(order('name', false), [2, 1, 0, 3])
  assert.deepEqual(order('name', true), [2, 3, 0, 1])
  assert.deepEqual(order('size', false), [2, 0, 1, 3])
  assert.deepEqual(order('size', true), [2, 1, 0, 3])
  assert.deepEqual(order('modified', false), [2, 1, 0, 3])
  assert.deepEqual(order('modified', true), [2, 0, 1, 3])
  assert.deepEqual(order('type', false), [2, 3, 1, 0])
  assert.deepEqual(order('type', true), [2, 1, 0, 3])
})

test('属性请求只读取直接子项元数据，不扫描目录，不能穿越、超出列表限制或跟随跨根目录', async () => {
  const fs = {
    resolve: path => path,
    processPath: () => import.meta.dirname,
    contains: (root, path) => root === path,
  }
  const route = directoryRoute({ fs, workspaceFiles: { config: { maxEntries: 2 } } })
  const get = (properties, extra) => route.fetch(new Request('http://localhost' + route.path, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ root: '/repo', path: '/repo', properties, ...extra }),
  }))
  const name = basename(import.meta.filename)
  const file = await stat(import.meta.filename)
  assert.deepEqual(await (await get([name, 'no-longer-present'])).json(), {
    entries: [{ name, modified: file.mtimeMs, size: file.size }],
  })
  for (const invalid of [['.'], ['..'], ['child/file'], ['/etc/hosts'], ['../child'], [name, name, name], [null]]) {
    assert.equal((await get(invalid)).status, 400)
  }
  assert.equal((await get([name], { path: '/other' })).status, 403)
  assert.equal((await get([name], { hostId: 'server' })).status, 400)
})
