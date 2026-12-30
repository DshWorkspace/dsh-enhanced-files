import { useSyncExternalStore } from 'react'
import {
  IconChevronLeftOutlineRegular, IconChevronRightOutlineRegular, IconChevronUpOutlineRegular,
  IconChevronDownOutlineRegular, IconClockOutlineRegular, IconLayersOutlineRegular,
  IconRightUpOutlineRegular, Tooltip,
} from '@deepseek-ai/dsh-client-ui-primitives'
import css from '@deepseek-ai/dsh-client-ui-sidebar-files/src/client/FilesBody.module.css'
import { historyMenu, useFolderShortcuts } from './history-controls.js'
import { FavoriteIcon, FavoriteStar } from './favorite-star.jsx'
import { folderSteps } from './path.js'
import './folder-navigation.css'

export function HomeIcon() {
  return <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" aria-hidden="true">
    <path d="M2.5 8.5 10 2l7.5 6.5V17a1 1 0 0 1-1 1H12v-6H8v6H3.5a1 1 0 0 1-1-1Z" />
  </svg>
}

export function Tool({ action, t, icon: Icon, children, ...props }) {
  const label = t(action)
  return <Tooltip label={label} side="bottom" delayMs={500}>
    <button type="button" className={css.tool} data-folder-action={action}
      aria-label={label} {...props}><Icon />{children}</button>
  </Tooltip>
}

/** 文件行、搜索结果和排序视图使用同一行尾插槽，不改变单击和多选的目标。 */
export function folderAccessory(enter, links, t, rowProps, access) {
  return function EntryActions({ entry }) {
    const directory = entry.meta?.kind === 'directory' || links?.has(entry.path)
    if (!directory && entry.meta?.kind !== 'file') return null
    return <>
      <FavoriteStar data-row-star="" access={access} target={{ path: entry.path, kind: directory ? 'directory' : 'file' }} t={t} />
      {directory && <Tool action="enter" t={t} icon={IconRightUpOutlineRegular} {...rowProps(entry.path)}
        onClick={() => enter(entry.path)} />}
    </>
  }
}

/** 快速访问的三个入口只指定初始分类，收藏与最近记录仍由同一面板管理。 */
function AccessTools({ access, t }) {
  const enabled = useSyncExternalStore(access.subscribe, () => access.getSnapshot().enabled)
  if (!enabled) return null
  return <div data-folder-access="">
    <Tool t={t} action="favorites" icon={FavoriteIcon} onClick={() => access.show('favorites')}><span>{t('favorites')}</span></Tool>
    <Tool t={t} action="recent" icon={IconClockOutlineRegular} onClick={() => access.show('recent')}><span>{t('recent')}</span></Tool>
    <Tool t={t} action="quickAccess" icon={IconLayersOutlineRegular} onClick={() => access.show()}><span>{t('quickAccess')}</span></Tool>
  </div>
}

export function FolderTools({ history, change, enter, t, edit, menu, collapse, tab, access, toggleHistory, expanded }) {
  const { project, entries, index } = history
  const { root } = entries[index]
  const parent = folderSteps(root).at(-2)?.path
  const up = parent ? () => enter(parent, root) : undefined
  useFolderShortcuts(tab, edit, up, collapse)
  return <>
    <div data-folder-nav="">
      <Tool t={t} action="back" icon={IconChevronLeftOutlineRegular} disabled={!index}
        {...historyMenu(menu, history, change, -1)} />
      <Tool t={t} action="forward" icon={IconChevronRightOutlineRegular} disabled={index + 1 === entries.length}
        {...historyMenu(menu, history, change, 1)} />
      <Tool t={t} action="up" icon={IconChevronUpOutlineRegular} disabled={!parent} onClick={up} />
      <Tool t={t} action="project" icon={HomeIcon} disabled={!project || project === root} onClick={() => enter(project)} />
    </div>
    <div data-path-actions="">
      <Tool t={t} action="history" icon={IconChevronDownOutlineRegular} aria-expanded={expanded}
        onClick={toggleHistory} />
      <FavoriteStar data-current-star="" access={access} target={{ path: root, kind: 'directory' }} t={t} />
    </div>
    <AccessTools access={access} t={t} />
  </>
}
