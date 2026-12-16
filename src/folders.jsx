import { useCallback, useEffect, useLayoutEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { selectSessionDirectory } from '@deepseek-ai/dsh-api-session-controller/client/directories'
import { resolveWorkspacePath } from '@deepseek-ai/dsh-util-workspace-path'
import { namesDirectory } from '@deepseek-ai/dsh-client-ui-sidebar-documentpreview/src/client/failure-line.ts'
import { revealableDirectory } from '@deepseek-ai/dsh-client-ui-sidebar-documentpreview/src/client/directory-handoff.ts'
import { hostFileOf } from '@deepseek-ai/dsh-client-ui-sidebar-documentpreview/src/client/rpc.ts'
import { FilesBody } from '@deepseek-ai/dsh-client-ui-sidebar-files/src/client/FilesBody.tsx'
import { treeRootOf } from '@deepseek-ai/dsh-client-ui-sidebar-files/src/client/workspace-tree.ts'
import { name } from './preferences.js'
import { adaptPreview } from './preview-slots.js'
import { installFolderMenu } from './folder-menu.js'
import { HiddenToggle, installHiddenFiles } from './hidden-files.jsx'
import { folderView } from './folder-view.js'
import { historyFor, remember, visit } from './folder-history.js'
import { folderAccessory, FolderTools, PathNavigation } from './folder-navigation.jsx'

const actions = 'sidebar.right.tab.files.actions'
const navigator = 'sidebar.files.navigator'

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

// 只给目录页提供行尾动作。文件预览旁的工作区导航原样传递。
function bindTree(entry) {
  const Native = entry.component
  function Navigator({ directoryView, accessory, ...props }) {
    if (!accessory) return <Native {...props} />
    const render = (slot, input, options) => props.renderFactorySlot(slot, input, slot === 'sidebar.files.tree'
      ? { ...options, slots: { ...options?.slots, accessory } } : options)
    return <Native {...props} {...directoryView} renderFactorySlot={render} />
  }
  entry.component = Navigator
  return () => { if (entry.component === Navigator) entry.component = Native }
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
  const accessory = useMemo(() => folderAccessory(enter, view?.links, t), [enter, view, t])
  const target = { ...info, tab: {
    ...tab, signal: view?.lifetime.signal ?? tab.signal,
    navigation: { ...tab.navigation, params: { path: reveal } },
  } }
  const files = ctx.locale.bind('sidebarFiles')
  const renderFactorySlot = (slot, input, options) => props.renderFactorySlot(slot,
    slot === navigator ? { ...input, directoryView: view, accessory } : input, options)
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
    installFolderMenu(scope)
    const visibility = installHiddenFiles(scope, scope.locale.bind('sidebarFiles'))
    const t = scope.locale.bind(name)
    scope.slots.inject(actions, () => bindTree(scope.slots.hostFace().factoryOf(navigator)))
    adaptPreview(scope, 'sidebar.right.pane.tab', '@deepseek-ai/dsh-client-ui-sidebar-files', Native =>
      function FilesPage(props) {
        const info = props.useTabInfo()
        const project = props.useSessions(list => selectSessionDirectory(list, props.sessionId))
        if (!project) return <Native {...props} />
        return <FolderPage key={JSON.stringify([info.tab.id, info.tab.navigation.revision, project])}
          ctx={scope} props={props} info={info} initial={project} project={project}
          visibility={visibility} t={t} Body={Native} />
      })
    adaptPreview(scope, 'sidebar.right.pane.tab', '@deepseek-ai/dsh-client-ui-sidebar-documentpreview', Native =>
      function DirectoryPreview(props) {
        const info = props.useTabInfo()
        const { tab } = info
        const meta = props.useResource(tab.contentId)
        const cwd = props.useSessions(list => selectSessionDirectory(list, props.sessionId))
        const file = hostFileOf(tab.contentId)
        if (!scope.sidebarRightTabs.get('files') || file.sessionId !== props.sessionId) return <Native {...props} />
        const root = meta.value?.absolutePath ?? resolveWorkspacePath(cwd, file.path)
        if (!namesDirectory(meta.failure)) return <PathNavigation path={root} file t={t}
          enter={browsePath => tab.actions.openTab('files', { params: { browsePath } })}>
          {() => <Native {...props} />}
        </PathNavigation>
        if (revealableDirectory(file, props.sessionId, cwd)) return <Native {...props} />
        if (cwd && treeRootOf(cwd) === treeRootOf(root)) return <WorkspaceRoot tab={tab} />
        return <FolderPage key={JSON.stringify([tab.id, tab.navigation.revision, root, cwd])}
          ctx={scope} props={props} info={info} initial={root} project={cwd}
          visibility={visibility} t={t} external Body={FilesBody} />
      })
  })
}
