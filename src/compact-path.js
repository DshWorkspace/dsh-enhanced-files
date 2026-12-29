import { pathPartsOf } from '@deepseek-ai/dsh-util-workspace-path'
import { pathRootLength } from './path.js'

const characters = new Intl.Segmenter(undefined, { granularity: 'grapheme' })

/** 保留最近的父级和末级。从最左边开始依次取两个可见字符，足够放下就停止。 */
export function compactPath(path, fits) {
  if (fits(path)) return path
  const { directory } = pathPartsOf(path)
  const root = pathRootLength(path)
  let prefix = ''
  let offset = 0
  for (const match of directory.matchAll(/[^/\\]+/g)) {
    const [part] = match
    const { index } = match
    if (index < root || part.length <= 2) continue
    const segments = characters.segment(part)
    const first = segments.containing(0).segment
    const second = segments.containing(first.length)?.segment
    if (!second || first.length + second.length === part.length) continue
    prefix += path.slice(offset, index) + first + second
    offset = index + part.length
    const next = prefix + path.slice(offset)
    if (fits(next)) return next
  }
  const short = prefix + path.slice(offset)
  // 极窄分栏仍保留根和末级。优先省去较远的父层，放不下末级时交给原生从左侧裁切。
  const base = root || /^(?:~[/\\]|[/\\]|(?:\.{1,2}[/\\])+)/.exec(short)?.[0].length || 0
  const parent = pathPartsOf(short).directory
  for (const match of parent.slice(base).matchAll(/[/\\]/g)) {
    const next = short.slice(0, base) + '…' + short.slice(base + match.index)
    if (fits(next)) return next
  }
  return short
}

/** 只对 PathLabel 已格式化的父目录做视觉压缩。用独立属性显示前缀，避免与
 * DSH 和简化路径插件相互覆写文字或 title。最后一级始终由原生标签绘制。
 */
export function installCompactPath(container) {
  const window = container.ownerDocument.defaultView
  let measure
  function render(anchor) {
    const text = anchor.firstElementChild
    if (!text || text.childElementCount !== 2) {
      if (text) delete text.dataset.compactDirectory
      return
    }
    const style = window.getComputedStyle(anchor)
    const width = anchor.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)
    if (width <= 0 || (!text.hasAttribute('data-compact-directory') && text.offsetWidth <= width)) return

    // 同一浮层共用字体测量与观察器，不在每次尝试缩短一层时重排页面。
    measure ??= anchor.ownerDocument.createElement('canvas').getContext('2d')
    if (!measure) return
    measure.font = style.font || [style.fontWeight, style.fontSize, style.fontFamily].join(' ')
    const path = text.textContent
    const result = compactPath(path, value => measure.measureText(value).width <= width)
    if (result === path) delete text.dataset.compactDirectory
    else text.dataset.compactDirectory = pathPartsOf(result).directory
  }
  const labels = () => container.matches('[data-path-label]') ? [container] : container.querySelectorAll('[data-path-label]')
  const resize = new window.ResizeObserver(records => {
    for (const { target } of records) render(target)
  })
  function observe() {
    resize.disconnect()
    for (const item of labels()) resize.observe(item)
  }
  const change = new window.MutationObserver(records => {
    const dirty = new Set()
    for (const record of records) {
      const anchor = record.target.parentElement?.closest('[data-path-label]')
      if (anchor) dirty.add(anchor)
      else if (record.type === 'childList') return observe()
    }
    for (const anchor of dirty) render(anchor)
  })
  change.observe(container, { childList: true, subtree: true, characterData: true })
  observe()
  return () => {
    resize.disconnect()
    change.disconnect()
    for (const anchor of labels()) anchor.firstElementChild?.removeAttribute('data-compact-directory')
  }
}
