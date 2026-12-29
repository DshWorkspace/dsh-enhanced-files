import { useEffect, useSyncExternalStore } from 'react'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { IconRefreshOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import { OpenTargetButton } from '@deepseek-ai/dsh-client-ui-open-in-app/src/client/OpenTargetButton.tsx'
import { useFileApplications } from '@deepseek-ai/dsh-client-ui-open-in-app/src/client/file-applications.ts'
import { associationCache } from './associations.js'
import { associationStorage } from './association-storage.js'
import { name } from './preferences.js'
import { adaptPreview } from './preview-slots.js'

const header = 'sidebar.right.tab.document.actions'
const empty = 'sidebar.right.tab.document.unpreviewable'

// 与右键和标题栏共用宿主提供的打开、桌面可用性与反馈，插件不自行启动应用。
export function nativePathActions(ctx) {
  return ctx.slots.entries(header).find(entry => entry.options.id === 'open-in-app')?.inject?.()
}

// 首次查询完成前，原生按钮仍可执行系统默认打开和显示位置。默认项永远不作为应用 ID 发给 Host。
function FileButton({ absolutePath, useOpenInAppDesktop, loadDesktop, openPath, t, report, prominent, cache }) {
  const desktop = useOpenInAppDesktop(value => value)
  const state = useFileApplications(absolutePath, cache.read, desktop === true)
  // 按扩展名共享的结果还可能由其他文件的菜单更新。
  const cached = useSyncExternalStore(cache.subscribe, () => cache.peek(absolutePath))
  useEffect(() => { if (desktop === null) void loadDesktop() }, [desktop, loadDesktop])
  if (!desktop) return null
  const apps = cached ?? (state.loading || state.failed ? undefined : state.apps)
  const fallback = [{ id: '', name: t('menu.defaultApp'), icon: null, default: true }]
  const items = apps ?? fallback
  const execute = operation => openPath(absolutePath, operation.kind === 'reveal' ? 'reveal' : 'open',
    operation.kind === 'application' && operation.id ? operation.id : undefined)
  return <OpenTargetButton key={absolutePath} kind="file" applications={items}
    defaultId={items.find(item => item.default)?.id} prominent={prominent} report={report}
    t={apps ? t : (key, values) => key === 'open.title' || key === 'path.appDefault' ? t('menu.defaultApp') : t(key, values)}
    execute={execute} failed={state.failed && !cached} refresh={state.refresh} />
}

/** 仅使用原生菜单本次校验后查询的绝对路径。菜单关闭时 DSH 释放订阅，重新打开需再次校验。 */
function installAssociationRefresh(ctx, source) {
  const key = name + '.refreshAssociations'
  const t = ctx.locale.bind(name)
  const checked = new WeakMap()
  ctx.slots.inject('contextMenu.icon', () =>
    ctx.slots.register({ name: 'contextMenu.icon', key }, IconRefreshOutlineRegular))
  ctx.effect(() => ctx.contextMenus.register({
    id: key, target: 'file', order: 105,
    observe(target) {
      const entry = createSnapshotStore(null)
      checked.set(target, entry)
      return [entry, source]
    },
    resolve(target) {
      const entry = checked.get(target).getSnapshot()
      if (!entry || entry.cache !== source.getSnapshot()) return []
      const { cache, path } = entry
      return [{
        id: 'refresh', icon: { key }, label: t('refreshAssociations'), failureLabel: t('refreshAssociationsFailed'),
        async run() {
          const apps = await cache.refresh(path)
          if (source.getSnapshot() !== cache) return
          ctx.contextMenus.notify(t(apps ? 'associationsRefreshed' : 'refreshAssociationsFailed'), apps !== null)
        },
      }]
    },
  }))
  return checked
}

/** 原生菜单首次为名称等 300ms。让它先走已有的默认打开分支，再用原生控制器发布真实关联。 */
function installMenuRefresh(ctx, source, query, checked, changes) {
  const desktop = ctx.remote.desktopFiles
  const previous = Object.getOwnPropertyDescriptor(desktop, 'applications')
  const applications = async (request, signal) => {
    const { path } = request
    const target = ctx.contextMenus.active.getSnapshot()
    if (target?.kind !== 'file' || target.value.hostId !== undefined) return query(request, signal)
    const cache = source.getSnapshot()
    const hit = cache.peek(path)
    checked.get(target.value)?.set({ path, cache, hit, signal })
    if (hit === undefined && nativePathActions(ctx)) {
      void cache.read(path, signal)
      throw new DOMException('Background association lookup', 'AbortError')
    }
    const apps = await cache.read(path, signal)
    if (apps === null) throw new Error('File associations unavailable')
    return { ok: true, value: apps }
  }
  // 只有本次手势仍在展示时才通知原生控制器。回读命中刚发布的结果，不再访问 Host。
  const stop = changes.subscribe(() => {
    const target = ctx.contextMenus.active.getSnapshot()
    const entry = target && checked.get(target.value)?.getSnapshot()
    if (!entry || entry.signal?.aborted || entry.cache !== source.getSnapshot()) return
    const apps = entry.cache.peek(entry.path)
    if (apps && apps !== entry.hit) void nativePathActions(ctx)?.applications(entry.path, entry.signal)
  })
  Object.defineProperty(desktop, 'applications', { configurable: true, enumerable: true, value: applications })
  return () => {
    stop()
    if (Object.getOwnPropertyDescriptor(desktop, 'applications')?.value !== applications) return
    if (previous) Object.defineProperty(desktop, 'applications', previous)
    else Reflect.deleteProperty(desktop, 'applications')
  }
}

/** 仅处理本地路径关联。交付物、变更审阅继续通过各自的带授权地址读取。 */
export function installApplications(ctx) {
  ctx.inject(['remote', 'remote.desktopFiles', 'contextMenus', 'slots'], scope => {
    const desktop = scope.remote.desktopFiles
    const query = desktop.applications.bind(desktop)
    const read = async (path, signal) => {
      const result = await query({ path }, signal)
      return result.ok ? result.value : null
    }
    // 每次连接按 Host 的桌面类型确定关联规则。已挂载的按钮也随连接更换缓存。
    const source = createSnapshotStore(null)
    const checked = installAssociationRefresh(scope, source)
    const changes = createSnapshotStore(0)
    const changed = () => changes.set(changes.getSnapshot() + 1)
    scope.effect(() => {
      let lifetime
      function connect() {
        lifetime?.abort()
        source.getSnapshot()?.clear()
        const controller = new AbortController()
        lifetime = controller
        const ready = fetch('api/present.host', { signal: controller.signal })
          .then(response => response.ok ? response.json() : null)
          .catch(() => null)
          .then(async info => {
            const storage = await associationStorage(info, scope.remote.$host?.home, controller.signal)
            return associationCache(read, info?.fileManager === 'explorer', storage, changed)
          })
        let current
        ready.then(value => {
          if (controller.signal.aborted) return
          current = value
          changed()
        })
        source.set({
          subscribe: changes.subscribe,
          peek: path => current?.peek(path),
          read: async (path, signal) => {
            const active = await ready
            return controller.signal.aborted ? null : active.read(path, signal)
          },
          refresh: async path => {
            const active = await ready
            return controller.signal.aborted ? null : active.refresh(path)
          },
          clear: () => current?.clear(),
        })
      }
      connect()
      const restore = installMenuRefresh(scope, source, query, checked, changes)
      const stop = scope.on('connection/reset', connect)
      return () => { stop(); lifetime.abort(); source.getSnapshot().clear(); restore() }
    })
    for (const slot of [header, empty]) {
      adaptPreview(scope, slot, 'open-in-app', Native => function CachedOpenAction(props) {
        const cache = useSyncExternalStore(source.subscribe, source.getSnapshot)
        if (props.hostId !== undefined) return <Native {...props} />
        return <FileButton {...props} cache={cache} prominent={slot === empty} />
      })
    }
  })
}
