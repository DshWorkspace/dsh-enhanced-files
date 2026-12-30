import { createElement } from 'react'
import { adaptPreview } from './preview-slots.js'
import { panesOf } from './open-target.js'
import { createContextMenuBindings } from '@deepseek-ai/dsh-client-ui-context-menu/src/client/trigger.ts'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { IconPluginPinwheelOutlineRegular, IconRightUpOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import { namesDirectory } from '@deepseek-ai/dsh-client-ui-sidebar-documentpreview/src/client/failure-line.ts'
import { unviewableBinaryPath } from '@deepseek-ai/dsh-client-ui-sidebar-documentpreview/src/client/document/unviewable.ts'
import { sessionDirectory } from '@deepseek-ai/dsh-api-session-controller/client/directories'
import { fileAddressFor, isAbsoluteWorkspacePath, resolveWorkspacePath } from '@deepseek-ai/dsh-util-workspace-path'
import { directoryApps, fileMenuItems, localFileMenu, menuPaths, nativePathActions } from './applications.jsx'
import { installShare } from './device-actions.jsx'
import { remoteMenu } from './remote-menu.js'
import { requestDirectory } from './folder-view.js'
import { openInstaller, pluginArchivePath } from './plugin-install.js'
import { FileInstaller } from './file-installer.jsx'
import { name } from './preferences.js'
import { pathCopyItems } from './path-copy.js'
import { installSidebarMenus } from './sidebar-menus.js'

// 同一路径可以分别出现在聊天、标题、树和多个标签。按 DSH 捕获的目标对象关联操作，
// 不把组件回调写入可序列化的菜单目标，也不从当前选中标签猜测命令归属。
const origins = new WeakMap()
const resourceMenus = new Set(['file', 'directory', 'tab', 'workspace', 'image', 'session', 'sessionHeader'])

/** 预览的省略号按钮直接打开原生菜单，此时预览已提供授权解析后的路径。 */
export function previewMenuTarget(sessionId, path, paneId) {
  const value = { sessionId, path, paneId }
  origins.set(value, { paneId, previewPath: path })
  return localFileMenu(value, path)
}

export function folderStepTarget(sessionId, path, enter) {
  const value = { sessionId, path }
  origins.set(value, { enter })
  return { kind: 'directory', value }
}

// 按下时阻止自动滚动。Linux 上选区粘贴由 mouseup 触发，单独取消 auxclick 仍会改写搜索框。
function preventMiddleDefault(event) {
  if (event.button === 1) event.preventDefault()
}

/** 文件列表和 Markdown 链接共用中键操作，保留键盘和右键菜单绑定。 */
export function middleClick(open) {
  return {
    onMouseDown: preventMiddleDefault,
    onMouseUp: preventMiddleDefault,
    onAuxClick(event) {
      if (event.button !== 1) return
      event.preventDefault()
      event.stopPropagation()
      if (event.buttons === 0) open()
    },
  }
}

// 记录标题所属的实际面板，浮窗和另一分栏的预览不能误用当前活动标签。
export function pathHeaderMenu(trigger, paneId, previewPath) {
  return {
    getTriggerProps(target, ...args) {
      if (target?.value && (!previewPath || target.kind === 'file' && target.value.paneId === paneId)) {
        origins.set(target.value, { paneId, previewPath })
      }
      return trigger(target, ...args)
    },
  }
}

/** 只装饰 FileNavigator 为列表行生成的目标，保留原生文件类型、面板与键盘菜单绑定。 */
export function folderRowMenu(trigger, enter, openInBackground, paneId, sessionId, preview) {
  return {
    paneId,
    header: pathHeaderMenu(trigger, paneId),
    blank(path, commands) {
      const value = { sessionId, path }
      origins.set(value, { paneId, commands })
      const target = { kind: 'directory', value }
      return { target, ...trigger(target) }
    },
    getTriggerProps(target, ...args) {
      const menu = trigger(target, ...args)
      const { kind, value } = target
      origins.set(value, { paneId, enter, path: value.path })
      return { ...menu, ...middleClick(() => openInBackground(value.path, kind)),
        ...kind === 'file' ? preview.row(sessionId, paneId, value.path) : {} }
    },
  }
}

// 只解析本次手势选中的链接，目标可能位于另一个工作区或盘符。
async function resolveFileLink(ctx, target, signal) {
  const cwd = sessionDirectory(ctx.sessions, target.sessionId)
  const path = resolveWorkspacePath(cwd, target.path)
  const { value } = await requestDirectory({ path, fileLink: true }, signal)
  return value?.absolutePath
}

/** 注册目录操作。系统打开与预览页共用 Host 提供的桌面能力。 */
function installFolderMenu(ctx, remote) {
  const menus = ctx.contextMenus
  const t = ctx.locale.bind(name)
  const native = ctx.locale.bind('open-in-app')
  const key = name + '.enter'
  ctx.slots.inject('contextMenu.icon', () =>
    ctx.slots.register({ name: 'contextMenu.icon', key }, IconRightUpOutlineRegular))
  ctx.effect(() => menus.register({
    id: key, target: 'directory', order: 80,
    resolve(target) {
      const enter = origins.get(target)?.enter
      return enter ? [{ id: 'enter', icon: { key }, label: t('drillDown'), run: () => enter(target.path) }] : []
    },
  }))
  ctx.effect(() => menus.register({
    id: name + '.browse', target: 'directory', order: 90,
    observe({ hostId }) {
      // 菜单打开后，Host 仍可能补齐目录应用，例如 Windows 上安装的 VS Code。
      const hooks = hostId === undefined && nativePathActions(ctx, 'directory')?.hooks
      return hooks ? [hooks.openInAppApps, hooks.openInAppChoice, hooks.openInAppLaunch] : []
    },
    async resolve(value, signal) {
      const { sessionId, path, hostId } = value
      if (hostId !== undefined) return []
      const cwd = sessionDirectory(ctx.sessions, sessionId)
      const absolute = resolveWorkspacePath(cwd, path)
      const desktop = nativePathActions(ctx)
      await desktop?.loadDesktop()
      signal.throwIfAborted()
      return [
        ...origins.has(value) ? [] : [{
          id: 'sidebar', icon: { key: 'open-in-app.sidebar' }, label: native('menu.openInSidebar'),
          run: () => ctx.sidebarRight.openResourceIn(sessionId, fileAddressFor(sessionId, cwd, absolute), { destination: 'sidebar' }),
        }],
        { id: 'enter', icon: { key: 'open-in-app.application' }, label: t('openFolder'),
          disabled: !desktop?.hooks.openInAppDesktop.getSnapshot(), failureLabel: native('path.openError'),
          async run() {
            // 使用目录本身作为默认打开目标。原生 reveal 仍负责在父目录中选中它。
            desktop.report(await desktop.openPath(absolute, 'open'))
          } },
        ...directoryApps(nativePathActions(ctx, 'directory'), absolute, native, remote.getSnapshot()),
      ]
    },
  }))
}

/** 仅在有安装权限时提供入口，撤销权限或切换 Host 时丢弃尚未处理的点击。 */
function installPluginMenu(ctx, stat) {
  // pluginNavigation 由管理页注册完成后提供，随管理权限撤销而释放。
  ctx.inject(['pluginNavigation', 'remoteAccess', 'remote.pluginManager'], scope => {
    const manager = scope.slots.entries('main').find(entry => entry.options.key === 'plugins')?.inject()
    if (!manager) return
    const t = scope.locale.bind(name)
    const key = name + '.install'
    scope.remoteAccess.whenAccess('pluginManager/installBundle', function* () {
      const active = createSnapshotStore(false)
      let pending
      const cancel = () => pending?.abort()
      yield cancel
      yield scope.on('connection/reset', cancel)
      yield scope.slots.inject('shell.overlay', () => scope.slots.register({
        name: 'shell.overlay', id: key, locale: 'pluginManager',
        inject: () => ({ manager, active, hooks: { pluginManager: manager.hooks.pluginManager } }),
      }, FileInstaller))
      yield scope.slots.inject('contextMenu.icon', () =>
        scope.slots.register({ name: 'contextMenu.icon', key }, IconPluginPinwheelOutlineRegular))
      yield scope.contextMenus.register({
        id: key, target: 'file', order: 120,
        async resolve(target, signal) {
          const path = await pluginArchivePath(target, stat, signal)
          if (!path) return []
          return [{
            id: 'install', icon: { key }, label: t('installPlugin'), failureLabel: t('installFailed'),
            async run() {
              cancel()
              pending = new AbortController()
              if (await openInstaller(scope, manager, path, pending.signal)) active.set(true)
            },
          }]
        },
      })
    })
  })
}

/** Markdown 和工具卡经常只有路径。延迟到手势时才识别类型，不为历史中的每条链接发请求。 */
export function installPathMenus(ctx, access, remote) {
  const menus = ctx.contextMenus
  const t = ctx.locale.bind(name)
  const method = ctx.typert.remotes.get('workspaceFiles/stat')
  const usesLocation = method.parameters.some(parameter => parameter.name === 'location')
  const stat = async ({ sessionId, path }, signal) => {
    // 旧协议由 Host 解析相对路径。新协议只接受手势发生时所属会话的绝对路径。
    if (usesLocation && !isAbsoluteWorkspacePath(path)) {
      path = resolveWorkspacePath(sessionDirectory(ctx.sessions, sessionId), path)
      if (!isAbsoluteWorkspacePath(path)) return null
    }
    return ctx.remote.workspaceFiles.stat(sessionId, usesLocation ? { path } : path, signal).catch(() => null)
  }
  const checked = new WeakMap()
  // 直接右击文件与右击文件标签共用解析结果，复制和系统操作都指向同一文件。
  const fileTarget = async (target, signal) => {
    const { sessionId, path } = target
    const result = await stat(target, signal)
    if (signal.aborted) return
    if (namesDirectory(result?.error)) return { kind: 'directory', value: { sessionId, path } }
    const link = result?.error?.code === 'workspace-file/not-regular-file' && result.error.details.kind === 'symlink'
    const resolved = link && await resolveFileLink(ctx, target, signal)
    if (signal.aborted) return
    // 原生菜单各自对真实路径做 stat。安装插件仍要求原路径本身是普通文件。
    const value = { ...target, path: resolved || path }
    if (origins.has(target)) origins.set(value, origins.get(target))
    checked.set(value, result)
    return localFileMenu(value, resolved || result?.value?.absolutePath)
  }
  // 普通文件的「在侧边栏打开」由 DSH 贡献。只过滤已停靠面板中相同目标的展示项，
  // 保留聊天、浮窗、远程主机以及需先解析为真实路径才能预览的符号链接。
  adaptPreview(ctx, 'shell.overlay', 'context-menu', Native => function MenuOverlay(props) {
    const state = props.useStore(snapshot => snapshot)
    const { target, items } = state
    const file = target?.kind === 'file' && target.value
    const redundant = file?.paneId && checked.get(file)?.ok &&
      panesOf(ctx.sidebarRight).some(pane => pane.host === 'dock' && pane.id === file.paneId)
    let actions = pathCopyItems(file ? fileMenuItems(items) : items, target?.kind)
    if (remote.getSnapshot() && resourceMenus.has(target?.kind) && target.value.hostId === undefined) {
      // APK 在这两版 DSH 走文本回退，真正的二进制会在读取后进入不可预览状态。
      const binary = file && (unviewableBinaryPath(file.path) || /\.apk$/i.test(file.path)) &&
        !ctx.get('documentPreviews')?.candidates(file.path).length
      if (origins.get(file)?.previewPath) actions = actions.filter(item => item.id !== 'open-in-app.file/sidebar')
      actions = remoteMenu(actions, t, binary)
    } else if (redundant) actions = actions.filter(item => item.id !== 'open-in-app.file/sidebar')
    const visible = { ...state, items: actions }
    return createElement(Native, { ...props, useStore: select => select(visible) })
  })
  ctx.effect(() => remote.subscribe(() => { if (resourceMenus.has(menus.active.getSnapshot()?.kind)) menus.close() }))
  installFolderMenu(ctx, remote)
  installSidebarMenus(ctx, access, origins, fileTarget, remote)
  installShare(ctx, remote, async (target, signal) =>
    menuPaths.has(target) ? menuPaths.get(target) : (await stat(target, signal))?.value?.absolutePath)
  installPluginMenu(ctx, (target, signal) => checked.has(target) ? checked.get(target) : stat(target, signal))
  ctx.effect(() => {
    const root = ctx.slots.hostFace().root
    let pending
    let bindings
    let restore
    const cancel = () => { pending?.abort(); pending = undefined }
    const open = (target, point, opener) => menus.open(target, point, opener === undefined ? undefined : { opener })
    const resolve = async (target, point, opener) => {
      cancel()
      // 远程目标由原生菜单携带 hostId 处理，不能按同名本机路径解析符号链接或安装。
      if (target.kind !== 'file' || target.value.hostId !== undefined) return open(target, point, opener)
      const request = new AbortController()
      pending = request
      const resolved = await fileTarget(target.value, request.signal)
      if (request.signal.aborted) return
      pending = undefined
      open(resolved, point, opener)
    }
    // 文件树和预览标题也可能指向符号链接。目录行保留原绑定和所属页的导航操作。
    function attach() {
      const next = root.getSnapshot().props.useContextMenu?.()
      if (next === bindings) return
      restore?.()
      bindings = next
      if (!next) return
      const original = next.getTriggerProps
      const deferred = createContextMenuBindings(resolve, () => bindings === next)
      const getTriggerProps = (target, ...args) => typeof target === 'function' || target?.kind === 'file'
        ? deferred.getTriggerProps(target, ...args)
        : original(target, ...args)
      next.getTriggerProps = getTriggerProps
      restore = () => { if (next.getTriggerProps === getTriggerProps) next.getTriggerProps = original }
    }
    const stop = root.subscribe(attach)
    attach()
    const events = ['pointerdown', 'keydown']
    for (const type of events) document.addEventListener(type, cancel, true)
    const unmount = ctx.sidebarRight.mounted.subscribe(cancel)
    return () => {
      cancel()
      for (const type of events) document.removeEventListener(type, cancel, true)
      unmount()
      stop()
      restore?.()
      bindings = undefined
    }
  })
}
