/** 只匹配浏览根的直接子项。未命中目录的后代也必须移除，否则原生树会从路径推导出父级。 */
export function visibleEntries(root, entries, text) {
  const filter = text?.toLowerCase()
  const prefix = root.replace(/[/\\]+$/, '') + '/'
  const count = { directory: 0, file: 0, other: 0 }
  const rows = entries.filter(entry => {
    const relative = entry.path.slice(prefix.length)
    const slash = relative.indexOf('/')
    const name = slash === -1 ? entry.name : relative.slice(0, slash)
    if (filter && !name.toLowerCase().includes(filter)) return false
    if (slash === -1) count[entry.meta.kind]++
    return true
  })
  return { count, rows: filter ? rows : entries }
}

/** 返回原生层级使用的顺序索引。目录始终在前，未知属性排在同组最后，等值时沿用自然名称顺序。 */
export function directoryOrder(level, byName, key, descending) {
  const value = node => key === 'name' ? node.entry.name : node.entry.meta[key]
  const indices = level.map((_, index) => index)
  return indices.sort((a, b) => {
    const left = level[a]
    const right = level[b]
    const group = Number(right.kind === 'directory') - Number(left.kind === 'directory')
    if (group) return group
    const first = value(left)
    const second = value(right)
    if (first === undefined || second === undefined) {
      if (first !== second) return first === undefined ? 1 : -1
    } else {
      const delta = typeof first === 'number' ? first - second : byName.compare(first, second)
      if (delta) return descending ? -delta : delta
    }
    return byName.compare(left.entry.name, right.entry.name)
  })
}
