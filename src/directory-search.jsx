import { useCallback, useState } from 'react'
import { createPortal } from 'react-dom'
import { Tooltip } from '@deepseek-ai/dsh-client-ui-primitives'
import css from '@deepseek-ai/dsh-client-ui-sidebar-files/src/client/FilesBody.module.css'

const prefix = './'

/** 同一分栏的预览可能正在递归搜索。文件页筛选当前层时只展示原树，不覆盖预览的查询。 */
export function directorySearchPane(pane, filter) {
  return filter === null ? pane : { ...pane, query: prefix + filter, search: undefined }
}

/** 复用原生输入框、清空按钮和 Esc。当前层查询只随本次浏览位置保留。 */
export function DirectorySearch({ navigator: Navigator, paneId, view, label, ...files }) {
  const { pane, filter } = view
  const [input, setInput] = useState(null)
  const searchDrawn = useCallback((id, element) => {
    files.searchDrawn(id, element)
    setInput(element)
  }, [files.searchDrawn])

  const local = filter !== null
  function setQuery(id, root, text, ...args) {
    if (text.startsWith(prefix)) {
      // 先让 DSH 取消未完成的请求和偏好订阅。后续输入只更新已经列出的行。
      if (!local) files.setQuery(id, root, '', ...args)
      view.update({ filter: text.slice(prefix.length) })
    } else {
      if (local) view.update({ filter: null })
      files.setQuery(id, root, text, ...args)
    }
  }
  function toggle() {
    setQuery(paneId, pane.tree.root, local ? filter : prefix + pane.query)
    input.focus()
  }

  return <>
    <Navigator {...files} useStore={select => select({ byPane: { [paneId]: pane } })}
      setQuery={setQuery} searchDrawn={searchDrawn} />
    {input && createPortal(
      <Tooltip label={label} side="bottom" portal>
        <button type="button" className={css.tool + ' ' + css.searchTool} data-files-level-only=""
          aria-label={label} aria-pressed={local} onMouseDown={event => event.preventDefault()} onClick={toggle}>
          {prefix}
        </button>
      </Tooltip>, input.parentElement)}
  </>
}
