import { isAbsoluteWorkspacePath, resolveWorkspacePath, workspaceTitleOf } from '@deepseek-ai/dsh-util-workspace-path'
import { selectSessionDirectory } from '@deepseek-ai/dsh-api-session-controller/client/directories'
import { localSessionFile } from './preview-slots.js'
import { name } from './preferences.js'

// 名称和简化路径只用于显示。保留 POSIX 大小写，不合并同名工作树或符号链接。
export function targetKey({ path, kind }) {
  const windows = /^(?:[a-z]:[/\\]|[/\\]{2})/i.test(path)
  const key = windows ? path.replaceAll('\\', '/').toLowerCase() : path
  return kind + ':' + key.replace(/\/+$/, '')
}

export function tabKey({ sessionId, tabId }) {
  return JSON.stringify([sessionId, tabId])
}

export function localDirectory(list, id) {
  const session = list.byId[id]
  if (!session || list.projectionsBySession[id]?.values?.workingDirectoryHost?.id ||
      session.projectionValues?.workingDirectoryHost?.id) return
  return selectSessionDirectory(list, id)
}

/** 无需活动会话。选择器和快速访问只收录 Host 上有明确本机路径的工作区。 */
export function localWorkspaces(items) {
  return items.filter(item => !item.preview && !item.hostId && item.path && isAbsoluteWorkspacePath(item.path))
    .map(({ path, title, sessionIds }) => ({ path, title: title || workspaceTitleOf(path), kind: 'directory', sessionIds }))
}

/** 只读取已经公布的布局，绝不为未激活的会话创建 occurrence。 */
export function tabTarget(tab, list, positions) {
  const { sessionId, contentId, kind } = tab
  const cwd = localDirectory(list, sessionId)
  if (!cwd || (kind !== 'text' && kind !== 'files')) return
  const file = localSessionFile(contentId)
  if (file?.sessionId !== sessionId && contentId !== 'sidebar://files') return
  const initial = file ? resolveWorkspacePath(cwd, file.path) : cwd
  if (!isAbsoluteWorkspacePath(initial)) return
  const last = positions[tabKey(tab)]
  if (last?.contentId === contentId && last.initial === initial && last.project === cwd) {
    return { path: last.path, kind: 'directory' }
  }
  return { path: initial, kind: kind === 'files' ? 'directory' : 'file' }
}

/** 标题只增加足以区分同名项的父路径。相同路径的多个副本保留相同标题。 */
export function distinctTitle(path, targets) {
  const name = workspaceTitleOf(path)
  const similar = targets.filter(other => other !== path && workspaceTitleOf(other) === name)
  if (!similar.length) return name
  const parts = path.replaceAll('\\', '/').split('/')
  let length = 2
  while (length < parts.length && similar.some(other => other.replaceAll('\\', '/').endsWith('/' + parts.slice(-length).join('/')))) length++
  return parts.slice(-length).join('/')
}

function valid(item) {
  return (item?.kind === 'directory' || item?.kind === 'file') && typeof item.path === 'string' && isAbsoluteWorkspacePath(item.path)
}

/** 只保存打开所需的路径，避免将会话标题、查询词和 UI 状态写入最近记录。 */
export function updateTargets(entries, item, add = true) {
  const rest = entries.filter(entry => targetKey(entry) !== targetKey(item))
  if (add) rest.unshift({ kind: item.kind, path: item.path })
  return rest
}

export function readRecords(storage, key) {
  const empty = { recent: [], favorites: [], recording: true, positions: {} }
  try {
    const data = JSON.parse(storage.getItem(key))
    if (!data) return empty
    return {
      recording: data.recording !== false,
      recent: data.recent.filter(valid).slice(0, 100),
      favorites: data.favorites.filter(valid),
      positions: Object.fromEntries(Object.entries(data.positions).filter(([, item]) =>
        typeof item?.path === 'string' && isAbsoluteWorkspacePath(item.path))),
    }
  } catch { return empty }
}

export function recordKey(path, identity) {
  return identity && JSON.stringify([name, 'quick', path, identity])
}
