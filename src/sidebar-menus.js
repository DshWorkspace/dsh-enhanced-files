import { referenceAction } from './tree-references.js'
import { fileMenuItems, localFileMenu } from './applications.jsx'
import { viewMenu } from './directory-listing.jsx'
import { IconCheckOutlineRegular, writeClipboard } from '@deepseek-ai/dsh-client-ui-primitives'
import { sessionDirectory } from '@deepseek-ai/dsh-api-session-controller/client/directories'
import { workspaceTitleOf } from '@deepseek-ai/dsh-util-workspace-path'
import { checkIcon } from './menu-labels.js'
import { name } from './preferences.js'
import { formatPath, folderInput } from './path.js'
import { localDirectory } from './quick-records.js'
import { canSplit, openTarget } from './open-target.js'

/** 复用路径简化和地址栏的转换规则。完整、简化路径由各自原有的菜单提供。 */
function copyMenu(ctx, sessionId, path, t, inherited = []) {
  const project = ctx.workspaces.list.getSnapshot().items.find(item => item.sessionIds.includes(sessionId))?.path
    ?? sessionDirectory(ctx.sessions, sessionId)
  const native = ctx.locale.bind('open-in-app')
  const copy = (id, text) => ({
    id, label: t(id),
    async run() {
      const copied = await writeClipboard(text)
      ctx.contextMenus.notify(native(copied ? 'menu.copied' : 'menu.copyFailed'), copied)
    },
  })
  const children = [...inherited, copy('copyName', workspaceTitleOf(path) || path)]
  const relative = formatPath(path, project, undefined, { convertWslPaths: false })
  if (relative === '.' || relative.startsWith('./')) children.push(copy('copyRelative', relative.startsWith('./') ? relative.slice(2) : relative))
  const windows = formatPath(path, undefined, undefined, { convertWslPaths: true, windowsBackslashes: true })
  if (/^[a-z]:\\/i.test(windows)) {
    if (windows !== path) children.push(copy('copyWindows', windows))
    const wsl = folderInput(windows, '/')
    if (wsl !== path) children.push(copy('copyWsl', wsl))
  }
  return { id: 'copy', label: t('copyAs'), icon: { key: 'open-in-app.copy' }, children }
}

/** 目录作为完整引用插入，沿用 DSH 的文件语法将末尾斜杠放进引号内。
 * 原生目录补全形态保留未闭合的引号，不适合已经选定的目录。
 */
function installDirectoryReference(ctx, access, origins) {
  ctx.inject(['conversation'], scope => {
    scope.effect(() => scope.contextMenus.register({
      id: name + '.folder', target: 'directory', order: 300,
      observe: () => [access],
      resolve(value) {
        if (!access.getSnapshot().enabled || !origins.has(value)) return []
        const { sessionId, path } = value
        return [referenceAction(scope, sessionId, [{ path, kind: 'directory' }])]
      },
    }))
  })
}

// 只转交明确选用的原生叶项。系统打开和复制继续遵守原提供者的能力、配置和权限。
async function tabActions(ctx, value, kind, signal) {
  const menu = ctx.contextMenus.resolve(kind === 'file' ? localFileMenu(value, value.path) : { kind, value })
  // DSH 选择菜单项时会先撤销外层菜单，再同步执行回调。保留子菜单到本次选择结束。
  signal.addEventListener('abort', () => queueMicrotask(menu.dispose), { once: true })
  await menu.ready
  signal.throwIfAborted()
  const items = fileMenuItems(menu.source.getSnapshot())
  const selected = (...ids) => items.filter(item => ids.includes(item.id)).map(item => ({
    ...item, run: () => menu.select(item.id),
  }))
  const native = 'open-in-app.' + kind
  return {
    desktop: selected(native + '/open', name + '.refreshAssociations/open', native + '/reveal', name + '.browse/enter'),
    copy: selected(native + '/copyPath', name + '.' + kind + '/copySimplifiedPath', 'dsh-simplify-path.' + kind + '/copySimplifiedPath'),
    draft: selected('reference.file/addToChat', name + '.folder/addToChat'),
  }
}

/** 标签按右击时的真实目标取操作。行与空白区共享目录菜单，保留宿主对文件和路径的原有贡献。 */
export function installSidebarMenus(ctx, access, origins) {
  const t = ctx.locale.bind(name)
  const sidebar = ctx.locale.bind('sidebarFiles')
  const favorite = target => ({
    id: 'favorite', label: t('addFavorite'), icon: access.isFavorite(target) ? checkIcon : undefined,
    run: () => access.toggle(target),
  })
  ctx.slots.inject('contextMenu.icon', () => ctx.slots.register({
    name: 'contextMenu.icon', key: checkIcon.key,
  }, IconCheckOutlineRegular))
  installDirectoryReference(ctx, access, origins)
  for (const type of ['tab', 'directory', 'file']) {
    ctx.effect(() => ctx.contextMenus.register({
      id: name + '.sidebar', target: type, order: type === 'tab' ? 50 : 95,
      observe(value) {
        const visibility = origins.get(value)?.visibility
        return visibility ? [access, visibility] : [access]
      },
      async resolve(value, signal) {
        const { sessionId, tab } = value
        if (value.hostId !== undefined || !access.getSnapshot().enabled) return []
        const origin = origins.get(value)
        if (!tab && !origin) return []
        if (origin?.previewPath) return [favorite({ kind: 'file', path: origin.previewPath })]
        const target = tab ? access.tab(sessionId, tab.id) : { kind: type, path: value.path }
        const actions = []
        if (tab) actions.push({ id: 'quick', label: t('quickAccess'), run: () => access.show() })
        if (!target) return actions
        const { kind, path } = target
        const paneId = origin?.paneId ?? value.paneId
        let inherited
        if (tab) {
          const captured = { sessionId, path, paneId }
          origins.set(captured, { tab })
          inherited = await tabActions(ctx, captured, kind, signal)
        } else if (origin.tab) return []
        const { commands, visibility } = origin ?? {}
        const open = (mode, label) => ({
          id: mode, label, disabled: mode === 'split' && !canSplit(ctx.sidebarRight, sessionId, paneId),
          run: () => openTarget(ctx, sessionId, target, mode, paneId),
        })
        if (commands) {
          const hidden = visibility.getSnapshot()
          actions.push(
            { id: 'reload', label: sidebar('reload'), run: commands.refresh },
            { id: 'collapse', label: t('collapseAll'), run: commands.collapse, disabled: !commands.collapse },
            ...viewMenu(commands.view, t),
            { id: 'hidden', label: sidebar('search.showHidden'), icon: hidden ? checkIcon : undefined, run: () => visibility.set(!hidden) },
            { id: 'search', label: t('searchHere'), run: commands.search },
            open('duplicate', t('newTab')),
          )
        } else {
          actions.push(tab ? open('duplicate', t('duplicateTab')) : open('background', t('openBackground')),
            open('split', t('splitTab')))
          if (tab) actions.push(open('float', t('quickFloat')))
          actions.push(open('locate', t('locateTree')))
          if (kind === 'directory' && !tab) actions.push(open('search', t('searchHere')))
        }
        // 只把手势选中的本机目录交给底栏。菜单打开期间可能发生重连、卸载或会话切换。
        if (kind === 'directory' && ctx.get('globalTerminal')?.openDirectory) {
          actions.push({
            id: 'terminal', label: t('openTerminalHere'), failureLabel: t('terminalUnavailable'),
            run() {
              if (!access.getSnapshot().enabled || ctx.sidebarRight.mounted.getSnapshot() !== sessionId ||
                  !localDirectory(ctx.sessions.list.getSnapshot(), sessionId)) return
              if (tab && access.tab(sessionId, tab.id)?.path !== path) return
              if (!ctx.get('globalTerminal')?.openDirectory(path)) throw new Error('Global terminal unavailable')
              if (ctx.sidebarRight.isFullscreen()) ctx.sidebarRight.exitFullscreen()
            },
          })
        }
        actions.push(
          // 系统打开会解析符号链接，收藏必须与行尾星标使用相同的列表路径。
          favorite(origin?.path ? { kind, path: origin.path } : target),
          copyMenu(ctx, sessionId, path, t, inherited?.copy),
        )
        if (inherited) actions.push(...inherited.desktop, ...inherited.draft)
        return actions
      },
    }))
  }
}
