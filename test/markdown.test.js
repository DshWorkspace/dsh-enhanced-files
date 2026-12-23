import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fromMarkdown } from 'mdast-util-from-markdown'
import { parseFragment } from 'parse5'
import { htmlMarkdown } from '../src/markdown-html.js'

function convert(html) {
  const refs = []
  const text = htmlMarkdown(html, ref => 'item-' + refs.push(ref), url => url.startsWith('https://') ? url : undefined)
  return { refs, text }
}

test('HTML 图片属性按文字保留，不能在 Markdown 中插入链接或扩大属性范围', () => {
  const alt = '](bad.md) ![hello & <world>'
  const { refs, text } = convert('<img src="../图 片.svg" alt="' + alt +
    '" title="a &amp; b" width="50%" height="18" onerror="alert(0)" style="display:none">')
  assert.deepEqual(refs, [{ image: {
    src: '../图 片.svg', svg: false, width: '50%', height: 18, title: 'a & b',
  } }])
  const nodes = fromMarkdown(text).children[0].children
  assert.equal(nodes.length, 1)
  assert.equal(nodes[0].type, 'image')
  assert.equal(nodes[0].alt, alt)
})

test('居中图片链接与换行复用 Markdown，拒绝的链接只留下图片', () => {
  const { refs, text } = convert('<p align="CENTER"><a href="https://example.org"><img src="a.png"></a>' +
    '<br/><a href="javascript:bad()"><img src="b.png"></a></p>')
  const children = fromMarkdown(text).children[0].children
  assert.equal(refs.at(-1).center, true)
  assert.equal(children[1].url, 'https://example.org')
  assert.equal(children[1].children[0].type, 'image')
  assert.equal(children[2].type, 'break')
  assert.equal(children[3].type, 'image')
})

test('SVG 仅保留本图内容、渐变和内部引用，不带出脚本、事件、外部资源或 CSS', () => {
  const { refs } = convert('<svg viewBox="0 0 10 10" onload="bad()"><defs><linearGradient id="paint">' +
    '<stop style="stop-color:red;opacity:0.7" /></linearGradient><circle id="dot"/></defs>' +
    '<use xlink:href="#dot"/><rect fill="url(#paint)" onclick="bad()"/>' +
    '<text>你好 &amp; Hello</text><path style="fill:url(https://example.org/paint);stroke:blue"/>' +
    '<image href="https://example.org/picture"/><use href="https://example.org/#a"/>' +
    '<style>@import "https://example.org"</style><script>bad()</script>' +
    '<foreignObject><iframe src="https://example.org"></iframe></foreignObject></svg>')
  const source = decodeURIComponent(refs[0].image.src.split(',')[1])
  const svg = parseFragment(source).childNodes[0]
  const props = node => Object.fromEntries(node.attrs.map(attr => [attr.name, attr.value]))
  assert.equal(props(svg).viewBox, '0 0 10 10')
  assert.equal(props(svg.childNodes[0].childNodes[0].childNodes[0])['stop-color'], 'red')
  assert.equal(props(svg.childNodes[1]).href, '#dot')
  assert.equal(props(svg.childNodes[2]).fill, 'url(#paint)')
  assert.equal(svg.childNodes[3].childNodes[0].value, '你好 & Hello')
  assert.deepEqual(props(svg.childNodes[4]), { stroke: 'blue' })
  assert.doesNotMatch(source, /bad\(|example\.org|foreignObject|script|style|onload|onclick/)
})

test('未闭合的容器和 SVG 保留原始片段，避免分页时展示半幅图', () => {
  for (const partial of ['<div align="center"><img src="a.png"/>', '<svg>\n<path d="M0 0"/>', '<a href="x"><img src="abc">']) {
    assert.deepEqual(convert(partial), { text: undefined, refs: [] })
  }
})
