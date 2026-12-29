import { useLayoutEffect } from 'react'
import { name } from './preferences.js'
import { collapseCommand } from './folder-menu.jsx'
import { panesOf } from './open-target.js'

const historyTarget = name + '.history'
const menus = new WeakMap()
const commands = new WeakMap()

// 弹出菜单后可能已进入另一条历史分支，不能把旧索引应用到新的目录列表。
export function move(history, change, index) {
  if (!history.entries[index]) return
  change(current => current === history ? { ...current, index } : current)
}

/** 左键和右键列表都移动既有历史游标，只有显式进入新目录才截断前进记录。 */
export function historyMenu(menu, history, change, step) {
  const value = { step }
  menus.set(value, { history, change })
  return {
    ...menu.getTriggerProps({ kind: historyTarget, value }),
    onClick: () => move(history, change, history.index + step),
  }
}

function historyEntries(value) {
  const { history, change } = menus.get(value)
  const { step } = value
  const entries = []
  for (let index = history.index + step; history.entries[index]; index += step) {
    entries.push({
      id: String(index), label: history.entries[index].root,
      run: () => move(history, change, index),
    })
  }
  return entries
}

/** 只在目录浏览区接管鼠标侧键，防止同一手势同时触发浏览器历史和标签历史。 */
export function historyMouse(history, change) {
  function side(event) {
    if (event.button !== 3 && event.button !== 4) return
    event.preventDefault()
    event.stopPropagation()
    // 目录加载完成时，按下时的行可能已卸载，浏览器不会再派发 auxclick。
    // 用本标签的容器捕获指针，只在收到配对的松开事件时导航。
    if (event.type === 'pointerdown') event.currentTarget.setPointerCapture(event.pointerId)
    if (event.type === 'pointerup' && event.currentTarget.hasPointerCapture(event.pointerId)) {
      move(history, change, history.index + (event.button === 3 ? -1 : 1))
    }
  }
  return { onPointerDown: side, onPointerUp: side, onAuxClick: side }
}

/** 以原生标签生命周期绑定现有按钮和折叠菜单的回调，不覆盖 DSH 的刷新命令。 */
export function useFolderShortcuts(files, { panel, tab }, edit, up) {
  const pane = files.useStore(state => state.byPane[panel.id])
  useLayoutEffect(() => {
    commands.set(tab.signal, { address: edit, up, collapse: collapseCommand(files, panel.id, pane) })
    return () => { commands.delete(tab.signal) }
  }, [tab.signal, files, panel.id, pane, edit, up])
}

function switchTab(sidebar, target, step) {
  const pane = panesOf(sidebar).find(item => item.id === target.paneId)
  if (!pane || pane.tabs.length < 2) return
  const index = pane.tabs.indexOf(pane.activeTabId)
  const id = pane.tabs[(index + pane.tabs.length + step) % pane.tabs.length]
  return () => sidebar.focus(id)
}

/** 快捷键默认留空。仅聚焦右侧栏时操作对应分栏，不抢占聊天输入、终端或浏览器快捷键。 */
export function installHistoryControls(ctx, t) {
  ctx.effect(() => ctx.contextMenus.register({
    id: historyTarget, target: historyTarget, order: 0, resolve: historyEntries,
  }))
  const sidebar = ctx.sidebarRight
  ctx.inject(['shortcuts'], scope => {
    for (const key of ['address', 'up', 'collapse', 'previous', 'next']) {
      scope.effect(() => scope.shortcuts.register({
        id: 'enhancedFiles.' + key, label: () => t('history.' + key), aliases: ['files', 'sidebar'],
        defaults: {}, regions: ['page', 'editable'], modals: [],
        resolve({ target: element }) {
          const target = sidebar.focusedTarget(element)
          if (!target?.occurrence) return { status: 'pass' }
          const action = key === 'previous' || key === 'next'
            ? switchTab(sidebar, target, key === 'next' ? 1 : -1)
            : commands.get(target.occurrence.signal)?.[key]
          if (!action) return { status: 'pass' }
          return { status: 'handled', run: () => { if (sidebar.isTargetCurrent(target)) action() } }
        },
      }))
    }
  })
}
