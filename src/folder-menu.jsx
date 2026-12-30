import { useDirectoryView } from './directory-listing.jsx'
import { directorySearchPane } from './directory-search.jsx'
import { parentOf } from '@deepseek-ai/dsh-client-ui-sidebar-files/src/client/workspace-tree.ts'

/** 搜索结果和目录树分别保存展开状态。先关子级再关父级，让原生控制器逐个释放目录监听。 */
function collapse(files, paneId, tree, searching) {
  const expanded = [...tree.expanded].sort((a, b) => b.length - a.length)
  while (expanded.length > 1) {
    const path = expanded[0]
    if (searching) files.toggleSearch(paneId, path)
    else {
      const parent = parentOf(tree, path)
      // 折叠的父目录下仍可能保留展开偏好，此时已经没有对应的活跃节点。
      if (expanded.includes(parent)) files.toggle(paneId, parent, path, expanded)
      else files.actions.toggled(paneId, path)
    }
    expanded.shift()
  }
}

/** 菜单只接收文件列表空白处的冒泡事件。行菜单已由 DSH 原生绑定阻止冒泡。 */
export function FolderMenu({ rowMenu, files, children, entry }) {
  const view = useDirectoryView(entry)
  const { paneId } = rowMenu
  const stored = files.useStore(state => state.byPane[paneId])
  const pane = directorySearchPane(stored, view.filter)
  const search = pane?.search
  const tree = search ? search.result?.tree : pane?.tree
  const collapseAll = tree?.expanded.length > 1 ? () => collapse(files, paneId, tree, !!search) : undefined
  const menu = rowMenu.blank(entry.root, { view: search ? undefined : view, collapse: collapseAll })
  const blank = event => event.target.closest('[data-files-body]') &&
    !event.target.closest('button, input, textarea, [contenteditable="true"], [data-files-entry]')
  return <div style={{ display: 'contents' }}
    onContextMenu={event => { if (blank(event)) menu?.onContextMenu(event) }}
    onKeyDown={event => { if (blank(event)) menu?.onKeyDown(event) }}>
    {children({ ...view, pane }, menu.target, collapseAll)}
  </div>
}
