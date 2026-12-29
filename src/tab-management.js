import { createElement, useSyncExternalStore } from 'react'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { IconPinFillRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import { checkIcon } from './menu-labels.js'
import { name } from './preferences.js'
import { localDirectory, tabKey, tabTarget } from './quick-records.js'
import { openTarget } from './open-target.js'

// 两版宿主在展示和执行「关闭其他 / 右侧」时都从 menuTabs 获取可关闭项。
// 只筛选批量操作的候选，保留原生单项关闭、终端清理及焦点恢复。
function protectPins(sidebar, pinned) {
  const descriptor = Object.getOwnPropertyDescriptor(sidebar, 'menuTabs')
  const original = sidebar.menuTabs
  function menuTabs(sessionId, paneId, tabId) {
    const tabs = original.call(this, sessionId, paneId, tabId)
    const available = id => !pinned(sessionId, id)
    return { ...tabs, all: tabs.all.filter(available), right: tabs.right.filter(available) }
  }
  Object.defineProperty(sidebar, 'menuTabs', { value: menuTabs, configurable: true, writable: true })
  return () => {
    if (Object.getOwnPropertyDescriptor(sidebar, 'menuTabs')?.value !== menuTabs) return
    if (descriptor) Object.defineProperty(sidebar, 'menuTabs', descriptor)
    else Reflect.deleteProperty(sidebar, 'menuTabs')
  }
}

/** 固定按标签实例生效。切换会话、移动分栏及同路径的其他副本不会共享或清掉固定标记。 */
export function installTabManagement(ctx, access, t, preview) {
  const sidebar = ctx.sidebarRight
  const pins = createSnapshotStore(new Set())
  const closed = new Map()
  const pinned = (sessionId, tabId) => pins.getSnapshot().has(tabKey({ sessionId, tabId }))

  ctx.effect(() => {
    let previous
    let positions
    // 布局提交与目录位置清理会先后通知。用上一次的目录记录还原关闭前停留的路径，
    // 不占用文件查看器专有的 registerCloseHandler，也不为后台会话挂载页面。
    function sync() {
      const state = access.getSnapshot()
      const tabs = sidebar.openTabs.getSnapshot()
      if (!state.enabled) {
        closed.clear()
        if (pins.getSnapshot().size) pins.set(new Set())
      } else if (previous && previous !== tabs) {
        const live = new Set(tabs.map(tabKey))
        const list = ctx.sessions.list.getSnapshot()
        for (const id of closed.keys()) if (!list.byId[id]) closed.delete(id)
        for (const tab of previous) {
          if (live.has(tabKey(tab)) || tab.sessionId !== sidebar.mounted.getSnapshot()) continue
          if (preview.replacing(tab.sessionId, tab.tabId)) continue
          const target = tabTarget(tab, list, positions)
          if (!target) continue
          const stack = closed.get(tab.sessionId) ?? []
          stack.push(target)
          // 与最近访问采用同一记录上限，关闭历史仅留在当前页面。
          if (stack.length > 100) stack.shift()
          closed.set(tab.sessionId, stack)
        }
        const current = pins.getSnapshot()
        const kept = new Set([...current].filter(key => live.has(key)))
        if (kept.size !== current.size) pins.set(kept)
      }
      previous = state.enabled ? tabs : undefined
      positions = state.positions
    }
    const stopAccess = access.subscribe(sync)
    const stopTabs = sidebar.openTabs.subscribe(sync)
    sync()
    const restore = protectPins(sidebar, pinned)
    return () => { restore(); stopAccess(); stopTabs(); closed.clear() }
  })

  ctx.effect(() => ctx.contextMenus.register({
    id: name + '.tabManagement', target: 'tab', order: 90,
    observe: () => [access, pins, sidebar.openTabs],
    resolve({ sessionId, paneId, tab }) {
      const current = () => access.getSnapshot().enabled && sidebar.mounted.getSnapshot() === sessionId
        && localDirectory(ctx.sessions.list.getSnapshot(), sessionId)
      if (!current()) return []
      const id = tab.id
      const present = () => current() && sidebar.menuTabs(sessionId, paneId, id).close && access.tab(sessionId, id)
      const items = []
      if (present()) {
        const pin = !pinned(sessionId, id)
        items.push({
          id: 'pin', label: t('pinTab'), icon: pin ? undefined : checkIcon, separatorBefore: true,
          run() {
            if (!present()) return
            if (pin) preview.keep(sessionId, id)
            const next = new Set(pins.getSnapshot())
            const key = tabKey({ sessionId, tabId: id })
            if (pin) next.add(key)
            else next.delete(key)
            pins.set(next)
          },
        })
        // 同一分栏中只操作文件和目录，最后处理右击的锚点以便逐次核对面板。
        const candidates = left => {
          const { all, right } = sidebar.menuTabs(sessionId, paneId, id)
          const ids = left ? all.filter(item => !right.includes(item)) : [...all, id]
          return ids.filter(item => !pinned(sessionId, item) && access.tab(sessionId, item))
        }
        for (const action of ['closeFileLeft', 'closeUnpinnedFiles']) {
          const left = action === 'closeFileLeft'
          const targets = candidates(left)
          if (!targets.length) continue
          items.push({
            id: action, label: t(action),
            run() {
              if (!present()) return
              const remaining = new Set(candidates(left))
              for (const target of targets) if (remaining.has(target)) sidebar.closeIn(sessionId, target)
            },
          })
        }
      }
      // 最后一个文件标签关闭后，仍可从开始页等其他标签的菜单恢复。
      const stack = closed.get(sessionId)
      const target = stack?.at(-1)
      if (target) items.push({
        id: 'reopen', label: t('reopenFile'), failureLabel: t('quickFailed'),
        run() {
          if (!current() || closed.get(sessionId)?.at(-1) !== target) return
          if (openTarget(ctx, sessionId, target, 'duplicate', paneId)) stack.pop()
        },
      })
      return items
    },
  }))
  return function Pin({ sessionId, tabId }) {
    const active = useSyncExternalStore(pins.subscribe, () => pinned(sessionId, tabId))
    return active ? createElement('span', { 'data-file-tab-pin': '', role: 'img', 'aria-label': t('pinnedTab') },
      createElement(IconPinFillRegular, { size: 14 })) : null
  }
}
