import { useLayoutEffect, useRef, useSyncExternalStore } from 'react'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { fileAddressFor } from '@deepseek-ai/dsh-util-workspace-path'
import { name } from './preferences.js'
import { tabKey } from './quick-records.js'
import { panesOf } from './open-target.js'

// 单击后 DSH 会卸载文件树。等第二次按下再决定是否直接保留，避免双击落到预览内容上。
const doubleClickMs = 280

/** 临时状态只属于本次打开的标签。关闭设置、固定标签或将它移出原分栏，均保留文件。 */
export function installTemporaryPreview(ctx, config, access, t) {
  const sidebar = ctx.sidebarRight
  const previews = createSnapshotStore(new Map())
  const origin = (sessionId, tabId) => previews.getSnapshot().get(tabKey({ sessionId, tabId }))
  const enabled = () => config.temporaryPreview.get() && access.getSnapshot().enabled
  let pending
  let replacing

  function keep(sessionId, tabId) {
    if (!origin(sessionId, tabId)) return
    const next = new Map(previews.getSnapshot())
    next.delete(tabKey({ sessionId, tabId }))
    previews.set(next)
  }

  ctx.effect(() => {
    const cancel = () => pending?.abort()
    const reset = () => {
      if (enabled()) return
      cancel()
      if (previews.getSnapshot().size) previews.set(new Map())
    }
    const stops = [
      config.temporaryPreview.subscribe(reset), access.subscribe(reset), sidebar.mounted.subscribe(cancel),
      sidebar.openTabs.subscribe(() => {
        const active = previews.getSnapshot()
        if (!active.size) return
        const live = new Set(sidebar.openTabs.getSnapshot().map(tabKey))
        const next = new Map([...active].filter(([key]) => live.has(key)))
        if (next.size !== active.size) previews.set(next)
      }),
    ]
    return () => { cancel(); stops.forEach(stop => stop()) }
  })

  ctx.effect(() => ctx.contextMenus.register({
    id: name + '.preview', target: 'tab', order: 85,
    observe: () => [previews],
    resolve({ sessionId, tab }) {
      return origin(sessionId, tab.id)
        ? [{ id: 'keep', label: t('keepPreview'), run: () => keep(sessionId, tab.id) }]
        : []
    },
  }))

  function open(sessionId, paneId, address, permanent) {
    if (!enabled() || sidebar.mounted.getSnapshot() !== sessionId) return
    const panes = panesOf(sidebar)
    const pane = panes.find(item => item.id === paneId && item.host === 'dock')
      ?? panes.find(item => item.id === sidebar.commandTarget(null)?.paneId)
    if (!pane) return
    const replaceTab = permanent ? undefined : pane.tabs.find(id => origin(sessionId, id) === pane.id)
    const existing = sidebar.tabsIn(sessionId)
    // 已经打开的文件由宿主直接定位，不能把常驻标签标成临时，也不能把被替换的预览计入关闭历史。
    replacing = replaceTab && tabKey({ sessionId, tabId: replaceTab })
    try {
      sidebar.openResourceIn(sessionId, address, { paneId: pane.id, replaceTab })
    } finally { replacing = undefined }
    const tab = sidebar.active()
    if (tab?.contentId !== address) return
    if (permanent) keep(sessionId, tab.id)
    else if (!existing.some(item => item.id === tab.id)) {
      const key = tabKey({ sessionId, tabId: tab.id })
      previews.set(new Map(previews.getSnapshot()).set(key, pane.id))
    }
  }

  function row(sessionId, paneId, path) {
    return {
      onClickCapture(event) {
        if (!enabled() || event.defaultPrevented || event.button !== 0 || !event.detail ||
            event.ctrlKey || event.shiftKey || event.metaKey || event.altKey) return
        const address = fileAddressFor(sessionId, undefined, path)
        if (ctx.sidebarRightTabs.candidates(address)[0]?.kind !== 'text') return
        event.preventDefault()
        event.stopPropagation()
        pending?.abort()
        if (event.detail > 1) return open(sessionId, paneId, address, true)
        const button = event.currentTarget
        const request = new AbortController()
        pending = request
        const cancel = () => request.abort()
        // 等待期间选择别的行、操作键盘或切换会话都不应被迟到的单击抢回焦点。
        const timer = setTimeout(() => {
          cancel()
          if (button.isConnected) open(sessionId, paneId, address, false)
        }, doubleClickMs)
        request.signal.addEventListener('abort', () => { clearTimeout(timer); pending = undefined }, { once: true })
        for (const type of ['pointerdown', 'keydown']) {
          document.addEventListener(type, cancel, { capture: true, signal: request.signal })
        }
      },
    }
  }

  function Title({ sessionId, tabId, paneId, children }) {
    const label = useRef(null)
    const original = useSyncExternalStore(previews.subscribe, () => origin(sessionId, tabId))
    useLayoutEffect(() => {
      if (!original) return
      if (original !== paneId) return keep(sessionId, tabId)
      // 原生标签拖动手柄会捕获指针，连同标题空白处的双击都交给同一个标签。
      const chip = label.current.closest('[data-dockkit-tab]')
      const promote = () => keep(sessionId, tabId)
      chip?.addEventListener('dblclick', promote)
      return () => chip?.removeEventListener('dblclick', promote)
    }, [sessionId, tabId, paneId, original])
    return original
      ? <em ref={label} data-file-tab-preview="" style={{ display: 'contents' }} title={t('temporaryHint')}>{children}</em>
      : children
  }

  return { row, Title, keep, replacing: (sessionId, tabId) => replacing === tabKey({ sessionId, tabId }) }
}
