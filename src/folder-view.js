import { useSyncExternalStore } from 'react'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { createFilesStore, childPath } from '@deepseek-ai/dsh-client-ui-sidebar-files/src/client/store.ts'
import { canOpenOf, filesFace } from '@deepseek-ai/dsh-client-ui-sidebar-files/src/client/face.ts'
import { defaultSearchPreferences } from '@deepseek-ai/dsh-client-ui-sidebar-files/src/client/search-rules.ts'
import { shareVisibility } from './hidden-files.jsx'
import { restoreFolder } from './folder-state.js'
import { endpoint } from './preferences.js'

// 外部目录只在打开和手动刷新时读取，不在 Host 上建立常驻监听。
async function* initialListing() { yield 'ready' }

function useSource(source) {
  return useSyncExternalStore(source.subscribe, source.getSnapshot)
}

/** 目录浏览和手动解析文件链接共用所有者路由，取消和拒绝都不返回可操作的目标。 */
export async function requestDirectory(body, signal) {
  const response = await fetch(endpoint.slice(1), {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, signal, body: JSON.stringify(body),
  }).catch(() => null)
  const value = response?.ok ? await response.json().catch(() => null) : null
  return { status: response?.status, value }
}

/** 给当前目录单独绑定 DSH 的列表、搜索和取消逻辑。浏览根只存在于这一页。 */
export function folderView(ctx, sessionId, entry, paneId, visibility, t) {
  const { root } = entry
  const store = createFilesStore().create(sessionId)
  const preferences = createSnapshotStore(defaultSearchPreferences())
  shareVisibility(preferences, visibility)
  const links = new Set()
  async function read(path, signal, search) {
    const { status, value } = await requestDirectory({ root, path, search }, signal)
    if (!value) return { ok: false, error: {
      code: status === 404 ? 'workspace-file/not-found' : 'denied',
      message: t(status === 503 ? 'searchFailed' : 'denied'),
    } }
    if (!search && !signal.aborted) {
      for (const entry of value.entries) {
        const key = childPath(path, entry.name)
        if (entry.directoryLink) links.add(key)
        else links.delete(key)
      }
    }
    return { ok: true, value }
  }

  const face = filesFace(
    (_, path, signal) => read(path, signal),
    initialListing, canOpenOf(ctx.sidebarRightTabs),
    (id, tabId) => ctx.sidebarRight.tabDomain.occurrence(id, { id: tabId }).navigation,
    (_, search, signal) => read(root, signal, search),
    {
      source: () => preferences,
      update: (_, { showHidden, ...patch }) => {
        if (showHidden !== undefined) visibility.set(showHidden)
        if (Object.keys(patch).length) preferences.set({ ...preferences.getSnapshot(), ...patch })
      },
    },
  )(sessionId, store, () => () => {})

  // 内嵌的 FilesBody 读取会话列表，宿主的新版 FilesBody 和 FileNavigator 读取单会话和投影。
  // 两者只在本机独立浏览页内指向同一个根，不能继承工作区的投影或修改会话快照。
  const lifetime = new AbortController()
  const session = { cwd: root }
  const directory = { byId: { [sessionId]: session }, projectionsBySession: {} }
  return {
    ...face, ...restoreFolder(entry, paneId, store, face, lifetime.signal), links, lifetime, actions: store.actions,
    useSessions: select => select(directory),
    useSession: select => select(session),
    useProjection: key => key === 'workingDirectory' ? root : undefined,
    useStore: select => select(useSource(store)),
    useRowWidth: id => useSource(face.keyedHooks.rowWidth(id)),
    useSearchPreferences: () => useSource(preferences),
    useCanOpen: select => select(useSource(face.hooks.canOpen)),
  }
}
