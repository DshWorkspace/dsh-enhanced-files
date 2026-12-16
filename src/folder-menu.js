import { createContextMenuBindings } from '@deepseek-ai/dsh-client-ui-context-menu/src/client/trigger.ts'
import { namesDirectory } from '@deepseek-ai/dsh-client-ui-sidebar-documentpreview/src/client/failure-line.ts'
import { sessionDirectory } from '@deepseek-ai/dsh-api-session-controller/client/directories'
import { fileAddressFor, resolveWorkspacePath } from '@deepseek-ai/dsh-util-workspace-path'
import { nativePathActions } from './applications.jsx'
import { name } from './preferences.js'

/** Markdown 和工具卡经常只有路径。延迟到手势时才识别类型，不为历史中的每条链接发请求。 */
export function installFolderMenu(ctx) {
  const menus = ctx.contextMenus
  const t = ctx.locale.bind(name)
  const native = ctx.locale.bind('open-in-app')
  ctx.effect(() => menus.register({
    id: name + '.browse', target: 'directory', order: 90,
    async resolve({ sessionId, path }, signal) {
      const cwd = sessionDirectory(ctx.sessions, sessionId)
      const absolute = resolveWorkspacePath(cwd, path)
      const desktop = nativePathActions(ctx)
      await desktop?.loadDesktop()
      signal.throwIfAborted()
      return [
        { id: 'sidebar', icon: { key: 'open-in-app.sidebar' }, label: native('menu.openInSidebar'),
          run: () => ctx.sidebarRight.openResourceIn(sessionId, fileAddressFor(sessionId, cwd, absolute), { destination: 'sidebar' }) },
        { id: 'enter', icon: { key: 'open-in-app.application' }, label: t('openFolder'),
          disabled: !desktop?.hooks.openInAppDesktop.getSnapshot(), failureLabel: native('path.openError'),
          async run() {
            // 使用目录本身作为默认打开目标。原生 reveal 仍负责在父目录中选中它。
            desktop.report(await desktop.openPath(absolute, 'open'))
          } },
      ]
    },
  }))

  ctx.effect(() => {
    const root = ctx.slots.hostFace().root
    let pending
    let bindings
    let restore
    const cancel = () => { pending?.abort(); pending = undefined }
    const open = (target, point, opener) => menus.open(target, point, opener === undefined ? undefined : { opener })
    const resolve = async (target, point, opener) => {
      cancel()
      if (target.kind !== 'file') return open(target, point, opener)
      const { sessionId, path } = target.value
      const request = new AbortController()
      pending = request
      const result = await ctx.remote.workspaceFiles.stat(sessionId, path, request.signal).catch(() => null)
      if (request.signal.aborted) return
      pending = undefined
      open(namesDirectory(result?.error) ? { kind: 'directory', value: { sessionId, path } } : target, point, opener)
    }
    // 复用 DSH 的鼠标、键盘、焦点与菜单锚点处理。已有明确类型的树节点直接沿用原绑定。
    function attach() {
      const next = root.getSnapshot().props.useContextMenu?.()
      if (next === bindings) return
      restore?.()
      bindings = next
      if (!next) return
      const original = next.getTriggerProps
      const deferred = createContextMenuBindings(resolve, () => bindings === next)
      const getTriggerProps = (target, ...args) => typeof target === 'function' || target?.kind === 'file' && !target.value.paneId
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
