import { formatFileMention } from '@deepseek-ai/dsh-file-reference/grammar'
import { writeClipboard } from '@deepseek-ai/dsh-client-ui-primitives'
import { sessionDirectory } from '@deepseek-ai/dsh-api-session-controller/client/directories'
import { workspaceTitleOf } from '@deepseek-ai/dsh-util-workspace-path'
import { name } from './preferences.js'
import { formatPath, folderInput } from './path.js'
import { targetKey } from './quick-records.js'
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
    const t = scope.locale.bind('reference')
    scope.effect(() => scope.contextMenus.register({
      id: name + '.folder', target: 'directory', order: 300,
      observe: () => [access],
      resolve(value) {
        if (!access.getSnapshot().enabled || !origins.has(value)) return []
        const { sessionId, path } = value
        const binding = scope.sessions.binding(sessionId)
        if (!binding) return []
        const input = scope.conversation.input.for(binding.ctx)
        const mention = formatFileMention({ path: path.replace(/\/+$/, '') + '/', kind: 'file' }, false)
        return [{
          id: 'addToChat', icon: { key: 'reference.addToChat' }, label: t('menu.addToChat'),
          disabled: !mention || !input.canInsertReferences(), separatorBefore: true,
          failureLabel: t('menu.addToChatFailed'),
          run() {
            if (scope.sidebarRight.mounted.getSnapshot() !== sessionId || scope.sessions.binding(sessionId) !== binding) return
            if (!input.canInsertReferences() || !input.addReferences([{
              source: 'reference', ref: mention, label: workspaceTitleOf(path) + '/',
              appearance: 'folder', clipboardText: mention,
            }])) throw new Error('Directory reference insertion unavailable')
            input.focus()
          },
        }]
      },
    }))
  })
}

// 只转交明确选用的原生叶项。系统打开和复制继续遵守原提供者的能力、配置和权限。
async function tabActions(ctx, value, kind, signal) {
  const menu = ctx.contextMenus.resolve({ kind, value })
  // DSH 选择菜单项时会先撤销外层菜单，再同步执行回调。保留子菜单到本次选择结束。
  signal.addEventListener('abort', () => queueMicrotask(menu.dispose), { once: true })
  await menu.ready
  signal.throwIfAborted()
  const selected = (...ids) => menu.source.getSnapshot().filter(item => ids.includes(item.id)).map(item => ({
    ...item, run: () => menu.select(item.id),
  }))
  const native = 'open-in-app.' + kind
  return {
    desktop: selected(native + '/open', native + '/reveal', name + '.browse/enter'),
    copy: selected(native + '/copyPath', name + '.' + kind + '/copySimplifiedPath', 'dsh-simplify-path.' + kind + '/copySimplifiedPath'),
    draft: selected('reference.file/addToChat', name + '.folder/addToChat'),
  }
}

/** 标签按右击时的真实目标取操作。行与空白区共享目录菜单，保留宿主对文件和路径的原有贡献。 */
export function installSidebarMenus(ctx, access, origins) {
  const t = ctx.locale.bind(name)
  const sidebar = ctx.locale.bind('sidebarFiles')
  installDirectoryReference(ctx, access, origins)
  for (const type of ['tab', 'directory', 'file']) {
    ctx.effect(() => ctx.contextMenus.register({
      id: name + '.sidebar', target: type, order: type === 'tab' ? 50 : 95,
      observe: () => [access],
      async resolve(value, signal) {
        const { sessionId, tab } = value
        if (value.hostId !== undefined || !access.getSnapshot().enabled) return []
        const origin = origins.get(value)
        if (!tab && !origin) return []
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
            { id: 'hidden', label: hidden ? t('hideHidden') : sidebar('search.showHidden'), run: () => visibility.set(!hidden) },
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
        const key = targetKey(target)
        const saved = access.getSnapshot().favorites.some(item => targetKey(item) === key)
        actions.push(
          { id: 'favorite', label: t(saved ? 'removeFavorite' : 'addFavorite'), run: () => access.toggle(target) },
          copyMenu(ctx, sessionId, path, t, inherited?.copy),
        )
        if (inherited) actions.push(...inherited.desktop, ...inherited.draft)
        return actions
      },
    }))
  }
}
