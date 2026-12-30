import { folderSteps } from './path.js'
import { directoryKey, localWorkspaces } from './quick-records.js'

/** 同一工作区的多个根在每个祖先下只计一次。若祖先本身也是它的根，只标图标。 */
function indexRoots(items) {
  const directories = new Map()
  for (const { workspaceId, roots } of items) {
    for (const root of roots) {
      const steps = folderSteps(root)
      for (const step of steps) {
        const key = directoryKey(step.path)
        if (!directories.has(key)) directories.set(key, new Map())
        const byId = directories.get(key)
        byId.set(workspaceId, byId.get(workspaceId) || step === steps.at(-1))
      }
    }
  }
  const marks = new Map()
  for (const [key, byId] of directories) {
    let count = 0
    for (const self of byId.values()) if (!self) count++
    marks.set(key, { root: count < byId.size, count })
  }
  return marks
}

/** 同一连接的选择器、文件栏和快捷入口共用一次计算。按宿主快照更新，不跟随目录浏览请求。 */
export function workspaceDirectory({ list, environments }, access) {
  let previous
  function getSnapshot() {
    const { enabled, remoteStore } = access.getSnapshot()
    if (!enabled) {
      previous = undefined
      return null
    }
    const rows = list.getSnapshot().items
    const saved = environments?.getSnapshot()
    if (!previous || previous.rows !== rows || previous.saved !== saved || previous.remoteStore !== remoteStore) {
      const items = localWorkspaces(rows, saved, remoteStore)
      previous = { rows, saved, remoteStore, items, marks: indexRoots(items) }
    }
    return previous
  }
  return {
    getSnapshot,
    subscribe(listener) {
      const stops = [access.subscribe(listener), list.subscribe(listener), environments?.subscribe(listener)]
      return () => stops.forEach(stop => stop?.())
    },
  }
}
