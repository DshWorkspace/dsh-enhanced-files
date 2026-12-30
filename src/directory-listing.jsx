import { useEffect, useMemo, useRef, useState } from 'react'
import { fileExtension, fileSizeText, IconCloseOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import { FileTree } from '@deepseek-ai/dsh-client-ui-sidebar-files/src/client/FileTree.tsx'
import { childPath } from '@deepseek-ai/dsh-client-ui-sidebar-files/src/client/store.ts'
import { parentOf } from '@deepseek-ai/dsh-client-ui-sidebar-files/src/client/workspace-tree.ts'
import css from '@deepseek-ai/dsh-client-ui-sidebar-files/src/client/FilesBody.module.css'
import { checkIcon } from './menu-labels.js'
import { requestDirectory } from './folder-view.js'
import { SelectableTree } from './multiselect.jsx'
import { directoryOrder, visibleEntries } from './directory-order.js'
import { useFolderLabel } from './workspace-label.jsx'
import './directory-listing.css'

const views = new WeakMap()
const initial = { sort: 'name', descending: false, details: false, filter: null }
const date = new Intl.DateTimeFormat(undefined, { year: 'numeric', month: '2-digit', day: '2-digit' })

/** 视图选择随当前历史位置保存。关闭标签或丢弃前进分支后不再保留过滤文本。 */
export function useDirectoryView(entry) {
  const [view, set] = useState(() => views.get(entry) ?? initial)
  return {
    ...view,
    update(patch) {
      const next = { ...view, ...patch }
      views.set(entry, next)
      set(next)
    },
  }
}

export function viewMenu(view, t) {
  if (!view) return []
  const { update, filter, sort, details, descending } = view
  const item = (key, patch, checked) => ({
    id: key, label: t('view.' + key), icon: checked ? checkIcon : undefined, run: () => update(patch),
  })
  const fields = ['name', 'type', 'modified', 'size']
  return [
    item('filter', { filter: filter === null ? '' : null }, filter !== null),
    { id: 'sort', label: t('view.sort'), children: [
      ...fields.map(key => item(key, { sort: key }, key === sort)),
      { ...item('asc', { descending: false }, !descending), separatorBefore: true },
      item('desc', { descending: true }, descending),
    ] },
    item('details', { details: !details }, details),
  ]
}

/** 使用原生层级的文件大小。修改时间按需批量读取，只取可见层，刷新后的新列表不沿用旧时间。 */
function useProperties(tree, rows, dates, sizes) {
  const levels = tree.levels
  const drawn = useMemo(() => {
    const visible = new Set([tree.root])
    const expanded = new Set(tree.expanded)
    const paths = rows.filter(row => expanded.has(row.path)).map(row => row.path).sort((a, b) => a.length - b.length)
    for (const path of paths) if (visible.has(parentOf(tree, path))) visible.add(path)
    return [...visible].filter(path => levels[path]?.kind === 'ready')
  }, [tree, levels, rows])
  const [cache, setCache] = useState(new Map())
  useEffect(() => {
    if (!dates && !sizes) return
    const missing = drawn.filter(path => {
      const level = levels[path].level
      return !cache.has(level) && (dates || level.entries.some(item => item.type === 'file' && item.size === undefined))
    })
    if (!missing.length) return
    const request = new AbortController()
    const load = async path => {
      const level = levels[path].level
      const properties = level.entries.map(item => item.name)
      const { value } = properties.length
        ? await requestDirectory({ root: tree.root, path, properties }, request.signal) : {}
      return [level, new Map(value?.entries.map(item => [item.name, item]))]
    }
    Promise.all(missing.map(load)).then(entries => {
      if (request.signal.aborted) return
      const kept = drawn.map(path => levels[path].level).filter(level => cache.has(level))
      setCache(new Map([...kept.map(level => [level, cache.get(level)]), ...entries]))
    })
    return () => request.abort()
  }, [dates, sizes, drawn, levels, tree.root, cache])
  return useMemo(() => {
    const result = new Map()
    for (const path of drawn) {
      const level = levels[path].level
      const times = cache.get(level)
      for (const entry of level.entries) {
        const extra = times?.get(entry.name)
        result.set(childPath(path, entry.name), { size: entry.size ?? extra?.size, modified: extra?.modified })
      }
    }
    return result
  }, [drawn, levels, cache])
}

function propertiesText(entry) {
  const { type, size, modified } = entry.meta
  return [entry.path, type, size !== undefined && fileSizeText(size),
    modified !== undefined && new Date(modified).toLocaleString()].filter(Boolean).join('\n')
}

function DetailColumns({ entry }) {
  const { type, size, modified, kind } = entry.meta
  return <span data-file-details={kind} title={propertiesText(entry)}>
    <span>{type}</span>
    <span>{size === undefined ? '—' : fileSizeText(size)}</span>
    <span>{modified === undefined ? '—' : date.format(modified)}</span>
  </span>
}

function LevelFilter({ view, t }) {
  function close() { view.update({ filter: null }) }
  return <div className={css.searchBar} data-directory-filter="">
    <div className={css.searchField}>
      <input autoFocus className={css.searchInput} value={view.filter} placeholder={t('view.filter')}
        aria-label={t('view.filter')} autoComplete="off" spellCheck={false}
        onChange={event => view.update({ filter: event.target.value })}
        onKeyDown={event => {
          if (event.key === 'Escape' && !event.nativeEvent.isComposing) {
            event.preventDefault()
            event.stopPropagation()
            event.currentTarget.closest('[data-files-body]').focus()
            close()
          }
        }} />
      <button type="button" className={css.tool} aria-label={t('view.clear')} onClick={close}>
        <IconCloseOutlineRegular />
      </button>
    </div>
  </div>
}

function FolderRows({ input, files, view, rowMenu, accessory: Accessory, children, t }) {
  const tree = files.useStore(state => state.byPane[rowMenu.paneId].tree)
  const { count, rows } = useMemo(() => visibleEntries(input.root, input.entries, view.filter),
    [input.root, input.entries, view.filter])
  const data = useProperties(tree, rows, view.details || view.sort === 'modified', view.sort === 'size')
  const entries = useMemo(() => rows.map(entry => {
    const kind = entry.meta.kind
    const type = kind === 'file' ? fileExtension(entry.name).toUpperCase() || t('view.file') : t('view.' + kind)
    return { ...entry, meta: { ...entry.meta, ...data.get(entry.path), type } }
  }), [rows, data, t])
  const action = useMemo(() => view.details ? function Details({ entry }) {
    return <>
      <DetailColumns entry={entry} />
      <span data-file-tools=""><Accessory entry={entry} /></span>
    </>
  } : Accessory, [view.details, Accessory])
  const state = input.directories[input.root]
  const raw = view.sort === 'name' && !view.descending
  const order = useMemo(() => (level, byName) => directoryOrder(level, byName, view.sort, view.descending),
    [entries, view.sort, view.descending])
  const filtered = !rows.length && !!view.filter && !state?.loading && !state?.failure
  // 简洁列表只在指针停留时读这一行的修改时间，移动、换页后取消，不重绘整棵树。
  const hover = useRef()
  useEffect(() => () => hover.current?.abort(), [tree.root, entries])
  function hoverProps(entry) {
    if (entry.meta.modified !== undefined || view.details || !rowMenu.selection.enabled()) return
    return {
      onPointerEnter(event) {
        if (event.pointerType === 'touch') return
        hover.current?.abort()
        const controller = new AbortController()
        hover.current = controller
        const button = event.currentTarget
        const timer = setTimeout(async () => {
          const path = parentOf(tree, entry.path)
          const { value } = await requestDirectory({ root: tree.root, path, properties: [entry.name] }, controller.signal)
          const extra = value?.entries[0]
          if (!controller.signal.aborted && extra && button.isConnected) {
            button.title = propertiesText({ ...entry, meta: { ...entry.meta, ...extra } })
          }
        }, 250)
        controller.signal.addEventListener('abort', () => clearTimeout(timer), { once: true })
      },
      onPointerLeave() { hover.current?.abort() },
    }
  }
  const next = {
    ...input, entries,
    rowTriggerProps(entry, kind) {
      return { ...input.rowTriggerProps(entry, kind), title: propertiesText(entry), ...hoverProps(entry) }
    },
  }
  return <div data-directory-listing="">
    {view.filter !== null && <LevelFilter view={view} t={t} />}
    {filtered ? <p className={css.note} data-folder-filter-empty="">{t('view.empty')}</p>
      : <SelectableTree input={next} rowMenu={rowMenu}>{row => children(row, action, raw ? undefined : order)}</SelectableTree>}
    {state && !state.loading && !state.failure && <div data-directory-count="" className={css.searchStatus}>
      <span>{t('view.count', { folders: String(count.directory), files: String(count.file) })}</span>
      {count.other > 0 && <span>{t('view.others', { count: String(count.other) })}</span>}
      {state.truncated && <span data-directory-truncated="">{t('view.partial')}</span>}
      {!raw && <span>{t('view.' + view.sort)} {view.descending ? '↓' : '↑'}</span>}
    </div>}
  </div>
}

/** 搜索结果保持原生匹配、排序和统计，目录过滤不改变递归搜索范围。 */
export function DirectoryListing(props) {
  const { input, rowMenu, accessory, children, projects, t, nativeT } = props
  const folderLabel = useFolderLabel(projects, t)
  function render(row, action, order) {
    if (!folderLabel && !order) return children(row, action)
    return <FileTree {...row} t={nativeT} order={order} folderLabel={folderLabel} useFactorySlot={() => action} />
  }
  if (input.highlight !== undefined) {
    return <SelectableTree input={input} rowMenu={rowMenu}>{row => render(row, accessory)}</SelectableTree>
  }
  return <FolderRows {...props}>{render}</FolderRows>
}
