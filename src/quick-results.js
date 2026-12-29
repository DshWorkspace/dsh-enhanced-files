import { workspaceTitleOf } from '@deepseek-ai/dsh-util-workspace-path'
import { tabKey, targetKey } from './quick-records.js'

const categories = ['favorites', 'recent', 'tabs', 'workspaces']

// 搜索可混用 Windows 分隔符，不用匹配时的大小写折叠结果判定文件身份。
const fold = text => text.trim().replaceAll('\\', '/').toLowerCase()

function rank(row, query) {
  const { path, name, workspaceNames, tabs } = row
  const primary = [name, path, ...workspaceNames].map(fold)
  if (primary.includes(query)) return 0
  const fields = primary.concat(tabs.flatMap(tab => [tab.title, tab.workspace, tab.source].filter(Boolean).map(fold)))
  if (fields.some(field => field.startsWith(query))) return 1
  if (query.split(/\s+/u).every(word => fields.some(field => field.includes(word)))) return 2
  return Infinity
}

/** 四种来源按路径关联。仅在「已打开」保留每个标签的身份，避免普通打开误选其他会话的某个副本。 */
export function quickResults(state, filter, search) {
  const targets = new Map()
  const query = fold(search)
  const included = new Map()
  for (const category of categories) {
    for (const [index, item] of state[category].entries()) {
      const key = targetKey(item)
      let row = targets.get(key)
      if (!row) {
        const { path, kind } = item
        row = {
          key, path, kind, name: workspaceTitleOf(path) || path,
          category, tabs: [], workspaceNames: [], favorite: false, recency: Infinity,
        }
        targets.set(key, row)
        if (filter === 'all') included.set(key, row)
      }
      if (category === 'favorites') row.favorite = true
      if (category === 'recent') row.recency = Math.min(index, row.recency)
      if (category === 'tabs') row.tabs.push(item)
      if (category === 'workspaces' && item.title) row.workspaceNames.push(item.title)
      if (filter === category) {
        if (filter === 'tabs') {
          const id = tabKey(item)
          included.set(id, { ...row, key: id, category, tab: item, tabs: [item] })
        } else included.set(key, row)
      }
    }
  }

  const rows = [...included.values()]
  if (filter === 'all' && !query) {
    // 首页给各来源留出位置，分类页和输入查询时仍能找到所有目标。
    const totals = new Map()
    return rows.filter(row => {
      const count = totals.get(row.category) ?? 0
      totals.set(row.category, count + 1)
      return count < 4
    })
  }
  let results = rows
  if (query) {
    results = rows.filter(row => {
      row.rank = rank(row, query)
      return Number.isFinite(row.rank)
    }).sort((a, b) => a.rank - b.rank || a.recency - b.recency)
  }
  if (filter !== 'tabs') return results

  // 先按最佳命中决定会话顺序，再把同一会话的其余标签归在一起。
  const sessions = new Map([[state.panel.sessionId, []]])
  for (const row of results) {
    const id = row.tab.sessionId
    if (!sessions.has(id)) sessions.set(id, [])
    sessions.get(id).push(row)
  }
  return [...sessions.values()].flat()
}
