import { useCallback, useEffect, useLayoutEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { resolveWorkspacePath, workspaceTitleOf } from '@deepseek-ai/dsh-util-workspace-path'
import { namesDirectory } from '@deepseek-ai/dsh-client-ui-sidebar-documentpreview/src/client/failure-line.ts'
import { revealableDirectory } from '@deepseek-ai/dsh-client-ui-sidebar-documentpreview/src/client/directory-handoff.ts'
import { FilesBody } from '@deepseek-ai/dsh-client-ui-sidebar-files/src/client/FilesBody.tsx'
import { treeRootOf } from '@deepseek-ai/dsh-client-ui-sidebar-files/src/client/workspace-tree.ts'
import { name } from './preferences.js'
import { adaptPreview, localSessionFile, useSessionLocation } from './preview-slots.js'
import { folderRowMenu, installPathMenus, pathHeaderMenu, previewMenuTarget } from './path-menu.js'
import { DeviceDownload } from './device-actions.jsx'
import { HiddenToggle, installHiddenFiles } from './hidden-files.jsx'
import { folderView } from './folder-view.js'
import { installTemporaryPreview } from './temporary-preview.jsx'
import { installMultiSelect } from './multiselect.jsx'
import { DirectoryListing } from './directory-listing.jsx'
import { DirectorySearch } from './directory-search.jsx'
import { installHistoryControls, historyMouse } from './history-controls.js'
import { installTabManagement } from './tab-management.js'
import { historyFor, remember, visit } from './folder-history.js'
import { folderAccessory, FolderTools } from './folder-navigation.jsx'
import { PathNavigation } from './path-navigation.jsx'
import { FavoriteStar } from './favorite-star.jsx'
import { FolderMenu } from './folder-menu.jsx'
import { quickAccess } from './quick-access.js'
import { installQuickEntry } from './quick-entry.jsx'
import { registerPicker } from './picker-registration.js'
import { DirectoryPicker } from './directory-picker.jsx'
import { openTarget } from './open-target.js'
import { markdownSlots } from './markdown-preview.jsx'

const actions = 'sidebar.right.tab.files.actions'
const searchRequests = new WeakMap()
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
function bindTree(entry, t, projects) {
  const Native = entry.component
  function Navigator({ directoryView, view, accessory, rowMenu, ...props }) {
    if (!accessory) return <Native {...props} />
    const render = (slot, input, options) => slot !== 'sidebar.files.tree'
      ? props.renderFactorySlot(slot, input, options)
      : <DirectoryListing {...{ input, view, rowMenu, accessory, t, projects }} nativeT={props.t}>
        {(next, action) => props.renderFactorySlot(slot, next, {
          ...options, slots: { ...options?.slots, accessory: action },
        })}
      </DirectoryListing>
    return <DirectorySearch {...props} {...directoryView} navigator={Native} paneId={rowMenu.paneId}
      view={view} label={t('view.levelOnly')} useContextMenu={() => rowMenu} renderFactorySlot={render} />
  }
  entry.component = Navigator
  return () => { if (entry.component === Navigator) entry.component = Native }
}

// 文件页和独立页的 store 属于不同的组件生命周期。只在本层列表读取成功后记录访问。
function FolderVisit({ files, info: { panel, tab }, root, access, sessionId, project, initial }) {
  const pane = files.useStore(state => state.byPane[panel.id])
  const ready = pane?.tree?.root === root && pane.tree.levels[root]?.kind === 'ready'
  useEffect(() => {
    if (ready) files.restore?.(pane)
  }, [pane, ready, files.restore])
  useEffect(() => {
    if (!ready || tab.signal.aborted) return
    access.position(sessionId, tab, initial, project, root)
    if (tab.visible) access.visited({ path: root, kind: 'directory' })
  }, [ready, access, tab.id, tab.signal, tab.visible, sessionId, initial, project, root])
  const { params, revision } = tab.navigation
  useEffect(() => {
    if (!params?.focusSearch || !ready || searchRequests.get(tab.signal) === revision) return
    searchRequests.set(tab.signal, revision)
    files.focus(panel.id)
  }, [params, revision, ready, tab.signal, panel.id, files.focus])
  return null
}

function FolderPage({ ctx, initial, project, info, props, visibility, external, Body, t, access, selection, preview, starGap }) {
  const { tab } = info
  const gap = useSyncExternalStore(starGap.subscribe, () => starGap.get())
  const [history, change] = useState(() => {
    const saved = access.tab(props.sessionId, tab.id)
    return historyFor(tab, initial, project, saved?.kind === 'directory' ? saved.path : undefined)
  })
  useLayoutEffect(() => remember(tab, history), [tab, history])
  const entry = history.entries[history.index]
  const { root, reveal } = entry
  const enter = useCallback((path, target) => change(current => visit(current, path, target)), [])
  // 项目本身保留原有树、监听和搜索偏好。其余位置按目录建立独立生命周期。
  const local = !external && root === project
  const { sessionId } = props
  const view = useMemo(() => local ? undefined : folderView(ctx, sessionId, entry, info.panel.id, visibility, t),
    [ctx, local, entry, info.panel.id, sessionId, visibility, t])
  useEffect(() => () => view?.lifetime.abort(), [view])
  const menu = props.useContextMenu()
  const openBackground = useCallback((path, kind, params) =>
    openTarget(ctx, sessionId, { path, kind }, 'background', info.panel.id, params), [ctx, sessionId, info.panel.id])
  const rowMenu = useMemo(() => ({
    ...folderRowMenu(menu.getTriggerProps, enter, openBackground, info.panel.id, sessionId, preview),
    sessionId, selection,
  }), [menu, enter, openBackground, info.panel.id, sessionId, preview, selection])
  const accessory = useMemo(() => folderAccessory(enter, view?.links, t,
    path => rowMenu.getTriggerProps({ kind: 'directory', value: { sessionId, path } }), access),
    [enter, view, t, rowMenu, sessionId, access])
  const target = { ...info, tab: {
    ...tab, signal: view?.lifetime.signal ?? tab.signal,
    navigation: { ...tab.navigation, params: { path: reveal } },
  } }
  const nativeT = ctx.locale.bind('sidebarFiles')
  const files = view ?? props
  // 操作区和原生文件树共用当前层的视图选项与菜单目标，不复制一套菜单回调。
  return <PathNavigation activeMenu={ctx.contextMenus.active} key={root} path={root} enter={enter} t={t} home={ctx.remote.$host?.home}
    style={{ '--favorite-star-gap': gap + 'px' }}
    mouse={historyMouse(history, change)} {...{ menu, tab, sessionId, project, access, openBackground, history, change }} showHidden={visibility}>
    {(edit, toggleHistory, expanded) => <FolderMenu rowMenu={rowMenu} files={files} entry={entry}>
      {(listing, blank, collapse) => <>
        <FolderVisit {...{ files, info, root, access, sessionId, project, initial }} />
        <Body {...props} {...view} t={nativeT} useTabInfo={() => target} useContextMenu={() => rowMenu.header}
          renderFactorySlot={(slot, input, options) => props.renderFactorySlot(slot,
            slot === navigator ? { ...input, view: listing, directoryView: view, accessory, rowMenu } : input, options)}
          renderSlot={(slot, input) => <>
            <FolderTools {...{ menu, collapse, tab, history, change, enter, t, edit, access, toggleHistory, expanded }} />
            <div data-folder-handoff="">
              {external ? <>
                <HiddenToggle visibility={visibility} t={nativeT} />
                <DirectoryAction ctx={ctx} absolutePath={root} />
              </> : props.renderSlot(slot, input)}
            </div>
            <div data-folder-more="">{props.renderFactorySlot('contextMenu.button', {
              target: blank, label: t('quickMore'), size: 'sm',
            })}</div>
          </>} />
      </>}
    </FolderMenu>}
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
export function installFolders(ctx, config, remote) {
  ctx.inject(['remote', 'sessions', 'workspaces', 'uiWorkspace', 'locale', 'slots', 'contextMenus', 'sidebarRight', 'sidebarRightTabs', 'remote.workspaceFiles', 'typert'], scope => {
    const access = quickAccess(scope)
    installPathMenus(scope, access, remote)
    const visibility = installHiddenFiles(scope, scope.locale.bind('sidebarFiles'), config.showHidden)
    const t = scope.locale.bind(name)
    scope.inject(['shortcuts', 'remoteAccess'], child => {
      const browser = child.locale.bind('directory-browser')
      registerPicker(child, config.directoryPicker, access, function Picker({ open, busy, onPicked, onCancel, useRemoteAccess }) {
        return open && <DirectoryPicker ctx={child} {...{ access, visibility, t, browser, busy, onPicked, onCancel, useRemoteAccess }} />
      })
    })
    installQuickEntry(scope, access, t)
    installHistoryControls(scope, t)
    const preview = installTemporaryPreview(scope, config, access, t)
    const selection = installMultiSelect(scope, access, t)
    const Pin = installTabManagement(scope, access, t, preview)
    scope.slots.inject(actions, () => bindTree(scope.slots.hostFace().factoryOf(navigator), t, access.projects))
    const previewId = '@deepseek-ai/dsh-client-ui-sidebar-documentpreview'
    const ready = () => access.getSnapshot().ready
    for (const id of [filesId, previewId]) {
      adaptPreview(scope, 'sidebar.right.pane.tab.title', id, Native =>
        function ResourceTitle(props) {
          const info = props.useTabInfo()
          const file = localSessionFile(info.tab.contentId)
          const read = () => file && access.title(props.sessionId, info.tab.id)
          const title = useSyncExternalStore(access.subscribe, read)
          const tab = file ? { ...info.tab, title: title || workspaceTitleOf(file.path) } : info.tab
          return <><Pin sessionId={props.sessionId} tabId={tab.id} />
            <preview.Title sessionId={props.sessionId} tabId={tab.id} paneId={info.panel.id}>
              <Native {...props} useTabInfo={() => ({ ...info, tab })} />
            </preview.Title></>
        })
    }
    adaptPreview(scope, 'sidebar.right.pane.tab', filesId, Native =>
      function FilesPage(props) {
        const info = props.useTabInfo()
        const { cwd: project, hostId } = useSessionLocation(props)
        const loaded = useSyncExternalStore(access.subscribe, ready)
        if (hostId !== undefined) return <Native {...props} />
        const folder = localSessionFile(info.tab.contentId)
        const directory = folder?.sessionId === props.sessionId ? folder.path : undefined
        if (!project && !directory) return <Native {...props} />
        if (!loaded) return null
        return <FolderPage key={JSON.stringify([info.tab.id, info.tab.navigation.revision, project])}
          ctx={scope} props={props} info={info} initial={directory ?? project} project={project} external={!!directory}
          {...{ access, selection, preview, visibility }} starGap={config.starGap} t={t} Body={Native} />
      })
    adaptPreview(scope, 'sidebar.right.pane.tab', previewId, Native =>
      function DirectoryPreview(props) {
        const info = props.useTabInfo()
        const { tab } = info
        const meta = props.useResource(tab.contentId)
        const { cwd, hostId } = useSessionLocation(props)
        const file = localSessionFile(tab.contentId)
        const loaded = useSyncExternalStore(access.subscribe, ready)
        const menu = props.useContextMenu()
        const current = props.useStore(state => state.byTab[tab.id])
        const device = useSyncExternalStore(remote.subscribe, remote.getSnapshot)
        const hasContent = !!current && !current.failure && (current.version !== undefined || !!current.complete || current.pages?.length > 0)
        const local = !!file && hostId === undefined && file.sessionId === props.sessionId
        const root = meta.value?.absolutePath ?? (file && resolveWorkspacePath(cwd, file.path))
        useEffect(() => {
          if (local && loaded && tab.visible && hasContent && !meta.failure) access.visited({ path: root, kind: 'file' })
        }, [local, loaded, tab.visible, hasContent, root, meta.failure])
        const openBackground = (path, kind, params) =>
          openTarget(scope, props.sessionId, { path, kind }, 'background', info.panel.id, params)
        const render = local ? markdownSlots(scope, props, info, root, (path, params) => openBackground(path, 'file', params))
          : props.renderSlot
        // 跨会话预览必须沿用资源地址里的会话。带 hostId 的执行主机文件仍完整交给 DSH。
        const renderSlot = (slot, input, options) => {
          const content = render(slot, input, options)
          const header = slot === 'sidebar.right.tab.document.actions'
          if (!header && slot !== 'sidebar.right.tab.document.unpreviewable') return content
          const showDevice = device && file && input.hostId === undefined
          return <>
            {header && local && <FavoriteStar data-preview-star="" access={access} t={t} target={{ path: root, kind: 'file' }} />}
            {showDevice && <DeviceDownload ctx={scope} t={t} sessionId={file.sessionId} path={input.absolutePath} prominent={!header} />}
            {content}
            {showDevice && header && props.renderFactorySlot('contextMenu.button', {
              target: previewMenuTarget(file.sessionId, input.absolutePath, info.panel.id), label: t('quickMore'), size: 'sm',
            })}
          </>
        }
        if (!local || !scope.sidebarRightTabs.get('files')) return <Native {...props} renderSlot={renderSlot} />
        if (!namesDirectory(meta.failure)) return <PathNavigation activeMenu={scope.contextMenus.active} path={root} file t={t}
          {...{ menu, tab, access, openBackground }} showHidden={visibility} sessionId={props.sessionId} project={cwd}
          enter={browsePath => tab.actions.openTab('files', { params: { browsePath } })}>
          {() => <Native {...props} useContextMenu={() => pathHeaderMenu(menu.getTriggerProps, info.panel.id, root)}
            renderSlot={renderSlot} />}
        </PathNavigation>
        if (!loaded) return null
        if (revealableDirectory(file, props.sessionId, cwd)) return <Native {...props} />
        if (cwd && treeRootOf(cwd) === treeRootOf(root)) return <WorkspaceRoot tab={tab} />
        return <FolderPage key={JSON.stringify([tab.id, tab.navigation.revision, root, cwd])}
          ctx={scope} props={props} info={info} initial={root} project={cwd}
          {...{ access, selection, preview, visibility }} starGap={config.starGap} t={t} external Body={FilesBody} />
      })
  })
}
