import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { isAbsoluteWorkspacePath, workspaceTitleOf } from '@deepseek-ai/dsh-util-workspace-path'
import { distinctTitle, localDirectory, readRecords, recordKey, tabKey, tabTarget, targetKey, updateTargets } from './quick-records.js'
import { name } from './preferences.js'
import { requestDirectory } from './folder-view.js'
import { focusTab, openTarget, panesOf } from './open-target.js'

/** 面板显示时才关联工作区、会话标题与打开项，不跟随聊天流反复遍历整个会话目录。 */
function inventory(ctx, positions) {
  const list = ctx.sessions.list.getSnapshot()
  const owners = new Map()
  const workspaces = []
  for (const item of ctx.workspaces.list.getSnapshot().items) {
    if (item.preview || item.hostId || !item.path || !isAbsoluteWorkspacePath(item.path)) continue
    const title = item.title || workspaceTitleOf(item.path)
    workspaces.push({ path: item.path, kind: 'directory', title })
    for (const id of item.sessionIds) owners.set(id, title)
  }
  const tabs = []
  for (const tab of ctx.sidebarRight.openTabs.getSnapshot()) {
    const target = tabTarget(tab, list, positions)
    if (!target) continue
    const { sessionId, tabId } = tab
    const session = list.byId[sessionId]
    const workspace = owners.get(sessionId)
    const title = session.title || workspace || workspaceTitleOf(localDirectory(list, sessionId))
    const source = sessionId.includes(':') ? sessionId.split(':')[0] : undefined
    tabs.push({ ...target, sessionId, tabId, title, workspace, source })
  }
  return { tabs, workspaces }
}

const initialState = {
  ready: false, enabled: false, recording: true, favorites: [], recent: [], positions: {}, tabs: [], workspaces: [],
}

/** 元数据只在所有者路由确认当前连接身份后读取。持久记录不提供任何打开权限。 */
export function quickAccess(ctx) {
  const sidebar = ctx.sidebarRight
  const { getSnapshot, subscribe, set } = createSnapshotStore(initialState)
  let storageKey
  let titleCache
  let lifetime
  let pending
  const update = patch => set({ ...getSnapshot(), ...patch })
  const refresh = () => {
    const state = getSnapshot()
    if (!state.panel) return
    if (!localDirectory(ctx.sessions.list.getSnapshot(), state.panel.sessionId)) hide()
    else update(inventory(ctx, state.positions))
  }
  function remember(patch) {
    if (!getSnapshot().enabled) return
    const { recent, favorites, recording, positions } = { ...getSnapshot(), ...patch }
    const data = { recent, favorites, recording, positions }
    if (storageKey) {
      try { localStorage.setItem(storageKey, JSON.stringify(data)) } catch { storageKey = undefined }
    }
    update(data)
  }
  function syncTabs() {
    const { positions } = getSnapshot()
    const live = new Map(sidebar.openTabs.getSnapshot().map(tab => [tabKey(tab), tab.contentId]))
    const kept = Object.entries(positions).filter(([id, entry]) => live.get(id) === entry.contentId)
    if (kept.length !== Object.keys(positions).length) remember({ positions: Object.fromEntries(kept) })
    else if (getSnapshot().enabled) update({})
    refresh()
  }
  function hide() {
    pending?.abort()
    if (getSnapshot().panel) update({ panel: undefined, tabs: [], workspaces: [] })
  }
  function show(filter = 'all') {
    const state = getSnapshot()
    const sessionId = sidebar.mounted.getSnapshot()
    if (!sessionId || !state.enabled || state.panel) return
    const list = ctx.sessions.list.getSnapshot()
    const cwd = localDirectory(list, sessionId)
    if (!cwd) return
    const title = list.byId[sessionId].title || workspaceTitleOf(cwd)
    update({ panel: { sessionId, title, filter }, ...inventory(ctx, state.positions) })
  }
  function tab(sessionId, tabId) {
    const record = sidebar.openTabs.getSnapshot().find(item => item.sessionId === sessionId && item.tabId === tabId)
    if (record && getSnapshot().enabled) return tabTarget(record, ctx.sessions.list.getSnapshot(), getSnapshot().positions)
  }
  function original(item) {
    const { sessionId, tabId } = item
    if (!sessionId || !tabId) return false
    hide()
    if (sidebar.mounted.getSnapshot() === sessionId) return focusTab(sidebar, tabId)
    ctx.uiWorkspace.openSession(sessionId)
    // 宿主切换选择后才会接管新会话的布局，等待对应面板提交。
    const signal = lifetime.signal
    requestAnimationFrame(() => {
      if (signal.aborted || sidebar.mounted.getSnapshot() !== sessionId) return
      const target = tab(sessionId, tabId)
      if (!target || targetKey(target) !== targetKey(item) || !focusTab(sidebar, tabId)) {
        ctx.contextMenus.notify(ctx.locale.bind(name)('quickMissing'), false)
      }
    })
    return true
  }
  async function open(item, mode) {
    const { panel } = getSnapshot()
    if (!panel) return false
    const { sessionId } = panel
    const current = () => {
      if (getSnapshot().panel !== panel || sidebar.mounted.getSnapshot() !== sessionId ||
          !localDirectory(ctx.sessions.list.getSnapshot(), sessionId)) return false
      if (!item.tabId) return true
      const source = tab(item.sessionId, item.tabId)
      return source && targetKey(source) === targetKey(item)
    }
    if (!current()) return false
    if (mode === 'original') return original(item)
    pending?.abort()
    const request = new AbortController()
    pending = request
    const { value } = await requestDirectory({ inspect: true, path: item.path }, request.signal)
    if (!value || request.signal.aborted || !current()) return false
    const target = { path: item.path, kind: value.type }
    if (mode === 'open') {
      const exact = item.sessionId === sessionId && item.tabId
      const matches = inventory(ctx, getSnapshot().positions).tabs.filter(row =>
        row.sessionId === sessionId && targetKey(row) === targetKey(target))
      const currentPane = sidebar.commandTarget(null)?.paneId
      const pane = panesOf(sidebar).find(entry => entry.id === currentPane)
      const id = exact || matches.find(entry => pane?.tabs.includes(entry.tabId))?.tabId || matches[0]?.tabId
      if (id && focusTab(sidebar, id)) { hide(); return true }
    }
    if (!openTarget(ctx, sessionId, target, mode)) return false
    if (mode !== 'background') hide()
    return true
  }
  ctx.effect(() => {
    async function connect() {
      lifetime?.abort()
      pending?.abort()
      storageKey = undefined
      titleCache = undefined
      set(initialState)
      lifetime = new AbortController()
      const { signal } = lifetime
      const { value } = await requestDirectory({ identity: true }, signal)
      if (signal.aborted) return
      if (!value || !Object.hasOwn(value, 'identity')) { update({ ready: true }); return }
      storageKey = recordKey(new URL(document.baseURI).pathname, value.identity)
      let records
      try { if (storageKey) records = readRecords(localStorage, storageKey) } catch { storageKey = undefined }
      update({ ...records, ready: true, enabled: true })
      syncTabs()
    }
    // 同站点其他窗口修改的收藏和最近记录应立即可见。活动标签位置仍由各窗口自己的布局决定。
    const storageChanged = event => {
      if (!storageKey || (event.key !== storageKey && event.key !== null)) return
      const { favorites, recent, recording } = readRecords(event.storageArea, storageKey)
      update({ favorites, recent, recording })
    }
    window.addEventListener('storage', storageChanged)
    void connect()
    const stops = [
      () => window.removeEventListener('storage', storageChanged),
      sidebar.mounted.subscribe(hide), sidebar.openTabs.subscribe(syncTabs),
      ctx.workspaces.list.subscribe(refresh), ctx.sessions.list.subscribe(refresh),
      ctx.on('connection/reset', () => { void connect() }),
    ]
    return () => { lifetime.abort(); pending?.abort(); stops.forEach(stop => stop()) }
  })
  // 目录页可同时绘制大量星标，同一份收藏列表只需建立一次路径索引。
  const indexes = new WeakMap()
  function isFavorite(item) {
    const { enabled, favorites } = getSnapshot()
    if (!enabled) return
    if (!indexes.has(favorites)) indexes.set(favorites, new Set(favorites.map(targetKey)))
    return indexes.get(favorites).has(targetKey(item))
  }
  return {
    getSnapshot, subscribe, show, hide, open, tab, isFavorite,
    toggle(item) {
      const { favorites } = getSnapshot()
      remember({ favorites: updateTargets(favorites, item, !isFavorite(item)) })
    },
    remove(item) { remember({ recent: updateTargets(getSnapshot().recent, item, false) }) },
    clear() { remember({ recent: [] }) },
    recording(recording) { remember({ recording }) },
    visited(item) {
      const { recent, recording } = getSnapshot()
      if (recording && (!recent[0] || targetKey(recent[0]) !== targetKey(item))) {
        remember({ recent: updateTargets(recent, item).slice(0, 100) })
      }
    },
    position(sessionId, record, initial, project, path) {
      const key = tabKey({ sessionId, tabId: record.id })
      const { positions } = getSnapshot()
      if (positions[key]?.path === path && positions[key].contentId === record.contentId) return
      remember({ positions: { ...positions, [key]: { contentId: record.contentId, initial, project, path } } })
      refresh()
    },
    title(sessionId, tabId) {
      const { enabled, positions } = getSnapshot()
      if (!enabled) return
      // 一次标签或位置变更只投影一次当前会话，避免每个标题重复解析所有标签地址。
      const records = sidebar.openTabs.getSnapshot()
      const list = ctx.sessions.list.getSnapshot()
      if (titleCache?.sessionId !== sessionId || titleCache.records !== records ||
          titleCache.positions !== positions || titleCache.cwd !== localDirectory(list, sessionId)) {
        const paths = new Map()
        for (const record of records) {
          if (record.sessionId !== sessionId) continue
          const target = tabTarget(record, list, positions)
          if (target) paths.set(record.tabId, target.path)
        }
        const all = [...paths.values()]
        const titles = new Map([...paths].map(([id, path]) => [id, distinctTitle(path, all)]))
        titleCache = { sessionId, records, positions, cwd: localDirectory(list, sessionId), titles }
      }
      return titleCache.titles.get(tabId)
    },
  }
}
