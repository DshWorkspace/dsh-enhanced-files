import { useEffect, useSyncExternalStore } from 'react'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { OpenTargetButton } from '@deepseek-ai/dsh-client-ui-open-in-app/src/client/OpenTargetButton.tsx'
import { useFileApplications } from '@deepseek-ai/dsh-client-ui-open-in-app/src/client/file-applications.ts'
import { APP_LABEL_KEY } from '@deepseek-ai/dsh-client-ui-open-in-app/src/client/applications.ts'
import { associationCache } from './associations.js'
import { associationStorage } from './association-storage.js'
import { installCodeActions } from './vscode-actions.js'
import { name } from './preferences.js'
import { adaptPreview } from './preview-slots.js'

const header = 'sidebar.right.tab.document.actions'
const empty = 'sidebar.right.tab.document.unpreviewable'
const directory = 'sidebar.right.tab.files.actions'
const fileManagers = new Set(['explorer', 'finder', 'filemanager'])
const associationKey = name + '.associations'
// 同一次手势的系统打开和各个复制格式使用同一个 Host 解析结果。
export const menuPaths = new WeakMap()
// 文件标签的弹窗目标是 tab。只关联本次弹窗实际解析的 file，不能按当前选中的标签推断。
export const tabMenus = new WeakMap()

// 与右键和标题栏共用宿主提供的打开、桌面可用性与反馈。
export function nativePathActions(ctx, kind = 'file') {
  const slot = kind === 'directory' ? directory : header
  return ctx.slots.entries(slot).find(entry => entry.options.id === 'open-in-app')?.inject?.()
}

/** 和标题栏共用目录应用及最近选择。先确定标题栏的默认项，再去掉已有「打开文件夹」的系统应用。 */
export function directoryApps(commands, path, native, remote) {
  if (!commands) return []
  const { openInAppApps, openInAppChoice, openInAppLaunch } = commands.hooks
  const apps = (openInAppApps.getSnapshot() ?? []).filter(id => APP_LABEL_KEY[id])
  const choice = openInAppChoice.getSnapshot()
  const preferred = apps.includes(choice) ? choice : apps[0]
  const disabled = openInAppLaunch.getSnapshot().phase === 'busy'
  const actions = []
  const children = []
  for (const id of apps) {
    if (!remote && fileManagers.has(id)) continue
    // 远程模式已有「在主机上操作」子菜单，应用直接作为其叶项。
    const direct = remote || id === preferred
    const app = native(APP_LABEL_KEY[id])
    const item = {
      id: 'app:' + id, hostApp: true, icon: { key: 'open-in-app.application', src: commands.iconUrl(id) },
      label: direct ? native('open.title', { app }) : app, disabled,
      async run() {
        const result = await commands.launch(id, path)
        if (result.kind === 'opened') commands.choose(id)
        commands.report(result)
      },
    }
    if (direct) actions.push(item)
    else children.push(item)
  }
  if (children.length) actions.push({
    id: 'openWith', hostApp: true, label: native('menu.openIn'),
    icon: { key: 'open-in-app.application' }, children, disabled,
  })
  return actions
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
  const system = items.find(item => item.id === associationKey + '/open')
  if (!system) return items
  const available = items.some(item => item.id === 'open-in-app.file/reveal' && !item.disabled)
  return items.filter(item => item !== system && (available || !item.hostApp)).map(item =>
    available && item.id === 'open-in-app.file/open' && (item.disabled || system.runFile) ? system : item)
}

/** 菜单关闭时 DSH 释放订阅，重新打开需再次校验当前文件目标。 */
function installAssociationMenu(ctx, source, changes, remote) {
  const t = ctx.locale.bind(name)
  const native = ctx.locale.bind('open-in-app')
  const checked = new WeakMap()
  ctx.effect(() => ctx.contextMenus.register({
    id: associationKey, target: 'file', order: 105,
    observe(target) {
      const entry = createSnapshotStore(null)
      checked.set(target, entry)
      return [entry, source, source.getSnapshot().windows, ...(remote.getSnapshot() ? [changes] : [])]
    },
    resolve(target) {
      const entry = checked.get(target).getSnapshot()
      const cache = source.getSnapshot()
      if (target.hostId !== undefined || (entry && entry.cache !== cache)) return []
      const path = menuPaths.get(target) ?? entry?.path
      if (!path) return []
      const runFile = runOnDesktop(cache.windows.getSnapshot(), path)
      const open = async application => {
        const desktop = nativePathActions(ctx)
        if (cache !== source.getSnapshot() || !desktop?.hooks.openInAppDesktop.getSnapshot()) return
        desktop.report(await desktop.openPath(path, 'open', application))
      }
      const apps = remote.getSnapshot() ? cache.peek(path) ?? [] : []
      return [{
        id: 'open', runFile, icon: { key: 'open-in-app.application' },
        label: runFile ? t('runFile') : native('menu.defaultApp'),
        run: () => open(),
      }, ...apps.filter(app => runFile || !app.default).map(app => ({
        id: 'app:' + app.id, hostApp: true,
        icon: { key: 'open-in-app.application', src: app.icon }, label: native('open.title', { app: app.name }),
        run: () => open(app.id),
      }))]
    },
  }))
  return checked
}

/** 原生菜单首次为名称等 300ms。让它先走已有的默认打开分支，再用原生控制器发布真实关联。 */
function installMenuRefresh(ctx, source, query, checked, changes) {
  const desktop = ctx.remote.desktopFiles
  const previous = Object.getOwnPropertyDescriptor(desktop, 'applications')
  function activeFile() {
    const active = ctx.contextMenus.active.getSnapshot()
    const target = active?.kind === 'tab' ? tabMenus.get(active.value)?.resource : active
    if (target?.kind === 'file' && target.value.hostId === undefined) return target.value
  }
  const applications = async (request, signal) => {
    const { path } = request
    const target = activeFile()
    if (!target || (menuPaths.has(target) && menuPaths.get(target) !== path)) return query(request, signal)
    const cache = source.getSnapshot()
    const hit = cache.peek(path)
    checked.get(target)?.set({ path, cache, hit, signal })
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
    const entry = checked.get(activeFile())?.getSnapshot()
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
export function installApplications(ctx, remote) {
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
    const changes = createSnapshotStore(0)
    const checked = installAssociationMenu(scope, source, changes, remote)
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
            if (!controller.signal.aborted && info?.available && windows.getSnapshot()) {
              installCodeActions(scope, controller.signal)
            }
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
          clear: () => current?.clear(),
        })
      }
      connect()
      const restore = installMenuRefresh(scope, source, query, checked, changes)
      const stop = scope.on('connection/reset', connect)
      return () => { stop(); lifetime.abort(); source.getSnapshot().clear(); restore() }
    })
    for (const slot of [header, empty, directory]) {
      adaptPreview(scope, slot, 'open-in-app', Native => function CachedOpenAction(props) {
        const cache = useSyncExternalStore(source.subscribe, source.getSnapshot)
        const device = useSyncExternalStore(remote.subscribe, remote.getSnapshot)
        if (props.hostId !== undefined) return <Native {...props} />
        if (device) return null
        if (slot === directory) return <Native {...props} />
        return <FileButton {...props} cache={cache} prominent={slot === empty} runLabel={t('runFile')} />
      })
    }
  })
}
