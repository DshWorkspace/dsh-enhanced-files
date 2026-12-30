import { referenceAction } from './tree-references.js'
import { fileMenuItems } from './applications.jsx'
import { viewMenu } from './directory-listing.jsx'
import { IconCheckOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import { checkIcon } from './menu-labels.js'
import { name } from './preferences.js'
import { pathCopyItems, tabCopies } from './path-copy.js'
import { localDirectory } from './quick-records.js'
import { canSplit, openTarget } from './open-target.js'
import { hostAction, deviceAction } from './remote-menu.js'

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
async function tabActions(ctx, target, signal, remote) {
  const { kind } = target
  const menu = ctx.contextMenus.resolve(target)
  // DSH 选择菜单项时会先撤销外层菜单，再同步执行回调。保留子菜单到本次选择结束。
  signal.addEventListener('abort', () => queueMicrotask(menu.dispose), { once: true })
  await menu.ready
  signal.throwIfAborted()
  const items = pathCopyItems(fileMenuItems(menu.source.getSnapshot()), kind)
  const selected = filter => items.filter(filter).map(item => ({
    ...item, resourceAction: item.id, run: () => menu.select(item.id),
  }))
  return {
    desktop: selected(hostAction),
    device: remote ? selected(deviceAction) : [],
    copy: tabCopies(items, kind, menu.select),
    draft: selected(item => item.id === 'reference.file/addToChat' || item.id === name + '.folder/addToChat'),
  }
}

/** 标签按右击时的真实目标取操作。行与空白区共享目录菜单，保留宿主对文件和路径的原有贡献。 */
export function installSidebarMenus(ctx, access, origins, fileTarget, remote) {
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
          const resource = kind === 'file' ? await fileTarget(captured, signal) : { kind, value: captured }
          signal.throwIfAborted()
          inherited = await tabActions(ctx, resource, signal, remote.getSnapshot())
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
        // 系统打开会解析符号链接，收藏必须与行内星标使用相同的列表路径。
        actions.push(favorite(origin?.path ? { kind, path: origin.path } : target))
        if (inherited) actions.push(...inherited.copy, ...inherited.desktop, ...inherited.draft, ...inherited.device)
        return actions
      },
    }))
  }
}
