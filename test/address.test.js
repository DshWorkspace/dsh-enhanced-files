import assert from 'node:assert/strict'
import { test } from 'node:test'
import { addressLevels, folderInput, inspectAddress } from '../src/path.js'

test('相对输入同时补全当前目录和项目根，直接回车仍从当前目录解析', () => {
  const levels = text => addressLevels(text, '/repo/src', '/repo', '/home/user')
  assert.deepEqual(levels('./src/docs'), [
    { root: '/repo/src', path: '/repo/src/src', prefix: 'docs', fromProject: false },
    { root: '/repo', path: '/repo/src', prefix: 'docs', fromProject: true },
  ])
  assert.equal(folderInput('./src/docs', '/repo/src'), '/repo/src/src/docs')
  assert.deepEqual(levels('~/st'), [{ root: '/home/user', path: '/home/user', prefix: 'st', fromProject: false }])
  assert.deepEqual(levels('/repo/src/linked/'), [{ root: '/repo/src', path: '/repo/src/linked', prefix: '', fromProject: false }])
  assert.deepEqual(levels('.git')[0], { root: '/repo/src', path: '/repo/src', prefix: '.git', fromProject: false })
  assert.deepEqual(levels(''), [])
})

test('补全过程保留尚未闭合的引号内路径和末段空格，WSL 和 Windows 盘符用对应的绝对路径', () => {
  assert.deepEqual(addressLevels('"D:\\My Documents\\文 档 ', '/project', '/repo'), [
    { root: '/mnt/d/My Documents', path: '/mnt/d/My Documents', prefix: '文 档 ', fromProject: false },
  ])
  assert.deepEqual(addressLevels('"D:\\My Documents\\文 档"', 'D:\\'), [
    { root: 'D:\\', path: 'D:/My Documents', prefix: '文 档', fromProject: false },
  ])
})

test('先检查包含行号后缀的字面文件名，仅在缺失时尝试文件与行号', async () => {
  const files = new Map([['/src/file', 'file'], ['/src/file:42', 'file'], ['/src/docs', 'directory']])
  const signal = new AbortController().signal
  const check = path => inspectAddress(path, async request => {
    const type = files.get(request.path)
    return type ? { value: { type } } : { status: 404 }
  }, signal)
  assert.deepEqual(await check('/src/file:42'), { path: '/src/file:42', kind: 'file' })
  for (const spec of [':18', '#L18']) {
    assert.deepEqual(await check('/src/file' + spec), { path: '/src/file', kind: 'file', line: 18 })
  }
  assert.equal(await check('/src/docs:18'), undefined)
  assert.equal(await check('/src/missing'), undefined)
  let requests = 0
  const denied = await inspectAddress('/src/file:9', async () => { requests++; return { status: 403 } }, signal)
  assert.equal(denied, undefined)
  assert.equal(requests, 1)
})
