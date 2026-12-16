import assert from 'node:assert/strict'
import { test } from 'node:test'
import { associationCache } from '../src/associations.js'

test('Windows 同扩展名共享查询，使用者关闭不取消另一处，过期只刷新一次', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: 1 })
  const requests = []
  const cache = associationCache((path, signal) => new Promise(resolve => requests.push({ path, signal, resolve })), true)
  const first = new AbortController()
  const a = cache.read('/mnt/c/pkg.ZIP', first.signal)
  const b = cache.read('/home/pkg.zip')
  first.abort()
  assert.equal(requests.length, 1)
  assert.equal(requests[0].signal.aborted, false)
  requests[0].resolve([{ id: 'zip' }])
  assert.equal(await a, null)
  assert.deepEqual(await b, [{ id: 'zip' }])
  assert.deepEqual(await cache.read('/p/2.ZIP'), await b)
  assert.equal(requests.length, 1)
  assert.equal(cache.peek('/p/x.7z'), undefined)
  t.mock.timers.tick(300001)
  const c = cache.read('/p/new.zip')
  const d = cache.read('/p/next.ZIP')
  assert.deepEqual(cache.peek('/p/file.zip'), await b)
  assert.equal(requests.length, 2)
  requests[1].resolve([{ id: 'new' }])
  assert.deepEqual(await c, [{ id: 'new' }])
  assert.deepEqual(await d, await c)
})

test('失败后重试，空结果可复用，无后缀和其他平台按路径隔离，最多保留 64 项', async () => {
  let count = 0
  const query = async () => ++count === 1 ? null : []
  const cache = associationCache(query, true)
  assert.equal(await cache.read('one/.env'), null)
  assert.deepEqual(await cache.read('one/.env'), [])
  await cache.read('one/.env')
  await cache.read('two/.env')
  assert.equal(count, 3)
  const linux = associationCache(query, false)
  for (let i = 0; i < 65; i++) await linux.read('/p/'+i+'.txt')
  assert.equal(count, 68)
  assert.equal(linux.peek('/p/0.txt'), undefined)
  assert.deepEqual(linux.peek('/p/1.txt'), [])
})

test('连接重置后中断请求，迟到结果不能覆盖新主机的记录', async () => {
  const pending = Promise.withResolvers()
  let scope
  const cache = associationCache((_, signal) => {
    if (scope) return Promise.resolve([{ id: 'next' }])
    scope = signal
    return pending.promise
  }, true)
  const old = cache.read('test.7z')
  cache.clear()
  assert.ok(scope.aborted)
  const current = await cache.read('other.7z')
  pending.resolve([{ id: 'old' }])
  assert.equal(await old, null)
  assert.deepEqual(cache.peek('test.7z'), current)
})
