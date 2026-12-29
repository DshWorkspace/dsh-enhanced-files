import { useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { FileTypeIcon, IconCheckOutlineRegular, PathLabel } from '@deepseek-ai/dsh-client-ui-primitives'
import tree from '@deepseek-ai/dsh-client-ui-sidebar-files/src/client/FileTree.module.css'
import { move } from './history-controls.js'
import { requestDirectory } from './folder-view.js'
import { targetKey } from './quick-records.js'
import './address-options.css'

function navigate(event) {
  if (event.nativeEvent.isComposing || !['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return
  event.preventDefault()
  event.stopPropagation()
  const buttons = [...event.currentTarget.querySelectorAll('button')]
  const offset = event.key === 'ArrowDown' ? 1 : -1
  const index = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1
    : (buttons.indexOf(event.target) + offset + buttons.length) % buttons.length
  buttons[index].focus()
}

/** 标签内同一路径可能对应不同的滚动位置和搜索状态，必须按历史序号回到原视图。
 * 只有从其他位置收集的最近目录才按路径去重，并作为一次新导航。
 */
export function HistoryList({ history, change, access, t, go, dismiss }) {
  const { enabled, recent } = useSyncExternalStore(access.subscribe, access.getSnapshot)
  const pending = useRef(null)
  const [error, setError] = useState()
  useLayoutEffect(() => () => pending.current?.abort(), [enabled])

  // 只有已确认能进入的目录才能开启新分支。历史里的名称是精确路径，不解析行号。
  async function openRecent(path) {
    pending.current?.abort()
    const request = new AbortController()
    pending.current = request
    setError()
    const { value, status } = await requestDirectory({ path, inspect: true }, request.signal)
    if (request.signal.aborted) return
    if (value?.type === 'directory') go(path, 'directory')
    else if (value?.type === 'file') setError(t('recentNotDirectory'))
    else setError(t(status === 404 ? 'addressMissing' : 'addressDenied'))
  }

  const visited = new Set(history.entries.map(({ root }) => targetKey({ kind: 'directory', path: root })))
  const folders = recent.filter(item => item.kind === 'directory' && !visited.has(targetKey(item)))
  return <div data-folder-history="" onKeyDown={navigate}>
    <div data-folder-options="">
      <div role="group" aria-label={t('tabHistory')}>
        <div className={tree.note}>{t('tabHistory')}</div>
        {history.entries.map(({ root }, index) => {
          const current = index === history.index
          return <button key={index} type="button" className={tree.action} title={root}
            data-history-index={index} data-history-current={current ? '' : undefined}
            aria-current={current ? 'location' : undefined}
            onClick={() => { dismiss(); move(history, change, index) }}>
            {current ? <IconCheckOutlineRegular size={16} /> : <FileTypeIcon kind="folder" size={16} />}
            <PathLabel path={root} data-files-path="" />
          </button>
        })}
      </div>
      {enabled && folders.length > 0 && <div role="group" aria-label={t('recentFolders')}>
        <div className={tree.note}>{t('recentFolders')}</div>
        {folders.map(({ path }) => <button key={path} type="button" className={tree.action}
          data-history-recent={path} title={path} onClick={() => openRecent(path)}>
          <FileTypeIcon kind="folder" size={16} /><PathLabel path={path} data-files-path="" />
        </button>)}
      </div>}
    </div>
    {error && <p className={tree.note} role="alert">{error}</p>}
    {enabled && <button type="button" className={tree.action} data-history-all=""
      onClick={() => { dismiss(); access.show('recent') }}>{t('allRecent')}</button>}
  </div>
}
