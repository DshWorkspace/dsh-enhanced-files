import { parse } from 'parse5'

const types = { png: 'png', gif: 'gif', jpg: 'jpeg', jpeg: 'jpeg', svg: 'svg+xml', webp: 'webp', avif: 'avif', bmp: 'bmp', ico: 'x-icon' }
// 与 DSH packHtml 的静态资源预算一致。总量还要计算重复引用展开后的 HTML 字节数。
const maxBytes = 4 * 1024 * 1024
const maxDocument = 32 * 1024 * 1024
const maxAssets = 64

/** 仅在原始 HTML 的属性范围内替换。解析不创建真实 DOM，不加载外链，也不重排脚本和文档头。 */
export function imageSources(text) {
  const document = parse(text, { sourceCodeLocationInfo: true })
  const nodes = [document]
  const sources = []
  while (nodes.length) {
    const node = nodes.pop()
    if (node.tagName === 'base' && node.attrs.some(attr => attr.name === 'href')) return []
    if (node.tagName === 'img') {
      const location = node.sourceCodeLocation?.attrs?.src
      const src = node.attrs.find(attr => attr.name === 'src')?.value.trim()
      if (!location || !src) continue
      const reference = src.split(/[?#]/, 1)[0]
      let path
      try { path = decodeURIComponent(reference) } catch { continue }
      if (/^(?:[a-z][\w+.-]*:|\/)|[\\\0]/i.test(path)) continue
      const extension = /\.([a-z0-9]+)$/i.exec(path)?.[1].toLowerCase()
      if (!Object.hasOwn(types, extension)) continue
      sources.push({ ...location, reference, path, type: 'image/' + types[extension] })
    }
    if (node.childNodes) for (let i = node.childNodes.length - 1; i >= 0; i--) nodes.push(node.childNodes[i])
  }
  return sources.sort((a, b) => a.startOffset - b.startOffset)
}

// 浏览器必须能按图片解码，普通文本即使使用图片后缀也不会被传给沙箱文档。
async function dataUrl(data, type) {
  const reader = new FileReader()
  const url = await new Promise((resolve, reject) => {
    reader.onload = () => resolve(reader.result)
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(new Blob([data], { type }))
  })
  const image = new Image()
  image.src = url
  await image.decode()
  return url
}

// 相对路径可以返回项目上层，但不能越出工作区。外部文档使用其自身目录作为边界。
function inside(path, depth) {
  for (const part of path.split('/')) {
    if (part === '..') {
      if (depth === 0) return false
      depth--
    } else if (part && part !== '.') depth++
  }
  return true
}

/** 单张图片读取失败时保留原引用。依赖以解码后的相对路径去重，读取仍由原生 reader 解析一次。 */
export async function inlineImages(data, read, signal, depth) {
  if (data.byteLength > maxDocument) return data
  const text = new TextDecoder('utf-8', { fatal: true }).decode(data)
  if (!/<img\b/i.test(text)) return data
  const results = new Map()
  const parts = []
  let budget = maxDocument - data.byteLength
  let offset = 0
  for (const source of imageSources(text)) {
    signal.throwIfAborted()
    const { path, reference, type, startOffset, endOffset } = source
    if (!inside(path, depth)) continue
    if (!results.has(path)) {
      if (results.size >= maxAssets) continue
      results.set(path, null)
      try {
        const file = await read(reference, signal)
        if (file.data.length > maxBytes || file.data.length > budget) continue
        results.set(path, await dataUrl(file.data, type))
      } catch {
        signal.throwIfAborted()
      }
    }
    signal.throwIfAborted()
    const url = results.get(path)
    if (!url || url.length + 6 > budget) continue
    budget -= url.length + 6
    parts.push(text.slice(offset, startOffset), 'src="', url, '"')
    offset = endOffset
  }
  if (!parts.length) return data
  parts.push(text.slice(offset))
  return new TextEncoder().encode(parts.join(''))
}
