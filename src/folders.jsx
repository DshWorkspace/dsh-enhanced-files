import { useCallback, useEffect, useLayoutEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { selectSessionDirectory } from '@deepseek-ai/dsh-api-session-controller/client/directories'
import { fileAddressFor, parseFileAddress, resolveWorkspacePath, workspaceTitleOf } from '@deepseek-ai/dsh-util-workspace-path'
import { namesDirectory } from '@deepseek-ai/dsh-client-ui-sidebar-documentpreview/src/client/failure-line.ts'
import { revealableDirectory } from '@deepseek-ai/dsh-client-ui-sidebar-documentpreview/src/client/directory-handoff.ts'
import { hostFileOf } from '@deepseek-ai/dsh-client-ui-sidebar-documentpreview/src/client/rpc.ts'
import { FilesBody } from '@deepseek-ai/dsh-client-ui-sidebar-files/src/client/FilesBody.tsx'
import { treeRootOf } from '@deepseek-ai/dsh-client-ui-sidebar-files/src/client/workspace-tree.ts'
import { name } from './preferences.js'
import { adaptPreview } from './preview-slots.js'
import { folderRowMenu, installPathMenus } from './path-menu.js'
import { HiddenToggle, installHiddenFiles } from './hidden-files.jsx'
import { folderView } from './folder-view.js'
import { historyFor, remember, visit } from './folder-history.js'
import { folderAccessory, FolderTools, PathNavigation } from './folder-navigation.jsx'
import { markdownSlots } from './markdown-preview.jsx'

const actions = 'sidebar.right.tab.files.actions'
const navigator = 'sidebar.files.navigator'
const filesId = '@deepseek-ai/dsh-client-ui-sidebar-files'

// 文档标签没有文件页的操作插槽。沿用原生目录按钮、应用清单、最近选择与启动反馈。
function DirectoryAction({ ctx, absolutePath }) {
  const action = ctx.slots.entries(actions).find(item => item.options.id === 'open-in-app')
  if (!action) return null
  const Button = action.component
  const { hooks, ...commands } = action.inject()
  const read = source => select => select(useSyncExternalStore(source.subscribe, source.getSnapshot))
  return <Button {...commands} absolutePath={absolutePath} t={ctx.locale.bind('open-in-app')}
    useOpenInAppApps={read(hooks.openInAppApps)} useOpenInAppChoice={read(hooks.openInAppChoice)}
    useOpenInAppLaunch={read(hooks.openInAppLaunch)} useShortcuts={() => undefined} />
}

// 只给目录页的树和搜索结果绑定手势。文件预览旁的工作区导航原样传递。
function bindTree(entry) {
  const Native = entry.component
  function Navigator({ directoryView, accessory, rowMenu, ...props }) {
    if (!accessory) return <Native {...props} />
    const render = (slot, input, options) => props.renderFactorySlot(slot, input, slot === 'sidebar.files.tree'
      ? { ...options, slots: { ...options?.slots, accessory } } : options)
    return <Native {...props} {...directoryView} useContextMenu={() => rowMenu} renderFactorySlot={render} />
  }
  entry.component = Navigator
  return () => { if (entry.component === Navigator) entry.component = Native }
}

/** 用目录资源地址区分独立标签和每个面板唯一的「文件」页，保留原生文件预览的类型选择。 */
function openBackground(sidebar, sessionId, { panel, tab }, root, path, kind, params) {
  // 浮窗只能容纳一个标签，新增内容落到侧栏，同时保留侧栏原来的选中项。
  const docked = panel.isFloating ? sidebar.commandTarget(null) : undefined
  sidebar.openResourceIn(sessionId, fileAddressFor(sessionId, root, path), {
    kind: kind === 'directory' ? 'files' : undefined,
    paneId: panel.isFloating ? docked?.paneId : panel.id,
    revealIfOpened: false,
    params,
  })
  // DSH 打开资源时会选中它。在同一次鼠标事件中同步恢复，避免卸载当前目录和搜索。
  if (docked?.tabId) sidebar.focus(docked.tabId)
  sidebar.focus(tab.id)
}

function FolderPage({ ctx, initial, project, info, props, visibility, external, Body, t }) {
  const { tab } = info
  const [history, change] = useState(() => historyFor(tab, initial, project))
  useLayoutEffect(() => remember(tab, history), [tab, history])
  const { root, reveal } = history.entries[history.index]
  const enter = useCallback((path, target) => change(current => visit(current, path, target)), [])
  // 项目本身保留原有树、监听和搜索偏好。其余位置按目录建立独立生命周期。
  const local = !external && root === project
  const { sessionId } = props
  const view = useMemo(() => local ? undefined : folderView(ctx, sessionId, root, visibility, t),
    [ctx, local, root, sessionId, visibility, t])
  useEffect(() => () => view?.lifetime.abort(), [view])
  const { getTriggerProps } = props.useContextMenu()
  const rowMenu = useMemo(() => folderRowMenu(getTriggerProps, root, enter,
    (path, kind) => openBackground(ctx.sidebarRight, sessionId, info, root, path, kind)),
    [getTriggerProps, enter, ctx, sessionId, info, root])
  const accessory = useMemo(() => folderAccessory(enter, view?.links, t,
    path => rowMenu.getTriggerProps({ kind: 'directory', value: { sessionId, path } })),
    [enter, view, t, rowMenu, sessionId])
  const target = { ...info, tab: {
    ...tab, signal: view?.lifetime.signal ?? tab.signal,
    navigation: { ...tab.navigation, params: { path: reveal } },
  } }
  const files = ctx.locale.bind('sidebarFiles')
  const renderFactorySlot = (slot, input, options) => props.renderFactorySlot(slot,
    slot === navigator ? { ...input, directoryView: view, accessory, rowMenu } : input, options)
  // 原生工作区的选择器和独立浏览的订阅使用不同的 React hooks，随浏览根一起换实例。
  return <PathNavigation key={root} path={root} enter={enter} t={t} home={ctx.remote.$host?.home}>
    {edit => <Body {...props} {...view} t={files} useTabInfo={() => target}
      renderFactorySlot={renderFactorySlot}
      renderSlot={(slot, input) => <>
        <FolderTools history={history} change={change} enter={enter} t={t} edit={edit} />
        {external ? <>
          <HiddenToggle visibility={visibility} t={files} />
          <DirectoryAction ctx={ctx} absolutePath={root} />
        </> : props.renderSlot(slot, input)}
      </>} />}
  </PathNavigation>
}

function WorkspaceRoot({ tab }) {
  useEffect(() => {
    tab.actions.openTab('files', { replaceTab: true })
    tab.actions.close()
  }, [tab.actions])
  return null
}

/** 保留 DSH 的资源地址和会话。只有 Host 确认的目录才交给文件页，预览路径另开文件页跳转。 */
export function installFolders(ctx) {
  ctx.inject(['remote', 'sessions', 'locale', 'slots', 'contextMenus', 'sidebarRight', 'sidebarRightTabs', 'remote.workspaceFiles'], scope => {
    installPathMenus(scope)
    const visibility = installHiddenFiles(scope, scope.locale.bind('sidebarFiles'))
    const t = scope.locale.bind(name)
    scope.slots.inject(actions, () => bindTree(scope.slots.hostFace().factoryOf(navigator)))
    adaptPreview(scope, 'sidebar.right.pane.tab.title', filesId, Native =>
      function FolderTitle(props) {
        const info = props.useTabInfo()
        const folder = parseFileAddress(info.tab.contentId)
        if (!folder) return <Native {...props} />
        const tab = { ...info.tab, title: workspaceTitleOf(folder.path) }
        return <Native {...props} useTabInfo={() => ({ ...info, tab })} />
      })
    adaptPreview(scope, 'sidebar.right.pane.tab', filesId, Native =>
      function FilesPage(props) {
        const info = props.useTabInfo()
        const project = props.useSessions(list => selectSessionDirectory(list, props.sessionId))
        const folder = parseFileAddress(info.tab.contentId)
        const directory = folder?.sessionId === props.sessionId ? folder.path : undefined
        if (!project && !directory) return <Native {...props} />
        return <FolderPage key={JSON.stringify([info.tab.id, info.tab.navigation.revision, project])}
          ctx={scope} props={props} info={info} initial={directory ?? project} project={project} external={!!directory}
          visibility={visibility} t={t} Body={Native} />
      })
    adaptPreview(scope, 'sidebar.right.pane.tab', '@deepseek-ai/dsh-client-ui-sidebar-documentpreview', Native =>
      function DirectoryPreview(props) {
        const info = props.useTabInfo()
        const { tab } = info
        const meta = props.useResource(tab.contentId)
        const cwd = props.useSessions(list => selectSessionDirectory(list, props.sessionId))
        const file = hostFileOf(tab.contentId)
        if (file.sessionId !== props.sessionId) return <Native {...props} />
        const root = meta.value?.absolutePath ?? resolveWorkspacePath(cwd, file.path)
        const renderSlot = markdownSlots(scope, props, info, root, (path, params) =>
          openBackground(scope.sidebarRight, props.sessionId, info, cwd, path, undefined, params))
        if (!scope.sidebarRightTabs.get('files')) return <Native {...props} renderSlot={renderSlot} />
        if (!namesDirectory(meta.failure)) return <PathNavigation path={root} file t={t}
          enter={browsePath => tab.actions.openTab('files', { params: { browsePath } })}>
          {() => <Native {...props} renderSlot={renderSlot} />}
        </PathNavigation>
        if (revealableDirectory(file, props.sessionId, cwd)) return <Native {...props} />
        if (cwd && treeRootOf(cwd) === treeRootOf(root)) return <WorkspaceRoot tab={tab} />
        return <FolderPage key={JSON.stringify([tab.id, tab.navigation.revision, root, cwd])}
          ctx={scope} props={props} info={info} initial={root} project={cwd}
          visibility={visibility} t={t} external Body={FilesBody} />
      })
  })
}
