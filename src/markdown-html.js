import { parseFragment, serializeOuter } from 'parse5'

// parse5 只解析内存中的节点。SVG 最终作为独立图片解码，既不挂到页面也不创建可导航的文档。
const shapes = new Set([
  'svg', 'title', 'desc', 'g', 'defs', 'symbol', 'use', 'path', 'circle', 'ellipse', 'rect', 'line', 'polyline',
  'polygon', 'text', 'textPath', 'tspan', 'linearGradient', 'radialGradient', 'stop', 'pattern', 'clipPath',
  'mask', 'marker', 'filter', 'feGaussianBlur', 'feOffset', 'feBlend', 'feColorMatrix', 'feDropShadow',
])

function cleanSvg(node) {
  // 常见绘图工具把颜色写在 style 中。提取绘制属性后移除整段 CSS。
  const style = node.attrs.find(attr => attr.name === 'style')?.value
  for (const declaration of style?.split(';') ?? []) {
    const paint = /^\s*(fill|stroke|stroke-width|fill-opacity|stroke-opacity|opacity|stop-color|stop-opacity|color)\s*:\s*(.+?)\s*$/i.exec(declaration)
    if (!paint) continue
    const name = paint[1].toLowerCase()
    node.attrs = node.attrs.filter(attr => attr.name !== name)
    node.attrs.push({ name, value: paint[2] })
  }
  node.attrs = node.attrs.filter(({ name, value, prefix }) => {
    if (name === 'href') return /^#[^\s]+$/.test(value)
    if (prefix || /^on/i.test(name) || ['style', 'xmlns', 'src'].includes(name)) return false
    // 保留渐变、剪裁、滤镜等对本图定义的引用。
    return !/url\s*\(|\\|\/\*/i.test(value) || /^url\(\s*#[\w.-]+\s*\)$/i.test(value)
  })
  node.childNodes = node.childNodes.filter(child => child.nodeName === '#text' || shapes.has(child.tagName))
  for (const child of node.childNodes) if (child.tagName) cleanSvg(child)
}

function svgSource(node) {
  cleanSvg(node)
  node.attrs.push({ name: 'xmlns', value: 'http://www.w3.org/2000/svg' },
    { name: 'xmlns:xlink', value: 'http://www.w3.org/1999/xlink' })
  return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(serializeOuter(node))
}

function dimension(value) {
  if (/^\d+(?:\.\d+)?(?:px|%)?$/.test(value)) return /^\d+(?:\.\d+)?$/.test(value) ? Number(value) : value
}

// HTML 的文字和属性不能成为第二次 Markdown 解析时的新标记。
function literal(text) {
  return text.replace(/[!-/:-@[-\x60{-~]/g, char => '&#' + char.charCodeAt(0) + ';')
}

/** 只把完整的受支持片段投影为原生 Markdown。保留图片尺寸和可见文字，其他属性不进入页面。 */
export function htmlMarkdown(source, remember, link) {
  const fragment = parseFragment(source, { sourceCodeLocationInfo: true })
  const original = node => node.sourceCodeLocation
    ? source.slice(node.sourceCodeLocation.startOffset, node.sourceCodeLocation.endOffset) : ''
  function render(node) {
    if (node.nodeName === '#text') return literal(node.value.replace(/\s+/g, ' '))
    const tag = node.tagName
    if (!tag) return literal(original(node))
    const attrs = Object.fromEntries(node.attrs.map(({ name, value }) => [name, value]))
    if (tag === 'br') return '\\\n'
    if (tag === 'img' || tag === 'svg') {
      const alt = attrs.alt ?? attrs['aria-label'] ?? (tag === 'svg'
        ? node.childNodes.find(child => child.tagName === 'title')?.childNodes[0]?.value : '') ?? ''
      const image = {
        src: tag === 'svg' ? svgSource(node) : attrs.src?.trim(), svg: tag === 'svg', title: attrs.title,
        width: dimension(attrs.width), height: dimension(attrs.height),
      }
      const label = literal(alt.replace(/[\r\n]+/g, ' '))
      return image.src ? '![' + label + '](' + remember({ image }) + ')' : label
    }
    if (tag === 'a') {
      const target = attrs.id ? '[](' + remember({ anchor: attrs.id }) + ')' : ''
      const children = node.childNodes.filter(child => child.nodeName !== '#text' || child.value.trim())
      if (!children.length && target) return target
      if (attrs.href && children.length && children.every(child => ['img', 'svg'].includes(child.tagName))) {
        const images = children.map(render).join(' ')
        const href = link(attrs.href.trim())
        return target + (href ? '[' + images + '](' + href + ')' : images)
      }
    }
    if ((tag === 'p' || tag === 'div') && attrs.align?.toLowerCase() === 'center') {
      const content = node.childNodes.map(render).join('').trim()
      return '\n\n[](' + remember({ center: true }) + ')' + content + '\n\n'
    }
    return literal(original(node))
  }

  // 没有配对结束标签时可能还在分页边界。保留原文，下一页到达后重新识别。
  if (fragment.childNodes.some(node => node.tagName && !['img', 'br'].includes(node.tagName)
    && !node.sourceCodeLocation?.endTag && !(node.tagName === 'svg' && !node.childNodes.length && original(node).endsWith('/>')))) return
  return fragment.childNodes.map(render).join('')
}
