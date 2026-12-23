import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import Slugger from 'github-slugger'
import { MarkdownDelegateProvider } from '@deepseek-ai/dsh-client-ui-primitives'
import { fileAddressFor, pathPartsOf, resolveWorkspacePath } from '@deepseek-ai/dsh-util-workspace-path'
import { markdownImageUrl } from '@deepseek-ai/dsh-client-ui-sidebar-documentpreview/src/client/markdown/path-images.ts'
import { hostFileOf } from '@deepseek-ai/dsh-client-ui-sidebar-documentpreview/src/client/rpc.ts'
import { lastLineLoaded, markLine } from '@deepseek-ai/dsh-client-ui-sidebar-documentpreview/src/client/text/lines.ts'
import { folderSteps } from './path.js'
import { middleClick } from './path-menu.js'
import { name } from './preferences.js'
import { prepareMarkdown } from './markdown-source.js'
import './markdown-preview.css'

const markdownId = '@deepseek-ai/dsh-client-ui-sidebar-documentpreview/markdown'
const visited = new WeakMap()

// 锚点属于当前预览，不给页面写全局 id。显式锚点优先，标题按出现顺序去重。
function findAnchor(root, fragment) {
  for (const marker of root.querySelectorAll('[data-markdown-anchor]')) {
    if (marker.dataset.markdownAnchor !== fragment) continue
    const block = marker.parentElement
    return block.matches('p') && !block.innerText.trim() ? block.nextElementSibling ?? block : block
  }
  const slugger = new Slugger()
  for (const heading of root.querySelectorAll('h1,h2,h3,h4,h5,h6')) {
    if (slugger.slug(heading.textContent.trim().replaceAll('\n', ' ')) === fragment) return heading
  }
}

// DSH 卸载后台标签的正文，保留分页和滚动位置。仅对新的导航请求定位一次。
function useAnchor(ctx, owner, tab, content, root) {
  const state = owner.useStore(store => store.byTab[tab.id])
  const { params, revision } = tab.navigation
  const [pending, setPending] = useState()
  useEffect(() => {
    const fragment = params?.markdownAnchor
    if (fragment && visited.get(tab.signal) !== revision) {
      visited.set(tab.signal, revision)
      setPending({ fragment, revision })
    }
  }, [params, revision, tab.signal])

  useEffect(() => {
    if (!pending || pending.revision !== revision || tab.signal.aborted) return
    const row = findAnchor(root.current, pending.fragment)
    if (!row && !content.eof) {
      if (!state.loading && !state.failure) {
        owner.loadPage(tab.id, hostFileOf(tab.contentId), lastLineLoaded(content.pages) + 1, tab.signal, state.observedVersion)
      }
      return
    }
    setPending(undefined)
    if (!row) {
      ctx.contextMenus.notify(ctx.locale.bind(name)('anchorMissing'), false)
      return
    }
    const body = root.current.closest('[data-textpreview-body]')
    body.scrollTop += row.getBoundingClientRect().top - body.getBoundingClientRect().top
    markLine(body, row, pending.fragment)
  }, [pending, revision, content, state.loading, state.failure, state.observedVersion, tab, owner.loadPage, ctx, root])

  return useCallback(fragment => setPending(fragment ? { fragment, revision } : undefined), [revision])
}

// 原生 MarkdownImage 把委托属性附到 img 上。局部替换图片来源和尺寸，继续沿用原生懒加载与失败反馈。
function imageProps(image, path, url) {
  const { src, svg, width, height, title } = image
  let resolved
  if (svg || /^https?:\/\//i.test(src)) resolved = src
  else {
    const media = markdownImageUrl(document.baseURI, path, src)
    if (media) resolved = media + '&load=' + new URL(url).searchParams.get('load')
  }
  return { src: resolved, title, style: { width, height }, 'data-markdown-image': '' }
}

// 点击、后台打开和菜单使用同一个绝对路径，文件是否存在由原有预览和菜单按需查询。
function markdownDelegate(sessionId, tab, path, refs, getTriggerProps, jump, background) {
  const directory = pathPartsOf(path).directory

  function destination(key, line) {
    const ref = refs.get(key)
    const file = ref ?? { path: key, line }
    if (!file.path) return file
    const absolute = resolveWorkspacePath(directory, file.path)
    return { ...file, path: folderSteps(absolute).at(-1)?.path ?? absolute }
  }

  function open(target, behind = false) {
    const { path: file, fragment, line } = target
    if (!file || (file === path && fragment && !behind)) return jump(fragment)
    const params = fragment ? { markdownAnchor: fragment } : line ? { line } : undefined
    if (behind) return background(file, params)
    jump()
    tab.actions.openResource(fileAddressFor(sessionId, directory, file), { params })
  }

  function trigger(item) {
    const ref = refs.get(item.path)
    if (item.kind === 'image') return ref?.image ? imageProps(ref.image, path, item.url) : undefined
    if (item.kind !== 'file') return
    // 空链接只为原生正文标记位置或居中段落，不显示图标，也不参与键盘导航。
    if (ref?.anchor || ref?.center) return {
      hidden: true, disabled: true, title: undefined, 'data-markdown-anchor': ref.anchor, 'data-markdown-center': ref.center,
    }
    const target = destination(item.path, item.line)
    if (!target.path) return { title: '#' + target.fragment }
    const value = { sessionId, path: target.path, line: target.line }
    return {
      ...getTriggerProps({ kind: 'file', value }),
      ...middleClick(() => open(target, true)),
      title: target.path + (target.fragment ? '#' + target.fragment : ''),
    }
  }
  return { openFile: (key, options) => open(destination(key, options?.line)), getTriggerProps: trigger }
}

function MarkdownPreview({ ctx, owner, info, path, background, input, render }) {
  const { tab } = info
  const { content } = input
  const { sessionId } = owner
  const root = useRef(null)
  const jump = useAnchor(ctx, owner, tab, content, root)
  const { getTriggerProps } = owner.useContextMenu()
  const prefix = 'dsh-md-' + useId().replaceAll(':', '') + '-'
  const { text, refs } = useMemo(() => prepareMarkdown(content.text, prefix), [content.text, prefix])
  // 外层预览随滚动记录频繁更新，委托保持稳定才不会让每个链接和图片重渲染。
  const delegate = useMemo(() => markdownDelegate(sessionId, tab, path, refs, getTriggerProps, jump, background),
    [sessionId, tab, path, refs, getTriggerProps, jump, background])

  // 原生流式渲染在 EOF 之前禁用本地链接。已读取的页面按完整正文显示，分页状态仍归外层 TextPreview。
  return <div ref={root} data-enhanced-markdown="">
    <MarkdownDelegateProvider {...delegate}>
      {render({ ...input, content: { ...content, text, eof: true } })}
    </MarkdownDelegateProvider>
  </div>
}

/** 只包装当前文档所选的 Markdown 正文，沿用所属标签的文件读取、导航和原生渲染器。 */
export function markdownSlots(ctx, owner, info, path, background) {
  return (slot, input, options) => {
    if (slot !== 'sidebar.right.tab.document' || options?.entryKey !== markdownId || input.content.kind !== 'text') {
      return owner.renderSlot(slot, input, options)
    }
    return <MarkdownPreview ctx={ctx} owner={owner} info={info} path={path} background={background} input={input}
      render={next => owner.renderSlot(slot, next, options)} />
  }
}
