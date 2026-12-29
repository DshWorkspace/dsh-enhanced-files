import { useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { createContextMenuBindings } from '@deepseek-ai/dsh-client-ui-context-menu/src/client/trigger.ts'
import { DropZone, ReferenceIconRegular, writeClipboard } from '@deepseek-ai/dsh-client-ui-primitives'
import { name } from './preferences.js'
import { openTarget } from './open-target.js'
import { referenceAction } from './tree-references.js'
import './multiselect.css'

const selectionType = name + '.selection'

// 只在执行下载时逐项解析原生菜单。文件存在性、权限、字节读取与保存都由原生操作负责。
async function download(ctx, sessionId, files, current) {
  let skipped = false
  for (const { path } of files) {
    if (!current()) return
    const menu = ctx.contextMenus.resolve({ kind: 'file', value: { sessionId, path } })
    try {
      await menu.ready
      if (!current()) return
      const action = menu.source.getSnapshot().find(entry => entry.id === 'file-actions.file/download')
      if (!action || action.disabled) skipped = true
      else menu.select(action.id)
    } finally { menu.dispose() }
  }
  if (skipped) throw new Error('Download unavailable')
}

/** 拖动数据只标记操作类型，实际路径和输入框绑定留在当前页面。 */
function installDrop(ctx, selection) {
  const drag = createSnapshotStore(undefined)
  const end = () => drag.set(undefined)
  ctx.effect(() => {
    selection.start = (event, sessionId, items) => {
      const card = document.querySelector('[data-conversation-session="' + CSS.escape(sessionId) + '"] [data-composer-card]')
      if (!card?.querySelector('[data-composer-input][contenteditable="true"]')) return false
      const rect = card.getBoundingClientRect()
      if (!card.contains(document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2))) return false
      const action = referenceAction(ctx, sessionId, items)
      if (action.disabled) return false
      event.dataTransfer.effectAllowed = 'copy'
      event.dataTransfer.setData('application/x-dsh-enhanced-files', 'reference')
      drag.set({ action, rect, card })
      return true
    }
    const stop = ctx.sidebarRight.mounted.subscribe(end)
    const reset = ctx.on('connection/reset', end)
    return () => { stop(); reset(); end(); delete selection.start }
  })
  ctx.slots.inject('shell.overlay', () => ctx.slots.register({ name: 'shell.overlay', id: selectionType },
    function ReferenceDrop({ useDocumentPortal }) {
      const Portal = useDocumentPortal()
      const active = useSyncExternalStore(drag.subscribe, drag.getSnapshot)
      useLayoutEffect(() => {
        if (!active) return
        // 行可能在拖动中随刷新卸载，浏览器不会再向文档冒泡 dragend。
        const move = event => { if (!event.buttons) end() }
        const events = [['dragend', end], ['drop', end], ['mousemove', move]]
        for (const [type, close] of events) window.addEventListener(type, close)
        return () => { for (const [type, close] of events) window.removeEventListener(type, close) }
      }, [active])
      if (!active) return null
      const { action, rect, card } = active
      function drop() {
        end()
        if (!selection.enabled() || !card.isConnected) return
        try { action.run() } catch { ctx.contextMenus.notify(action.failureLabel, false) }
      }
      return <Portal><DropZone quiet raised rect={rect} label={action.label}
        icon={<ReferenceIconRegular kind="file" size={20} />} onDrop={drop} /></Portal>
    }))
}

/** 只有右击已选中的多项时才使用独立目标。普通行继续走 DSH 的菜单与插件扩展。 */
export function installMultiSelect(ctx, access, t) {
  const enabled = () => access.getSnapshot().enabled
  const bindings = createContextMenuBindings((target, point) => ctx.contextMenus.open(target, point), enabled)
  const selection = { enabled, subscribe: access.subscribe, bindings }
  ctx.effect(() => ctx.contextMenus.register({
    id: selectionType, target: selectionType, order: 100, observe: () => [access],
    resolve({ sessionId, paneId, items }) {
      const current = () => enabled() && ctx.sidebarRight.mounted.getSnapshot() === sessionId
      if (!current()) return []
      const count = String(items.length)
      const files = items.filter(item => item.kind === 'file')
      const actions = [
        {
          id: 'copy', label: t('selectionCopy', { count }), icon: { key: 'open-in-app.copy' },
          async run() {
            if (!current()) return
            const done = await writeClipboard(items.map(item => item.path).join('\n'))
            ctx.contextMenus.notify(t(done ? 'quickCopied' : 'quickCopyFailed'), done)
          },
        },
        {
          id: 'open', label: t('selectionOpen', { count }), icon: { key: 'open-in-app.sidebar' },
          run() { if (current()) for (const item of items) openTarget(ctx, sessionId, item, 'background', paneId) },
        },
      ]
      if (files.length) actions.push({
        id: 'download', label: t('selectionDownload', { count: String(files.length) }), icon: { key: 'file-actions.download' },
        failureLabel: t('selectionMissing'), run: () => download(ctx, sessionId, files, current),
      })
      return actions
    },
  }))
  ctx.inject(['conversation'], scope => {
    installDrop(scope, selection)
    scope.effect(() => scope.contextMenus.register({
      id: selectionType + '.draft', target: selectionType, order: 200, observe: () => [access],
      resolve: ({ sessionId, items }) => enabled() ? [referenceAction(scope, sessionId, items)] : [],
    }))
  })
  return selection
}

// 按 FileTree 实际显示的顺序计算选区，包含展开的子项，排除收起、过滤和不可操作的行。
function visibleRows(container) {
  return Array.from(container.querySelectorAll('[data-file-selectable]'), button => {
    const { filesEntry: kind, filesPath: path } = button.closest('[data-files-entry]').dataset
    return { path, kind }
  })
}

function Selection({ input, rowMenu, children }) {
  const { selection, sessionId, paneId } = rowMenu
  const [selected, setSelected] = useState(new Set())
  const anchor = useRef()
  const host = useRef(null)
  const hasSelection = selected.size > 0
  useLayoutEffect(() => {
    if (!hasSelection) return
    const body = host.current.closest('[data-files-body]')
    function blank(event) {
      if (!event.target.closest('[data-files-entry]')) setSelected(new Set())
    }
    body.addEventListener('click', blank)
    return () => body.removeEventListener('click', blank)
  }, [hasSelection])

  function select(event, path) {
    const toggle = event.metaKey || event.ctrlKey
    if (!toggle && !event.shiftKey) {
      if (hasSelection) setSelected(new Set())
      anchor.current = path
      return
    }
    event.preventDefault()
    event.stopPropagation()
    const next = toggle ? new Set(selected) : new Set()
    if (event.shiftKey) {
      const order = visibleRows(host.current).map(item => item.path)
      const start = order.indexOf(anchor.current)
      const end = order.indexOf(path)
      if (start < 0) {
        anchor.current = path
        next.add(path)
      } else {
        for (const item of order.slice(Math.min(start, end), Math.max(start, end) + 1)) next.add(item)
      }
    } else {
      if (next.has(path)) next.delete(path)
      else next.add(path)
      anchor.current = path
    }
    setSelected(next)
  }

  function rowTriggerProps(entry, kind) {
    const original = input.rowTriggerProps(entry, kind)
    const { path } = entry
    const active = selected.has(path)
    const targets = () => active ? visibleRows(host.current).filter(item => selected.has(item.path)) : [{ path, kind }]
    function menu() {
      if (!active && hasSelection) setSelected(new Set())
      const items = targets()
      return items.length < 2 ? original : selection.bindings.getTriggerProps({
        kind: selectionType, value: { items, sessionId, paneId },
      })
    }
    return {
      ...original, 'data-file-selectable': '', 'aria-pressed': active,
      onClickCapture(event) {
        select(event, path)
        if (!event.defaultPrevented) original.onClickCapture?.(event)
      },
      onContextMenu(event) { menu().onContextMenu(event) },
      onKeyDown(event) {
        if (event.key === 'Escape' && hasSelection) {
          event.preventDefault()
          setSelected(new Set())
        } else if (event.key === 'ContextMenu' || (event.key === 'F10' && event.shiftKey)) menu().onKeyDown(event)
        else original.onKeyDown?.(event)
      },
      draggable: true,
      onDragStart(event) {
        if (!selection.start?.(event, sessionId, targets())) event.preventDefault()
      },
    }
  }
  return <div ref={host} style={{ display: 'contents' }}>{children({ ...input, rowTriggerProps })}</div>
}

export function SelectableTree({ input, rowMenu, children }) {
  const { selection } = rowMenu
  const enabled = useSyncExternalStore(selection.subscribe, selection.enabled)
  return enabled ? <Selection key={JSON.stringify([input.root, input.highlight])} input={input}
    rowMenu={rowMenu}>{children}</Selection> : children(input)
}
