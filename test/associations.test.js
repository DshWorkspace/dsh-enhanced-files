import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { associationCache } from '../src/associations.js'

const day = 24 * 60 * 60 * 1000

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
  t.mock.timers.tick(day - 1)
  assert.equal(await cache.read('/p/a.zip'), await b)
  assert.equal(requests.length, 1)
  t.mock.timers.tick(1)
  assert.equal(requests.length, 1)
  // 刷新未完成也能立即使用上次的列表。同一轮触发的读取只产生一次后台查询。
  assert.equal(await cache.read('/p/new.zip'), await b)
  assert.equal(await cache.read('/p/next.ZIP'), await b)
  assert.equal(requests.length, 2)
  const refreshed = [{ id: 'new' }]
  requests[1].resolve(refreshed)
  await setImmediate()
  assert.equal(await cache.read('/p/file.ZIP'), refreshed)
  assert.equal(requests.length, 2)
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

test('自动刷新失败后沿用旧值一天，到期再次访问可更新空列表', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: 1 })
  let count = 0
  const cache = associationCache(async () => {
    count++
    if (count === 1) return []
    if (count === 2) throw new Error('desktop disconnected')
    if (count === 3) return null
    return [{ id: 'registered' }]
  }, true)
  assert.deepEqual(await cache.read('test.7z'), [])
  t.mock.timers.tick(day)
  assert.deepEqual(await cache.read('test.7z'), [])
  await setImmediate()
  t.mock.timers.tick(day - 1)
  assert.deepEqual(await cache.read('new.7Z'), [])
  assert.equal(count, 2)
  t.mock.timers.tick(1)
  assert.deepEqual(await cache.read('test.7z'), [])
  await setImmediate()
  assert.deepEqual(cache.peek('new.7Z'), [])
  assert.equal(count, 3)
  t.mock.timers.tick(day)
  assert.deepEqual(await cache.read('test.7z'), [])
  await setImmediate()
  assert.deepEqual(await cache.read('new.7Z'), [{ id: 'registered' }])
  assert.equal(count, 4)
})

test('浏览器写入失败后，后台重查失败仍保留本页较新的列表', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: 1 })
  const old = { apps: [{ id: 'old' }], until: day }
  const storage = {
    answers: new Map([['ext:.zip', old]]),
    key: key => key,
    synchronize: (_, run) => run(old),
    async save() { throw new Error('quota exceeded') },
  }
  let count = 0
  const cache = associationCache(async () => ++count === 1 ? [{ id: 'new' }] : null, true, storage)
  t.mock.timers.tick(day)
  assert.deepEqual(await cache.read('first.zip'), old.apps)
  await setImmediate()
  const current = cache.peek('first.zip')
  assert.deepEqual(current, [{ id: 'new' }])
  t.mock.timers.tick(day)
  assert.equal(await cache.read('second.zip'), current)
  await setImmediate()
  assert.equal(count, 2)
  assert.equal(cache.peek('first.zip'), current)
})
