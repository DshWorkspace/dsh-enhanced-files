import { useId, useLayoutEffect } from 'react'
import {
  Button, IconChevronRightOutlineRegular, IconFolderCloseRegular, IconFolderOpenRegular,
} from '@deepseek-ai/dsh-client-ui-primitives'
import css from '@deepseek-ai/dsh-client-ui-directory-picker-browse/src/client/DirectoryBrowser.module.css'

/** 两栏共用行和键盘行为。只有父层高亮真实的当前位置，键盘轮廓只标识焦点。 */
export function PickerColumn({ side, nav, t, browser, children }) {
  const id = useId()
  const parent = side === 'parent'
  const level = parent ? nav.parent : nav.level
  const list = parent ? nav.parentList : nav.list
  const rows = parent ? nav.siblings : nav.rows
  const name = parent ? nav.level.crumbs.at(-2).name : level?.crumbs.at(-1).name
  const active = rows.findIndex(row => row.path === nav.cursor[side])
  const creating = nav.mode === 'create'
  useLayoutEffect(() => {
    if (active >= 0) list.current.children[active]?.scrollIntoView({ block: 'nearest' })
  }, [active, level, list])

  function enter(row) {
    if (row === level.current) {
      // 重选当前行可取消未完成的同级跳转，不重读右栏或新增历史。
      nav.reset()
      nav.point(side, row.path)
    } else void nav.load(row.path)
  }

  function keydown(event) {
    if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      const last = rows.length - 1
      const index = event.key === 'ArrowDown' ? Math.min(active + 1, last) : active < 0 ? last : Math.max(active - 1, 0)
      nav.point(side, rows[index]?.path)
    } else if (event.key === 'Enter' && active >= 0) {
      if (!event.repeat) enter(rows[active])
    } else return
    event.preventDefault()
    event.stopPropagation()
  }

  if (parent && !level) return <section data-picker-column={side}>
    <div data-picker-heading=""><strong title={nav.ancestor}>{name}</strong></div>
    {level === null && <span className={css.status} role="status">{t('pickerNoSiblings')}</span>}
  </section>

  return <section data-picker-column={side}>
    {level && <div data-picker-heading="">
      <strong title={level.path}>{name}</strong>
      {parent ? <Button size="sm" data-picker-parent={level.path} title={level.path}
        aria-label={t('pickerSelect', { name })} disabled={creating || nav.loading}
        onClick={() => nav.load(level.path, { confirm: true })}>{t('pickerParent')}</Button>
        : <small>{t('pickerCount', { count: String(rows.length) })}</small>}
    </div>}
    {children}
    <div className={css.column} ref={list} data-picker-list={side} data-modal-autofocus={parent ? undefined : ''}
      tabIndex={0} role="listbox" aria-label={name ?? t('subfolders')} inert={creating}
      onFocus={() => { nav.focused.current = side }} onKeyDown={keydown}
      aria-activedescendant={active < 0 ? undefined : id + active}>
      {!rows.length && level && <div className={css.status}>
        {t(nav.filter ? 'view.empty' : 'addressEmpty')}
      </div>}
      {rows.map((row, index) => {
        const here = row === level.current
        const Folder = here ? IconFolderOpenRegular : IconFolderCloseRegular
        return <div key={row.path} id={id + index} role="option" data-picker-row={row.path} aria-selected={here}
          data-active={active === index || undefined}
          className={here ? css.row + ' ' + css.rowSelected : css.row} onClick={() => enter(row)}>
          <Folder size={16} className={here ? css.rowIconSelected : css.rowIcon} />
          <span className={css.rowName} title={row.name}>{row.name}</span>
          <IconChevronRightOutlineRegular className={css.rowChevron} size={14} />
        </div>
      })}
    </div>
    {level?.truncated && <span className={css.status} role="status">{browser('browser.truncated')}</span>}
  </section>
}
