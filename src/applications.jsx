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
const refreshKey = name + '.refreshAssociations'
const menuPaths = new WeakMap()

// 与右键和标题栏共用宿主提供的打开、桌面可用性与反馈，插件不自行启动应用。
export function nativePathActions(ctx) {
  return ctx.slots.entries(header).find(entry => entry.options.id === 'open-in-app')?.inject?.()
}

// 桌面由 Host 决定。WSL 与 Windows 都通过资源管理器处理 EXE。
function runOnDesktop(windows, path) {
  return windows && /\.exe$/i.test(path)
}

// 默认项只在控件中占位，不写入关联缓存，也不作为应用 ID 发给 Host。
function FileButton({ absolutePath, useOpenInAppDesktop, loadDesktop, openPath, t, report, prominent, cache, runLabel }) {
  const desktop = useOpenInAppDesktop(value => value)
  const state = useFileApplications(absolutePath, cache.read, desktop === true)
  // 按扩展名共享的结果还可能由其他文件的菜单更新。
  const cached = useSyncExternalStore(cache.subscribe, () => cache.peek(absolutePath))
  const windows = useSyncExternalStore(cache.windows.subscribe, cache.windows.getSnapshot)
  useEffect(() => { if (desktop === null) void loadDesktop() }, [desktop, loadDesktop])
  if (!desktop) return null
  const apps = cached ?? state.apps
  const run = runOnDesktop(windows, absolutePath)
  const system = run || !apps.some(app => app.default)
  const label = run ? runLabel : t('menu.defaultApp')
  const items = system ? [{ id: '', name: label, icon: null, default: true }, ...apps] : apps
  const execute = operation => openPath(absolutePath, operation.kind === 'reveal' ? 'reveal' : 'open',
    operation.kind === 'application' && operation.id ? operation.id : undefined)
  return <OpenTargetButton key={absolutePath} kind="file" applications={items}
    defaultId={items.find(item => item.default)?.id} prominent={prominent} report={report}
    t={!system ? t : (key, values) => {
      if (key === 'open.title' || key === 'path.appDefault' || (run && key === 'path.open')) return label
      return t(key, values)
    }}
    execute={execute} failed={state.failed && !cached} refresh={state.refresh} />
}

// 绑定本次手势捕获的真实路径。标签的内嵌菜单没有独立的活动弹窗，不能从当前关联查询推断目标。
export function localFileMenu(value, absolutePath) {
  menuPaths.set(value, absolutePath)
  return { kind: 'file', value }
}

/** 只在原生菜单已验证本地文件和桌面可用时替换打开项。保留原生位置、其他应用和定位操作。 */
export function fileMenuItems(items) {
  const system = items.find(item => item.id === refreshKey + '/open')
  if (!system) return items
  const available = items.some(item => item.id === 'open-in-app.file/reveal' && !item.disabled)
  return items.filter(item => item !== system).map(item =>
    available && item.id === 'open-in-app.file/open' && (item.disabled || system.runFile) ? system : item)
}

/** 右键打开与手动刷新共用本次文件目标。菜单关闭时 DSH 释放订阅，重新打开需再次校验。 */
function installAssociationMenu(ctx, source) {
  const key = refreshKey
  const t = ctx.locale.bind(name)
  const native = ctx.locale.bind('open-in-app')
  const checked = new WeakMap()
  ctx.slots.inject('contextMenu.icon', () =>
    ctx.slots.register({ name: 'contextMenu.icon', key }, IconRefreshOutlineRegular))
  ctx.effect(() => ctx.contextMenus.register({
    id: key, target: 'file', order: 105,
    observe(target) {
      const entry = createSnapshotStore(null)
      checked.set(target, entry)
      return [entry, source, source.getSnapshot().windows]
    },
    resolve(target) {
      const entry = checked.get(target).getSnapshot()
      const cache = source.getSnapshot()
      if (target.hostId !== undefined || (entry && entry.cache !== cache)) return []
      const path = menuPaths.get(target) ?? entry?.path
      if (!path) return []
      const runFile = runOnDesktop(cache.windows.getSnapshot(), path)
      const actions = [{
        id: 'open', runFile, icon: { key: 'open-in-app.application' },
        label: runFile ? t('runFile') : native('menu.defaultApp'),
        async run() {
          const desktop = nativePathActions(ctx)
          if (cache !== source.getSnapshot() || !desktop?.hooks.openInAppDesktop.getSnapshot()) return
          desktop.report(await desktop.openPath(path, 'open'))
        },
      }]
      if (entry) actions.push({
        id: 'refresh', icon: { key }, label: t('refreshAssociations'), failureLabel: t('refreshAssociationsFailed'),
        async run() {
          const apps = await cache.refresh(path)
          if (source.getSnapshot() !== cache) return
          ctx.contextMenus.notify(t(apps ? 'associationsRefreshed' : 'refreshAssociationsFailed'), apps !== null)
        },
      })
      return actions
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
    const t = scope.locale.bind(name)
    const read = async (path, signal) => {
      const result = await query({ path }, signal)
      return result.ok ? result.value : null
    }
    // 每次连接按 Host 的桌面类型确定关联规则。已挂载的按钮也随连接更换缓存。
    const source = createSnapshotStore(null)
    const checked = installAssociationMenu(scope, source)
    const changes = createSnapshotStore(0)
    const changed = () => changes.set(changes.getSnapshot() + 1)
    scope.effect(() => {
      let lifetime
      function connect() {
        lifetime?.abort()
        source.getSnapshot()?.clear()
        const controller = new AbortController()
        lifetime = controller
        const windows = createSnapshotStore(false)
        const ready = fetch('api/present.host', { signal: controller.signal })
          .then(response => response.ok ? response.json() : null)
          .catch(() => null)
          .then(async info => {
            windows.set(info?.fileManager === 'explorer')
            const storage = await associationStorage(info, scope.remote.$host?.home, controller.signal)
            return associationCache(read, windows.getSnapshot(), storage, changed)
          })
        let current
        ready.then(value => {
          if (controller.signal.aborted) return
          current = value
          changed()
        })
        source.set({
          subscribe: changes.subscribe,
          windows,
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
        return <FileButton {...props} cache={cache} prominent={slot === empty} runLabel={t('runFile')} />
      })
    }
  })
}
