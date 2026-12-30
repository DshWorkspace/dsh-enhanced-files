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

export const directoryKey = path => targetKey({ kind: 'directory', path })

export function tabKey({ sessionId, tabId }) {
  return JSON.stringify([sessionId, tabId])
}

export function localDirectory(list, id) {
  const session = list.byId[id]
  if (!session || list.projectionsBySession[id]?.values?.workingDirectoryHost?.id ||
      session.projectionValues?.workingDirectoryHost?.id) return
  return selectSessionDirectory(list, id)
}

/** 新环境可能先于工作区行到达。整组采用最新资源，避免变更主目录后仍标出旧路径。 */
export function localWorkspaces(items, environments = [], remoteStore) {
  const folders = new Map(environments.map(item => [item.environmentId, item.resources]))
  const excluded = remoteStore && directoryKey(remoteStore) + '/'
  const local = path => typeof path === 'string' && isAbsoluteWorkspacePath(path) &&
    (!excluded || !directoryKey(path).startsWith(excluded))
  const rows = []
  for (const row of items) {
    if (row.preview || row.hostId || !local(row.path)) continue
    const resources = folders.get(row.defaultEnvironmentId)
    const roots = resources?.length ? resources.filter(item => item.kind === 'dir').map(item => item.path)
      : row.roots?.length ? row.roots : [row.path]
    const path = roots[0]
    if (!local(path)) continue
    rows.push({ workspaceId: row.workspaceId, path, roots: roots.filter(local), kind: 'directory',
      title: row.title || workspaceTitleOf(path), sessionIds: row.sessionIds })
  }
  return rows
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
