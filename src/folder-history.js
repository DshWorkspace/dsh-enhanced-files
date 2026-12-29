import { folderSteps } from './path.js'

// DSH 切换标签时会卸载组件，但同一标签的生命周期信号不变。关闭标签即释放历史。
const histories = new WeakMap()

/** 只在显式进入新位置时丢弃前进记录，后退和前进不重复入栈。 */
export function visit(history, path, reveal) {
  const destination = folderSteps(path).at(-1)?.path
  // 原生工作区树按 Host 原拼写作为键。盘符分隔符或末尾斜线不应产生第二棵树。
  const root = destination === history.projectPath ? history.project : destination
  return root ? visitRoot(history, root, reveal) : history
}

/** 选择器已拿到 Host 确认的绝对路径，同层刷新和返回时都保留其原始拼写。 */
export function visitRoot(history, root, reveal) {
  const { entries, index } = history
  if (entries[index]?.root === root) {
    if (entries[index].reveal === reveal) return history
    return { ...history, entries: entries.with(index, { root, reveal }) }
  }
  const next = entries.slice(0, index + 1)
  next.push({ root, reveal })
  return { ...history, entries: next, index: next.length - 1 }
}

/** 重新点击聊天目录链接时响应新导航；仅切回标签时恢复之前的位置。 */
export function historyFor(tab, initial, project, restored) {
  const { revision, params } = tab.navigation
  let history = histories.get(tab.signal)
  if (!history || history.initial !== initial || history.project !== project) {
    const projectPath = folderSteps(project).at(-1)?.path
    const root = project === initial ? project : folderSteps(initial).at(-1)?.path ?? initial
    // 原生恢复的标签没有新的导航请求，也不应凭空增加一条后退历史。
    if (!history && revision === 0 && restored) {
      return { initial, project, projectPath, entries: [{ root: restored }], index: 0, revision }
    }
    history = { initial, project, projectPath, entries: [{ root }], index: 0 }
  }
  if (history.revision === revision) return history
  // 原生目录链接和 Codex 的定位参数名不同，均保留原生树定位语义。
  const reveal = params?.directoryPath ?? params?.path
  const next = visit(history, params?.browsePath ?? initial, reveal)
  return { ...next, revision }
}

export function remember(tab, history) {
  histories.set(tab.signal, history)
}
