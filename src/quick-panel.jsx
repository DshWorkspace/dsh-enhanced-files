import { useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import {
  Button, FileTypeIcon, IconCloseOutlineRegular, IconEllipsisOutlineRegular, IconSearchOutlineRegular,
  Input, Menu, Modal, PathLabel, SegmentedTabs, Switch, classifyFileType, observeComposition, writeClipboard,
} from '@deepseek-ai/dsh-client-ui-primitives'
import tree from '@deepseek-ai/dsh-client-ui-sidebar-files/src/client/FileTree.module.css'
import { middleClick } from './path-menu.js'
import { FavoriteStar } from './favorite-star.jsx'
import { targetKey } from './quick-records.js'
import { installCompactPath } from './compact-path.js'
import { quickResults } from './quick-results.js'
import './quick-panel.css'

const categories = {
  all: 'quickAll', tabs: 'quickTabs', workspaces: 'quickWorkspaces', recent: 'quickRecent', favorites: 'quickFavorites',
}

function sessionLabel(tab, t) {
  return [tab.source, tab.title || t('quickUntitled')].filter(Boolean).join(' · ')
}

function Result({ row, t, id, selected, expanded, select, open, access, more }) {
  const { path, kind, tab, tabs, name } = row
  const title = row.workspaceNames[0] || name
  const source = tabs.length ? sessionLabel(tabs[0], t) + (tabs.length > 1 ? ' +' + (tabs.length - 1) : '') : ''
  return <div className={selected ? tree.row + ' ' + tree.current : tree.row}
    data-quick-path={path} data-quick-tab={tab?.tabId} onContextMenu={more}
    onMouseMove={event => { if (event.movementX || event.movementY) select() }}>
    <button type="button" data-quick-open="" id={id} role="option" aria-selected={selected} tabIndex={-1}
      className={tree.action} title={[path, source].filter(Boolean).join('\n')}
      {...middleClick(() => open(row, 'background'))} onClick={() => open(row)}>
      <FileTypeIcon className={tree.fileIcon} kind={kind === 'directory' ? 'folder' : classifyFileType(name)} size={16} />
      <span data-quick-caption="">
        <span className={tree.name}>{title}</span>
        <PathLabel path={path} />
      </span>
      {!tab && source && <span className={tree.name} data-quick-source="">{source}</span>}
    </button>
    <FavoriteStar access={access} t={t} target={row} data-quick-star="" />
    <Button size="sm" data-quick-more="" title={t('quickMore')} aria-label={t('quickMore')}
      aria-haspopup="menu" aria-expanded={expanded} onClick={more}><IconEllipsisOutlineRegular size={16} /></Button>
  </div>
}

/** 键盘、触屏行尾按钮和右键共用菜单。来源标签只交给「转到原会话」。 */
function menuItems(row, t) {
  const action = (id, key) => ({ id, label: <span data-quick-action={id}>{t(key)}</span> })
  const items = [action('background', 'openBackground'), action('locate', 'locateTree'), action('float', 'quickFloat')]
  if (row.tabs.length) {
    const original = action('original', 'quickOriginal')
    if (row.tabs.length > 1) {
      original.submenu = row.tabs.map((tab, index) => ({
        id: String(index), label: <span data-quick-origin={tab.sessionId}>{sessionLabel(tab, t)}</span>,
      }))
    }
    items.push(original)
  }
  items.push({ id: 'sep', type: 'separator' }, action('copy', 'quickCopy'),
    action('favorite', 'addFavorite'))
  if (Number.isFinite(row.recency)) items.push(action('remove', 'quickRemove'))
  return items
}

function Panel({ ctx, access, t, state }) {
  const prefix = useId()
  const input = useRef(null)
  const list = useRef(null)
  const composition = useRef(null)
  const [filter, setFilter] = useState(state.panel.filter)
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState('')
  const [menu, setMenu] = useState()
  const [error, setError] = useState('')
  const rows = useMemo(() => quickResults(state, filter, query), [state, filter, query])
  const index = Math.max(0, rows.findIndex(row => row.key === selected))
  const current = rows[index]
  const filters = Object.entries(categories).map(([value, key]) => ({
    value, label: <span data-quick-filter={value}>{t(key)}</span>, id: prefix + value, panelId: prefix,
  }))
  useLayoutEffect(() => installCompactPath(list.current), [])
  useLayoutEffect(() => {
    composition.current = observeComposition(document)
    return () => composition.current.dispose()
  }, [])

  function reset() {
    setError('')
    setMenu(undefined)
    setSelected('')
    list.current.scrollTop = 0
    input.current.focus()
  }

  async function open(row, mode = 'open') {
    setError('')
    const target = row.tab ?? { path: row.path, kind: row.kind }
    if (!await access.open(target, mode)) setError(t(mode === 'original' ? 'quickMissing' : 'quickFailed'))
  }

  function more(row, event) {
    event.preventDefault()
    setSelected(row.key)
    const pointer = event.type === 'contextmenu' && event.button === 2
    const rect = event.currentTarget.getBoundingClientRect()
    const point = pointer ? { x: event.clientX, y: event.clientY } : { x: rect.right, y: rect.bottom }
    setMenu({ row, point })
  }

  async function choose(id) {
    const { row } = menu
    const { path, kind } = row
    setMenu(undefined)
    setError('')
    input.current.focus()
    if (id === 'favorite') access.toggle({ path, kind })
    else if (id === 'remove') access.remove({ path, kind })
    else if (id === 'copy') {
      const done = await writeClipboard(path)
      ctx.contextMenus.notify(t(done ? 'quickCopied' : 'quickCopyFailed'), done)
    } else if (id === 'original' || row.tabs[id]) {
      await open({ tab: row.tabs[id] ?? row.tabs[0] }, 'original')
    } else await open(row, id)
  }

  function keydown(event) {
    if (!current || menu || composition.current.guards(event.nativeEvent)) return
    const { key } = event
    if (key === 'ArrowUp' || key === 'ArrowDown') {
      event.preventDefault()
      const next = (index + (key === 'ArrowUp' ? -1 : 1) + rows.length) % rows.length
      setSelected(rows[next].key)
      document.getElementById(prefix + next).scrollIntoView({ block: 'nearest' })
    } else if (key === 'Enter') {
      event.preventDefault()
      if (!event.repeat) void open(current)
    } else if (key === 'ContextMenu' || (event.shiftKey && key === 'F10')) more(current, event)
  }

  function switchCategory(value) {
    setFilter(value)
    reset()
  }

  function group(row, previous) {
    if (filter === 'tabs' && row.tab.sessionId !== previous?.tab.sessionId) {
      const label = sessionLabel(row.tab, t)
      const heading = row.tab.sessionId === state.panel.sessionId ? t('quickCurrent') + ' · ' + label : label
      return <div className={tree.note + ' ' + tree.name} title={heading}>{heading}</div>
    }
    if (filter !== 'all' || query.trim() || row.category === previous?.category) return null
    const { category } = row
    const count = category === 'tabs' ? state.tabs.length : new Set(state[category].map(targetKey)).size
    return <Button size="sm" data-quick-group={category} onClick={() => switchCategory(category)}>
      <span>{t(categories[category])}</span>
      <span>{t('quickShowAll', { count: String(count) })}</span>
    </Button>
  }

  return <Modal open headless title={t('quickAccess')} onClose={() => access.hide()} className="dsh-quick-access">
    <div data-quick-panel="">
      <header>
        <div data-quick-heading="">
          <h2>{t('quickAccess')}</h2>
          <span className={tree.name}>{t('quickDestination', { name: state.panel.title || t('quickUntitled') })}</span>
          <Button size="sm" aria-label={t('quickClose')} onClick={() => access.hide()}><IconCloseOutlineRegular size={16} /></Button>
        </div>
        <Input type="search" data-quick-input="" data-modal-autofocus="" ref={input} spellCheck={false} autoComplete="off"
          icon={<IconSearchOutlineRegular size={16} />} value={query} placeholder={t('quickSearch')} aria-label={t('quickSearch')}
          role="combobox" aria-expanded="true" aria-controls={prefix + 'list'} aria-activedescendant={current && prefix + index}
          onChange={event => { setQuery(event.target.value); reset() }} onKeyDown={keydown} />
        <SegmentedTabs size="sm" items={filters} label={t('quickCategories')} value={filter}
          onChange={switchCategory} />
      </header>
      {error && <div data-quick-error="" role="alert">{error}</div>}
      <div role="tabpanel" id={prefix} aria-labelledby={prefix + filter} data-quick-results="" ref={list}>
        {!current && <div role="status">{t(query.trim() ? 'quickNoMatch'
          : filter === 'favorites' ? 'quickEmptyFavorites' : 'quickEmpty')}</div>}
        <div role="listbox" id={prefix + 'list'} aria-label={t(categories[filter])}>
          {rows.map((row, offset) => <div role="presentation" key={row.key}>
            {group(row, rows[offset - 1])}
            <Result row={row} t={t} id={prefix + offset} selected={index === offset}
              expanded={menu?.row.key === row.key} select={() => setSelected(row.key)} open={open}
              access={access} more={event => more(row, event)} />
          </div>)}
        </div>
      </div>
      {filter === 'recent' && <footer>
        <span data-quick-recording=""><Switch checked={state.recording} onChange={value => access.recording(value)}
          label={t('quickRecording')} />{t('quickRecording')}</span>
        <Button size="sm" data-quick-clear="" disabled={!state.recent.length} onClick={() => access.clear()}>{t('quickClear')}</Button>
      </footer>}
      {menu && <Menu open autoFocus portal contextual anchor={null} anchorPoint={menu.point} returnFocus={() => input.current}
        items={menuItems(menu.row, t)} selectedId={menu.row.favorite ? 'favorite' : undefined} onClose={() => setMenu(undefined)} onSelect={choose} />}
    </div>
  </Modal>
}

/** 放在 shell.overlay 的单个入口，切换会话或撤销权限时清除上一次的查询和菜单。 */
export function QuickPanel({ ctx, access, t }) {
  const state = useSyncExternalStore(access.subscribe, access.getSnapshot)
  return state.enabled && state.panel
    ? <Panel key={state.panel.sessionId} ctx={ctx} access={access} state={state} t={t} />
    : null
}
