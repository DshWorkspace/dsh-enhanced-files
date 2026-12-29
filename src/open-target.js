import { fileAddressFor, relativeDirectoryUnder } from '@deepseek-ai/dsh-util-workspace-path'
import { sessionDirectory } from '@deepseek-ai/dsh-api-session-controller/client/directories'
import { folderSteps } from './path.js'

/** 只读取宿主已经接管的活动布局，不从存储推断分栏、浮窗或选择状态。 */
export function panesOf(sidebar) {
  const layout = sidebar.mountedSurface()?.layout
  return Object.values(layout?.nodes ?? {}).filter(node => node.kind === 'pane')
}

export function canSplit(sidebar, sessionId, paneId) {
  const docked = panesOf(sidebar).filter(item => item.host === 'dock')
  return docked.length > 1 || sidebar.canSplitPane(sessionId, paneId ?? docked[0]?.id)
}

export function focusTab(sidebar, tabId) {
  const pane = panesOf(sidebar).find(pane => pane.tabs.includes(tabId))
  if (!pane) return false
  sidebar.focus(tabId, { reveal: true })
  // 0.3 的 focus 不接受 reveal。
  if (pane.host === 'dock' && !sidebar.isExpanded()) sidebar.toggleExpanded()
  return true
}

/** 新开、定位和搜索都创建独立目录资源，保留来源标签的浏览根与未完成搜索。 */
export function openTarget(ctx, sessionId, target, mode, paneId, params) {
  const sidebar = ctx.sidebarRight
  if (sidebar.mounted.getSnapshot() !== sessionId) return false
  const cwd = sessionDirectory(ctx.sessions, sessionId)
  const dock = sidebar.commandTarget(null)
  const panes = panesOf(sidebar)
  const pane = panes.find(item => item.id === paneId && item.host === 'dock')
    ?? panes.find(item => item.id === dock?.paneId)
  let { path, kind } = target
  if (mode === 'locate') {
    const parent = folderSteps(path).at(-2)?.path
    if (parent) {
      params = { path }
      path = cwd && relativeDirectoryUnder(cwd, path) !== undefined ? cwd : parent
    }
    kind = 'directory'
  }
  if (mode === 'search') params = { focusSearch: true }
  const address = fileAddressFor(sessionId, cwd, path)
  const active = sidebar.active()
  const expanded = sidebar.isExpanded()
  const options = {
    kind: kind === 'directory' ? 'files' : undefined, params,
    revealIfOpened: false, paneId: pane?.id,
  }
  if (mode === 'split') {
    const other = panes.find(item => item.host === 'dock' && item !== pane)
    if (other) options.paneId = other.id
    else if (canSplit(sidebar, sessionId, pane?.id)) options.preferNewPane = true
    else return false
  }
  if (mode === 'background') options.openMode = 'background-lazy'
  sidebar.openResourceIn(sessionId, address, options)
  if (mode === 'float') sidebar.float(sidebar.active().id)
  if (mode === 'background') {
    // 0.3 忽略 openMode，同一事件内恢复焦点，避免卸载原目录和搜索。
    if (pane?.activeTabId && sidebar.active()?.id !== active?.id) sidebar.focus(pane.activeTabId)
    if (active && sidebar.active()?.id !== active.id) sidebar.focus(active.id)
    if (!expanded && sidebar.isExpanded()) sidebar.toggleExpanded()
  }
  return true
}
