import { Fragment, useEffect, useId, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { FileTypeIcon, PathLabel } from '@deepseek-ai/dsh-client-ui-primitives'
import { pathPartsOf } from '@deepseek-ai/dsh-util-workspace-path'
import { childPath } from '@deepseek-ai/dsh-client-ui-sidebar-files/src/client/store.ts'
import tree from '@deepseek-ai/dsh-client-ui-sidebar-files/src/client/FileTree.module.css'
import { addressLevels, folderInput, inspectAddress } from './path.js'
import { requestDirectory } from './folder-view.js'
import { targetKey } from './quick-records.js'
import { FavoriteStar } from './favorite-star.jsx'
import './address-options.css'

/** 面包屑和输入框都只查询指定父目录的直接子项。文本变化后不展示、不接受旧候选。 */
function useMatches(levels, showHidden, directoriesOnly, delay = 120) {
  const includeHidden = useSyncExternalStore(showHidden.subscribe, showHidden.getSnapshot)
  const [result, setResult] = useState()
  useEffect(() => {
    if (!levels?.length) return
    const request = new AbortController()
    const timer = setTimeout(async () => {
      const listings = await Promise.all(levels.map(({ root, path, prefix }) =>
        requestDirectory({ root, path, completion: { prefix, includeHidden, directoriesOnly } }, request.signal)))
      if (request.signal.aborted) return
      const rows = listings.flatMap(({ value }, index) => {
        const { path, fromProject } = levels[index]
        return value?.entries.map(({ type, name }) => ({ path: childPath(path, name), name, kind: type, fromProject })) ?? []
      })
      setResult({ levels, rows, truncated: listings.some(list => list.value?.truncated), failed: !listings[0].value })
    }, delay)
    return () => {
      clearTimeout(timer)
      request.abort()
    }
  }, [levels, includeHidden, directoriesOnly, delay])
  return result?.levels === levels ? result : undefined
}

export function Subfolders({ path, showHidden, go, stepProps, t }) {
  const levels = useMemo(() => [{ root: path, path, prefix: '' }], [path])
  const result = useMatches(levels, showHidden, true, 0)
  if (!result) return null
  return <div data-folder-options="">
    {result.rows.map(row => <button type="button" key={row.path} data-folder-child={row.path}
      className={tree.action} {...stepProps(row.path)} onClick={() => go(row.path)}>
      <FileTypeIcon kind="folder" size={16} /><span className={tree.name}>{row.name}</span>
    </button>)}
    {!result.rows.length && <p className={tree.note}>{t(result.failed ? 'denied' : 'addressEmpty')}</p>}
    {result.truncated && <p className={tree.note}>{t('addressTruncated')}</p>}
  </div>
}

/** 侧栏区分文件和目录。选择器仅补全目录，直接把跳转或确认目标交给 DSH 的目录接口校验。 */
export function AddressEditor({ current, project, home, access, showHidden, go, t, children, picker, onEdit }) {
  const [draft, setDraft] = useState(current)
  const [hidden, setHidden] = useState(true)
  const [selected, select] = useState(-1)
  const [error, setError] = useState()
  const input = useRef(null)
  const pending = useRef(null)
  const listId = useId()
  const { enabled, favorites, recent } = useSyncExternalStore(access.subscribe, access.getSnapshot)
  const levels = useMemo(() => enabled && !hidden ? addressLevels(draft, current, project, home) : undefined,
    [draft, current, project, home, enabled, hidden])
  const result = useMatches(levels, showHidden, !!picker)
  const rows = useMemo(() => {
    if (!levels) return []
    if (levels.length) return result?.rows ?? []
    const starred = new Set(favorites.map(targetKey))
    const records = [
      ...favorites.map(item => ({ ...item, group: 'quickFavorites' })),
      ...recent.filter(item => !starred.has(targetKey(item))).map(item => ({ ...item, group: 'quickRecent' })),
    ]
    return picker ? records.filter(row => row.kind === 'directory') : records
  }, [levels, favorites, recent, result, picker])
  const active = rows[selected]
  const target = () => active?.path ?? folderInput(draft, current, home)
  useImperativeHandle(picker, () => ({
    focus() {
      input.current.focus({ preventScroll: true })
      input.current.select()
      return document.activeElement === input.current
    },
    confirm: () => open(target(), true),
  }))
  useLayoutEffect(() => {
    if (active) document.getElementById(listId + selected)?.scrollIntoView({ block: 'nearest' })
  }, [listId, active, selected])
  useLayoutEffect(() => () => pending.current?.abort(), [enabled])

  function edit(text) {
    pending.current?.abort()
    onEdit?.()
    setError()
    setDraft(text)
    setHidden(false)
    select(-1)
  }

  async function open(path, confirm = false) {
    if (!path) {
      if (picker) {
        input.current.focus()
        setError(t('pickerAddress'))
      }
      return
    }
    if (picker) return go(path, confirm)
    pending.current?.abort()
    const request = new AbortController()
    pending.current = request
    setHidden(true)
    select(-1)
    let missing = false
    const target = await inspectAddress(path, async (body, signal) => {
      const response = await requestDirectory(body, signal)
      missing = response.status === 404
      return response
    }, request.signal)
    if (request.signal.aborted) return
    if (target) go(target.path, target.kind, target.line)
    else {
      input.current.focus()
      setError(t(missing ? 'addressMissing' : 'addressDenied'))
    }
  }

  function key(event) {
    if (event.defaultPrevented || event.nativeEvent.isComposing) return
    if (picker && event.key === 'Enter') {
      open(target(), event.ctrlKey)
    } else if (!picker && event.key === 'Escape' && rows.length) {
      select(-1)
      setHidden(true)
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      onEdit?.()
      if (picker) setError()
      setHidden(false)
      if (rows.length) {
        const step = event.key === 'ArrowDown' ? 1 : -1
        select(active ? (selected + step + rows.length) % rows.length : step === 1 ? 0 : rows.length - 1)
      }
    } else if (event.key === 'Tab' && !event.shiftKey && rows.length) {
      const row = active ?? rows[0]
      edit(row.kind === 'file' || row.path.endsWith('/') ? row.path : row.path + '/')
    } else return
    event.preventDefault()
    event.stopPropagation()
  }

  const editor = (
    <form onSubmit={event => {
      event.preventDefault()
      // 选择器的 Enter 已区分跳转和提交。浏览器的隐式表单提交不能绕过输入法保护。
      if (!picker) open(target())
    }}>
      <input ref={input} name="path" role="combobox" value={draft} autoComplete="off" spellCheck="false"
        aria-label={t(picker ? 'pickerAddress' : 'address')} aria-controls={listId} aria-autocomplete="list" aria-expanded={rows.length > 0}
        aria-activedescendant={active && listId + selected} aria-invalid={!!error} onKeyDown={key}
        onChange={event => edit(event.target.value)} />
      {children}
    </form>
  )
  const options = <>
    {error && <p className={tree.note} role="alert">{error}</p>}
    <div data-folder-options={picker ? 'picker' : ''} id={listId} role="listbox" aria-label={t('addressMatches')} hidden={!rows.length}>
      {rows.map((row, index) => {
        const { name, directory } = pathPartsOf(row.path)
        return <Fragment key={targetKey(row)}>
          {row.group && row.group !== rows[index - 1]?.group &&
            <div className={tree.note} role="presentation">{t(row.group)}</div>}
          <div className={tree.row} data-folder-suggestion={row.path} role="presentation">
            <button type="button" id={listId + index} role="option"
              title={row.path} tabIndex={-1} aria-selected={index === selected}
              className={tree.action} onMouseDown={event => event.preventDefault()} onClick={() => open(row.path)}>
              {row.kind === 'directory' ? <FileTypeIcon kind="folder" size={16} /> : <FileTypeIcon path={row.path} size={16} />}
              <span data-address-caption="">
                <span>{row.name ?? name}</span>
                {directory && <PathLabel path={directory} data-files-path="" />}
              </span>
              {row.fromProject && <small>{t('addressProject')}</small>}
            </button>
            {!picker && row.group && <FavoriteStar access={access} target={row} t={t} data-address-star=""
              onMouseDown={event => event.preventDefault()} onClickCapture={() => {
                // 星标会重排分组。让输入框继续接收按键，不能沿用重排前的行号。
                select(-1)
                input.current.focus({ preventScroll: true })
              }} />}
          </div>
        </Fragment>
      })}
    </div>
    {result?.truncated && <p className={tree.note}>{t('addressTruncated')}</p>}
  </>
  return <>{editor}{picker
    ? <div data-picker-options="" hidden={!error && !rows.length && !result?.truncated}>{options}</div>
    : options}</>
}
