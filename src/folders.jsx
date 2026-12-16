import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { IconRefreshOutlineRegular, PathLabel, Tooltip } from '@deepseek-ai/dsh-client-ui-primitives'
import { selectSessionDirectory } from '@deepseek-ai/dsh-api-session-controller/client/directories'
import { resolveWorkspacePath, sessionFileAddress } from '@deepseek-ai/dsh-util-workspace-path'
import { namesDirectory } from '@deepseek-ai/dsh-client-ui-sidebar-documentpreview/src/client/failure-line.ts'
import { revealableDirectory } from '@deepseek-ai/dsh-client-ui-sidebar-documentpreview/src/client/directory-handoff.ts'
import { hostFileOf } from '@deepseek-ai/dsh-client-ui-sidebar-documentpreview/src/client/rpc.ts'
import { createFilesStore } from '@deepseek-ai/dsh-client-ui-sidebar-files/src/client/store.ts'
import { DirectoryNode } from '@deepseek-ai/dsh-client-ui-sidebar-files/src/client/directory-node.ts'
import { parentOf, treeRootOf, workspaceDirectories, workspaceEntries } from '@deepseek-ai/dsh-client-ui-sidebar-files/src/client/workspace-tree.ts'
import css from '@deepseek-ai/dsh-client-ui-sidebar-files/src/client/FilesBody.module.css'
import { endpoint, name } from './preferences.js'
import { adaptPreview } from './preview-slots.js'
import { installFolderMenu } from './folder-menu.js'
import { HiddenToggle, installHiddenFiles } from './hidden-files.jsx'

// 外部目录只在打开和手动刷新时读取，避免为工作区外的每层目录创建常驻监听。
async function* initialListing() { yield 'ready' }

function ExternalFolder({ root, tab, sessionId, useContextMenu, renderFactorySlot, t, denied, visibility }) {
  const { getTriggerProps } = useContextMenu()
  const showHidden = useSyncExternalStore(visibility.subscribe, visibility.getSnapshot)
  // 单独的标签页实例可复用原生加载、收起和删项逻辑，不影响会话原有工作区树。
  const [store] = useState(() => {
    const instance = createFilesStore().create(sessionId)
    instance.actions.start(tab.id, root)
    return instance
  })
  const { actions } = store
  const tree = useSyncExternalStore(store.subscribe, store.getSnapshot).byPane[tab.id].tree
  const { expanded, levels } = tree
  const node = useRef()
  const refresh = () => { void node.current?.refreshTree() }
  useEffect(() => tab.actions.bindCommands({ refresh }), [tab.actions])
  useEffect(() => {
    const load = async (path, signal) => {
      actions.loading(tab.id, path)
      const response = await fetch(endpoint.slice(1), {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, signal,
        body: JSON.stringify({ root, path }),
      }).catch(() => null)
      const level = response?.ok ? await response.json().catch(() => null) : null
      if (signal.aborted) return
      if (level) actions.loaded(tab.id, path, level)
      else actions.failed(tab.id, path, {
        code: response?.status === 404 ? 'workspace-file/not-found' : 'denied', message: denied,
      })
      return level ?? undefined
    }
    const kept = store.getSnapshot().byPane[tab.id].tree.expanded
    const owner = new DirectoryNode(root, load, initialListing, (path, error) => {
      actions.failed(tab.id, path, { code: 'gateway/internal', message: error.message })
    }, tab.signal, kept).open()
    node.current = owner
    return () => { void owner.close() }
  }, [store, actions, root, tab.id, tab.signal, denied])

  function toggle({ path }, show) {
    const parent = node.current?.find(parentOf(tree, path))
    if (!parent) return
    actions.toggled(tab.id, path)
    const next = store.getSnapshot().byPane[tab.id].tree.expanded
    node.current.setExpanded(next)
    if (show) parent.expand(path, next)
    else void parent.collapse(path)
  }
  const menu = (path, kind) => getTriggerProps({ kind, value: { sessionId, path } })
  return <div className={css.page} data-files-page="">
    <div className={css.header}>
      <PathLabel path={root} className={css.path} data-files-path="" {...menu(root, 'directory')} />
      <Tooltip label={t('reload')} side="bottom" delayMs={500}>
        <button type="button" className={css.tool} aria-label={t('reload')} onClick={refresh}>
          <IconRefreshOutlineRegular />
        </button>
      </Tooltip>
      <HiddenToggle visibility={visibility} t={t} />
    </div>
    <div className={css.body} data-files-body="" data-files-root={root}>
      {renderFactorySlot('sidebar.files.tree', {
        root: treeRootOf(root), expanded, entries: workspaceEntries(levels, showHidden),
        directories: workspaceDirectories(tree, t, showHidden),
        onToggle: toggle, onOpen: entry => tab.actions.openResource(sessionFileAddress(sessionId, entry.path)),
        rowTriggerProps: (entry, kind) => menu(entry.path, kind),
      })}
    </div>
  </div>
}

function WorkspaceRoot({ tab }) {
  useEffect(() => {
    tab.actions.openTab('files', { replaceTab: true })
    tab.actions.close()
  }, [tab.actions])
  return null
}

/** 沿用原文档地址和资源状态，只有 Host 已确认的目录才进入目录视图。 */
export function installFolders(ctx) {
  ctx.inject(['remote', 'sessions', 'locale', 'slots', 'contextMenus', 'sidebarRight', 'sidebarRightTabs', 'remote.workspaceFiles'], scope => {
    installFolderMenu(scope)
    const t = scope.locale.bind('sidebarFiles')
    const visibility = installHiddenFiles(scope, t)
    const labels = scope.locale.bind(name)
    adaptPreview(scope, 'sidebar.right.pane.tab', '@deepseek-ai/dsh-client-ui-sidebar-documentpreview', Native =>
      function DirectoryPreview(props) {
        const { tab } = props.useTabInfo()
        const meta = props.useResource(tab.contentId)
        const cwd = props.useSessions(list => selectSessionDirectory(list, props.sessionId))
        const file = hostFileOf(tab.contentId)
        if (!namesDirectory(meta.failure) || !scope.sidebarRightTabs.get('files') ||
            file.sessionId !== props.sessionId || revealableDirectory(file, props.sessionId, cwd)) return <Native {...props} />
        const root = resolveWorkspacePath(cwd, file.path)
        if (cwd && treeRootOf(cwd) === treeRootOf(root)) return <WorkspaceRoot tab={tab} />
        return <ExternalFolder {...props} key={JSON.stringify([tab.id, root])} root={root} tab={tab}
          t={t} denied={labels('denied')} visibility={visibility} />
      })
  })
}
