import { Fragment, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import {
  Button, IconChevronLeftOutlineRegular, IconChevronRightOutlineRegular, IconChevronUpOutlineRegular,
  IconClockOutlineRegular, IconCloseOutlineRegular, IconEditOutlineRegular, IconLayersOutlineRegular,
  IconSearchOutlineRegular, Menu, MenuItemButton, PathLabel,
} from '@deepseek-ai/dsh-client-ui-primitives'
import { workspaceTitleOf } from '@deepseek-ai/dsh-util-workspace-path'
import css from '@deepseek-ai/dsh-client-ui-directory-picker-browse/src/client/DirectoryBrowser.module.css'
import { AddressEditor } from './address-editor.jsx'
import { FavoriteIcon, FavoriteStar } from './favorite-star.jsx'
import { HomeIcon, Tool } from './folder-navigation.jsx'
import { move } from './history-controls.js'
import { localWorkspaces } from './quick-records.js'

/** 只在菜单展开时读取已有记录。这里没有会话要求，也不调用快速访问的标签跳转。 */
function Shortcuts({ source, group, choose, t }) {
  const state = useSyncExternalStore(listener => source.subscribe(listener), () => source.getSnapshot())
  const items = group === 'workspaces' ? localWorkspaces(state.items) : state[group].filter(item => item.kind === 'directory')
  if (!items.length) return <MenuItemButton disabled onSelect={() => {}}>{t('quickEmpty')}</MenuItemButton>
  return items.map(({ title, path }) => <MenuItemButton key={path} onSelect={() => choose(path)}>
    <span data-picker-shortcut={path} title={path}>
      {title || workspaceTitleOf(path) || path}
      <PathLabel path={path} />
    </span>
  </MenuItemButton>)
}

function QuickFolders({ access, workspaces, load, t }) {
  const [open, setOpen] = useState()
  const close = () => setOpen(undefined)
  return <div data-folder-access="">
    {[
      ['favorites', 'favorites', FavoriteIcon],
      ['recent', 'recent', IconClockOutlineRegular],
      ['workspaces', 'pickerProjects', IconLayersOutlineRegular],
    ].map(([group, label, icon]) => <Menu key={group} open={open === group} onClose={close}
      autoFocus portal maxVisibleRows={7} anchor={
        <Tool icon={icon} action={label} t={t} data-picker-quick={group} aria-haspopup="menu"
          aria-expanded={open === group} onClick={() => setOpen(open === group ? undefined : group)}>
          <span>{t(label)}</span>
        </Tool>
      }>
      {open === group && <Shortcuts source={group === 'workspaces' ? workspaces : access} group={group}
        t={t} choose={path => { close(); void load(path) }} />}
    </Menu>)}
  </div>
}

/** 祖先以 Host 给出的实际路径导航，不从显示名还原盘符、共享根或链接。 */
function Breadcrumbs({ level, load, edit, browser }) {
  const trail = useRef(null)
  useLayoutEffect(() => { trail.current.scrollLeft = trail.current.scrollWidth }, [level])
  const home = level?.crumbs.findIndex(row => row.path === level.home) ?? -1
  return <div className={css.crumbBar} data-picker-crumbs="">
    <nav className={css.crumbTrail} ref={trail}>
      {level?.crumbs.slice(Math.max(0, home)).map(({ name, path }, index) => <Fragment key={path}>
        {index > 0 && <IconChevronRightOutlineRegular size={12} className={css.crumbChevron} />}
        <button type="button" className={css.crumb} title={path} onClick={() => load(path)}>{path === level.home ? '~' : name}</button>
      </Fragment>)}
    </nav>
    <button type="button" className={css.crumbEditZone} data-picker-edit="" aria-label={browser('browser.editPath')}
      title={browser('browser.editPath') + ' (/)'} onClick={edit}>
      <kbd>/</kbd><IconEditOutlineRegular className={css.crumbEditGlyph} size={14} />
    </button>
  </div>
}

export function PickerToolbar({ nav, access, ctx, t, browser, visibility, address, edit, filter }) {
  const { level, history, change, mode, load } = nav
  const parent = level?.crumbs.at(-2)
  const home = level?.home ?? ctx.remote.$host?.home
  return <header className={css.header}>
    <h2 className={css.title}>{browser('browser.title')}</h2>
    <div data-picker-tools="" inert={mode === 'create'}>
      <div data-folder-nav="">
        <Tool t={t} action="back" icon={IconChevronLeftOutlineRegular} data-picker-action="back"
          disabled={history.index <= 0} onClick={() => move(history, change, history.index - 1)} />
        <Tool t={t} action="forward" icon={IconChevronRightOutlineRegular} data-picker-action="forward"
          disabled={history.index + 1 >= history.entries.length} onClick={() => move(history, change, history.index + 1)} />
        <Tool t={t} action="up" icon={IconChevronUpOutlineRegular} data-picker-action="up"
          disabled={!parent} onClick={() => load(parent.path)} />
        <Tool t={browser} action="browser.home" icon={HomeIcon} data-picker-action="home" onClick={() => load()} />
      </div>
      {mode === 'edit' ? <div data-picker-address="">
        <AddressEditor current={level?.path ?? home ?? ''} home={home} access={access} showHidden={visibility}
          t={t} picker={address} go={(path, confirm) => load(path, { confirm })} onEdit={nav.reset}>
          <Button size="sm" aria-label={browser('browser.cancel')} onClick={() => nav.browse()}><IconCloseOutlineRegular size={16} /></Button>
        </AddressEditor>
      </div> : <Breadcrumbs {...{ level, load, edit, browser }} />}
      {level && <FavoriteStar data-current-star="" access={access} target={{ path: level.path, kind: 'directory' }} t={t} />}
    </div>
    <div data-picker-tools="" inert={mode === 'create'}>
      <QuickFolders access={access} workspaces={ctx.workspaces.list} load={load} t={t} />
      <label data-picker-search="">
        <IconSearchOutlineRegular size={14} />
        <input ref={filter} value={nav.filter} autoComplete="off" data-picker-filter="" className={css.pathInput}
          placeholder={t('view.filter')} aria-label={t('view.filter')} onChange={event => nav.setFilter(event.target.value)} />
      </label>
    </div>
  </header>
}
