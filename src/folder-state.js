// 同一路径可能在不同历史位置有不同的视图。历史分支消失或标签关闭后一起释放。
const snapshots = new WeakMap()

/** 独立页卸载时只留展开偏好和阅读位置，不保留目录内容、旧查询结果或监听。 */
export function restoreFolder(entry, paneId, store, face, signal) {
  const saved = snapshots.get(entry)
  const { actions } = store
  if (saved) {
    actions.start(paneId, entry.root)
    for (const path of saved.expanded) {
      if (path !== entry.root) actions.toggled(paneId, path)
    }
    actions.searchBarShown(paneId, saved.searchBarOpen)
  }
  let navigator
  let focus = saved?.focus
  const offsets = { ...saved?.offsets }
  let restoring = saved
  const onFocus = event => {
    if (event.target.matches('[data-files-search]')) focus = { search: true }
    else if (event.target.closest('[data-files-body]')) {
      focus = { path: event.target.closest('[data-files-entry]')?.dataset.filesPath }
    }
  }
  const onScroll = event => {
    if (event.target.matches('[data-files-body]')) offsets[event.target.dataset.filesView] = event.target.scrollTop
  }
  function save() {
    const pane = store.getSnapshot().byPane[paneId]
    if (!pane?.tree) return
    snapshots.set(entry, {
      expanded: pane.tree.expanded, query: pane.query, searchBarOpen: pane.searchBarOpen,
      searchExpanded: pane.search?.result?.tree?.expanded, offsets, focus,
    })
  }
  function detach() {
    navigator?.removeEventListener('focusin', onFocus)
    navigator?.removeEventListener('scroll', onScroll, true)
    navigator = undefined
  }
  signal.addEventListener('abort', detach, { once: true })
  return {
    navigatorDrawn(id, element, closable) {
      if (navigator) { save(); detach() }
      if (element) {
        navigator = element
        element.addEventListener('focusin', onFocus)
        element.addEventListener('scroll', onScroll, true)
      }
      face.navigatorDrawn(id, element, closable)
    },
    hold(id, root) {
      const release = face.hold(id, root)
      if (restoring?.query) face.setQuery(id, root, restoring.query)
      return release
    },
    // 原生树按层异步加载，等最后一个可见祖先列完再恢复位置。
    restore(pane) {
      if (!restoring || !navigator || !pane?.tree || pane.search?.pending) return
      if (Object.values(pane.tree.levels).some(level => level.kind === 'loading')) return
      const body = navigator.querySelector('[data-files-body]')
      if (!body) return
      const snapshot = restoring
      restoring = undefined
      const results = pane.search?.result?.tree
      if (results && snapshot.searchExpanded) {
        for (const path of results.expanded) {
          if (!snapshot.searchExpanded.includes(path)) face.toggleSearch(paneId, path)
        }
      }
      const offset = snapshot.offsets[body.dataset.filesView]
      if (offset !== undefined) body.scrollTop = offset
      if (!snapshot.focus) return
      const active = document.activeElement
      // 搜索或逐层列目录可能很晚才完成。用户已聚焦其他控件时，不把焦点拉回旧选中项。
      if (active !== document.body && active !== body) return
      const target = snapshot.focus.search ? navigator.querySelector('[data-files-search]')
        : snapshot.focus.path ? body.querySelector('[data-files-path="' + CSS.escape(snapshot.focus.path) + '"] button') : body
      target?.focus({ preventScroll: true })
    },
  }
}
