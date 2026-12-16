import test from 'node:test'
import assert from 'node:assert/strict'
import { imageSources, inlineImages } from '../src/local-images.js'

const encoder = new TextEncoder()

test('图片解析只接受直接声明的本地相对来源，保留未改写的文档结构', () => {
  const body = [
    '<script>const sample = \'<img src="ignored.jpg">\'</script>',
    '<!-- <img src="comment.svg"> -->',
    '<img alt="图" src="../a%20b.svg?theme=x">',
    '<img src="https://host/path.png"><img src="//host/path.png"><img src="data:image/png;base64,AA">',
    '<img src="%2Fprivate.jpg"><img src="file%3Asecret.jpg"><img src="..%5Csecret.png"><img src="x.gif%00.png">',
    '<img srcset="ignored.png 1x"><img src="bad%foo.png"><img src="./x.PNG#crop">',
  ].join('')
  const sources = imageSources(body)
  assert.deepEqual(sources.map(source => source.path), ['../a b.svg', './x.PNG'])
  assert.deepEqual(sources.map(source => body.slice(source.startOffset, source.endOffset)), [
    'src="../a%20b.svg?theme=x"', 'src="./x.PNG#crop"',
  ])
  assert.deepEqual(imageSources(body + '<base href="https://example.com/">'), [])
})

test('图片读取遵循文档边界，重复失败、超限和取消都不破坏原始 HTML', async () => {
  const calls = []
  const read = async path => {
    calls.push(path)
    if (path === 'large.gif') return { data: new Uint8Array(4 * 1024 * 1024 + 1) }
    throw new Error('missing')
  }
  const data = encoder.encode('<img src="../missing.jpg"><img src="../missing.jpg?size=20"><img src="large.gif"><img src="../../private.png">')
  assert.equal(await inlineImages(data, read, new AbortController().signal, 1), data)
  assert.deepEqual(calls, ['../missing.jpg', 'large.gif'])
  const controller = new AbortController()
  await assert.rejects(inlineImages(data, async () => { controller.abort(); throw controller.signal.reason }, controller.signal, 1), { name: 'AbortError' })
})

test('不会因页面含有大量无效图片而无限制继续读文件', async () => {
  const data = encoder.encode(Array.from({ length: 80 }, (_, n) => '<img src="a' + n + '.png">').join(''))
  let count = 0
  await inlineImages(data, async () => { count++; throw new Error('missing') }, new AbortController().signal, 0)
  assert.equal(count, 64)
})
