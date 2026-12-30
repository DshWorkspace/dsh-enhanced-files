import { referenceAction } from './tree-references.js'
import { fileMenuItems, tabMenus } from './applications.jsx'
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

/** DSH 每次更新会撤销上一次 resolve。内嵌菜单跟随外层订阅，才能原地更新并保留选择回调。 */
function observeTab(value) {
  const entry = {}
  tabMenus.set(value, entry)
  return {
    getSnapshot: () => entry.menu?.source.getSnapshot(),
    subscribe(notify) {
      entry.notify = notify
      return () => {
        tabMenus.delete(value)
        entry.dispose?.()
      }
    },
  }
}

// 「复制为」和「在应用中打开」都要把选中的叶项交回原菜单，由原提供者复核并执行。
function tabActions(menu, kind, remote) {
  const items = pathCopyItems(fileMenuItems(menu.source.getSnapshot()), kind)
  const bind = item => item.children
    ? { ...item, children: item.children.map(bind) }
    : { ...item, run: () => menu.select(item.id) }
  return [
    ...tabCopies(items, kind),
    ...items.filter(hostAction),
    ...items.filter(item => item.id === 'reference.file/addToChat' || item.id === name + '.folder/addToChat'),
    ...remote ? items.filter(deviceAction) : [],
  ].map(item => ({ ...bind(item), resourceAction: item.id }))
}

/** 标签按右击时的真实目标取操作。行与空白区共享目录菜单，保留宿主对文件和路径的原有贡献。 */
export function installSidebarMenus(ctx, access, origins, fileTarget, remote) {
  const t = ctx.locale.bind(name)
  const favorite = target => ({
    id: 'favorite', label: t('addFavorite'), icon: access.isFavorite(target) ? checkIcon : undefined,
    run: () => access.toggle(target),
  })
  ctx.slots.inject('contextMenu.icon', () => ctx.slots.register({
    name: 'contextMenu.icon', key: checkIcon.key,
  }, IconCheckOutlineRegular))
  installDirectoryReference(ctx, access, origins)
  // 一个弹窗只解析一次文件和符号链接。后续关联更新同步读取同一资源，避免重新查询路径或短暂清空菜单。
  async function inheritTabActions(value, target, actions, signal) {
    const entry = tabMenus.get(value)
    entry.dispose?.()
    const captured = { sessionId: value.sessionId, path: target.path, paneId: value.paneId }
    origins.set(captured, { tab: value.tab })
    const resource = target.kind === 'file' ? await fileTarget(captured, signal) : { kind: target.kind, value: captured }
    signal.throwIfAborted()
    entry.resource = resource
    const menu = ctx.contextMenus.resolve(resource)
    entry.menu = menu
    let stop
    entry.dispose = () => {
      stop?.()
      entry.read = undefined
      // 选择时外层先撤销订阅，再同步调用 menu.select。
      queueMicrotask(menu.dispose)
    }
    await menu.ready
    signal.throwIfAborted()
    entry.target = target
    entry.read = () => tabActions(menu, resource.kind, remote.getSnapshot())
    stop = menu.source.subscribe(entry.notify)
    return actions.concat(entry.read())
  }
  for (const type of ['tab', 'directory', 'file']) {
    ctx.effect(() => ctx.contextMenus.register({
      id: name + '.sidebar', target: type, order: type === 'tab' ? 50 : 95,
      observe: value => type === 'tab' ? [access, observeTab(value)] : [access],
      resolve(value, signal) {
        const { sessionId, tab } = value
        if (value.hostId !== undefined || !access.getSnapshot().enabled) return []
        const origin = origins.get(value)
        if (!tab && (!origin || origin.tab)) return []
        if (origin?.previewPath) return [favorite({ kind: 'file', path: origin.previewPath })]
        const target = tab ? access.tab(sessionId, tab.id) : { kind: type, path: value.path }
        const actions = []
        if (tab) actions.push({ id: 'quick', label: t('quickAccess'), run: () => access.show() })
        if (!target) return actions
        const { kind, path } = target
        const paneId = origin?.paneId ?? value.paneId
        const commands = origin?.commands
        const open = (mode, label) => ({
          id: mode, label, disabled: mode === 'split' && !canSplit(ctx.sidebarRight, sessionId, paneId),
          run: () => openTarget(ctx, sessionId, target, mode, paneId),
        })
        if (commands) {
          actions.push(
            { id: 'collapse', label: t('collapseAll'), run: commands.collapse, disabled: !commands.collapse },
            ...viewMenu(commands.view, t),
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
        if (!commands) actions.push(favorite(origin?.path ? { kind, path: origin.path } : target))
        if (tab) {
          const entry = tabMenus.get(value)
          if (!entry.read || entry.target.path !== path || entry.target.kind !== kind) {
            return inheritTabActions(value, target, actions, signal)
          }
          actions.push(...entry.read())
        }
        return actions
      },
    }))
  }
}
