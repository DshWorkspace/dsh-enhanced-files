import { useMemo, useSyncExternalStore } from 'react'
import {
  IconFolderCloseRegular, IconFolderOpenRegular, IconLayersOutlineMedium, IconLayersOutlineRegular, Tag,
} from '@deepseek-ai/dsh-client-ui-primitives'
import { directoryKey } from './quick-records.js'

/** 两种列表都把标记放在原目录操作内，保留名称高亮、键盘焦点和整行手势。 */
export function useFolderLabel(projects, t) {
  const directory = useSyncExternalStore(projects.subscribe, projects.getSnapshot)
  return useMemo(() => {
    if (!directory) return
    return (path, expanded, label, iconClass) => {
      const mark = directory.marks.get(directoryKey(path))
      const Folder = expanded ? IconFolderOpenRegular : IconFolderCloseRegular
      const Workspace = expanded ? IconLayersOutlineMedium : IconLayersOutlineRegular
      const count = mark?.count
      const tip = count && t(count === 1 ? 'workspaceChild' : 'workspaceChildren', { count: String(count) })
      return <>
        {mark?.root
          ? <span data-folder-workspace="" role="img" title={t('workspaceRoot')} aria-label={t('workspaceRoot')}>
            <Workspace size={16} />
          </span>
          : <Folder size={16} className={iconClass} />}
        {label}
        {!!count && <span data-folder-workspace-count="" role="img" title={tip} aria-label={tip}>
          <Tag tone="info">{count}</Tag>
        </span>}
      </>
    }
  }, [directory, t])
}
