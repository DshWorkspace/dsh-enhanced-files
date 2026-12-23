import { fromMarkdown } from 'mdast-util-from-markdown'
import { gfmFromMarkdown } from 'mdast-util-gfm'
import { gfm } from 'micromark-extension-gfm'
import { mathFromMarkdown } from 'mdast-util-math'
import { math } from 'micromark-extension-math'
import { cjkFriendlyStrong } from '@deepseek-ai/dsh-client-ui-primitives/src/client/markdown/cjkFriendlyStrong.ts'
import { windowsPathDestinations } from '@deepseek-ai/dsh-client-ui-primitives/src/client/markdown/windows-path-destinations.ts'
import { parseFileLink } from '@deepseek-ai/dsh-client-ui-primitives/src/client/markdown/file-link.ts'
import { splitFrontmatter } from '@deepseek-ai/dsh-client-ui-sidebar-documentpreview/src/client/markdown/frontmatter.ts'
import { htmlMarkdown } from './markdown-html.js'

// DSH 只把文件路径和行号传给 openFile。解析时记住目的地址的精确范围，
// 保留链接文字、标题、引用定义和尖括号等原始语法。
function destinations() {
  const extension = windowsPathDestinations()
  for (const [type, decode] of Object.entries(extension.exit)) {
    extension.exit[type] = function (token) {
      decode.call(this, token)
      this.stack.at(-1).destination = token
    }
  }
  return extension
}

function localLink(url) {
  const hash = url.indexOf('#')
  const file = parseFileLink(url)
  if (hash < 0 || file?.line || (hash > 0 && !file)) return file
  try {
    const fragment = decodeURIComponent(url.slice(hash + 1))
    return fragment ? { path: file?.path, fragment } : file
  } catch {
    return file
  }
}

/** 原生 MarkdownText 仍负责排版、代码和公式。临时标识只在当前文档的委托中解析，不作为文件读取。 */
export function prepareMarkdown(text, prefix) {
  const refs = new Map()
  const body = splitFrontmatter(text)?.body ?? text
  if (!(body.includes(']') && body.includes('#')) && !/<(?:img|svg|a|p|div|br)\b/i.test(body)) return { text, refs }
  const remember = value => {
    const token = prefix + refs.size + (value.path?.match(/\.[a-z0-9]+$/i)?.[0] ?? '')
    refs.set(token, value)
    return token
  }
  const link = url => {
    const file = localLink(url)
    if (file) return remember(file)
    if (/^https?:\/\//i.test(url) && URL.canParse(url)) {
      return '<' + new URL(url).href.replaceAll('&', '&amp;') + '>'
    }
  }
  const root = fromMarkdown(body, {
    extensions: [gfm({ singleTilde: false }), cjkFriendlyStrong(), math()],
    mdastExtensions: [gfmFromMarkdown(), mathFromMarkdown(), destinations()],
  })
  const edits = []
  const tags = []
  const definitions = new Map()
  const references = []
  function collect(node, singleLine = false) {
    // GFM 的表格行和 ATX 标题不能插入物理换行，保留字符引用直到原生解析完成。
    if (singleLine && node.type === 'html' && /^<br\s*\/?>$/i.test(node.value)) {
      edits.push({ start: node.position.start.offset, end: node.position.end.offset, value: '&#10;' })
      return
    }
    if (node.type === 'html' || node.type === 'code' || node.type === 'inlineCode') tags.push(node)
    if (node.type === 'definition' && !definitions.has(node.identifier)) definitions.set(node.identifier, node.url)
    if (node.type === 'linkReference') references.push(node)
    if (node.type === 'link' && node.destination && node.url.includes('#')) {
      const target = localLink(node.url)
      if (target?.fragment) edits.push({
        start: node.destination.start.offset, end: node.destination.end.offset, value: remember(target),
      })
    }
    const inline = singleLine || node.type === 'tableCell' || node.type === 'heading'
    node.children?.forEach(child => collect(child, inline))
  }
  collect(root)
  // 同一条定义也能用于图片。只替换链接标签之后的引用，保留图片目的地址。
  for (const node of references) {
    const target = localLink(definitions.get(node.identifier) ?? '')
    if (!target?.fragment) continue
    const label = node.children.at(-1)?.position.end.offset ?? node.position.start.offset + 1
    const start = body.indexOf(']', label) + 1
    edits.push({ start, end: node.position.end.offset, value: '(' + remember(target) + ')' })
  }

  // 行内标签或包含空行的 SVG 可能横跨多个节点。先配对再解析，不能跨过代码示例。
  const ends = new Map()
  const pending = new Map()
  for (let i = 0; i < tags.length; i++) {
    const node = tags[i]
    if (node.type !== 'html') {
      pending.clear()
      continue
    }
    const tag = /^<(svg|a|p|div)(?=[\s/>])/i.exec(node.value)?.[1].toLowerCase()
    if (tag) pending.set(tag, i)
    if (/^<(img|br)(?=[\s/>])/i.test(node.value) || (tag === 'svg' && node.value.endsWith('/>'))) ends.set(i, i)
    for (const match of node.value.matchAll(/<\/(svg|a|p|div)\s*>/gi)) {
      const close = match[1].toLowerCase()
      if (pending.has(close)) {
        ends.set(pending.get(close), i)
        pending.delete(close)
      }
    }
  }
  for (let i = 0; i < tags.length; i++) {
    if (!ends.has(i)) continue
    const start = tags[i].position.start.offset
    const last = ends.get(i)
    const end = tags[last].position.end.offset
    const value = htmlMarkdown(body.slice(start, end), remember, link)
    if (value === undefined) continue
    // 行尾已经有换行符时只为它补硬换行标记，避免再产生一个空段或裸反斜杠。
    if (value === '\\\n' && (end === body.length || body[end] === '\n')) {
      const continues = body[end] === '\n' && body[end + 1] && body[end + 1] !== '\n'
      edits.push({ start, end, value: continues ? '\\' : '' })
    } else edits.push({ start, end, value })
    i = last
  }
  const parts = [text.slice(0, text.length - body.length)]
  let offset = 0
  for (const edit of edits.sort((a, b) => a.start - b.start)) {
    if (edit.start < offset) continue
    parts.push(body.slice(offset, edit.start), edit.value)
    offset = edit.end
  }
  return { text: parts.join('') + body.slice(offset), refs }
}
