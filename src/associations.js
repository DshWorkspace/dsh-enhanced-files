const lifetime = 24 * 60 * 60 * 1000
const capacity = 64

function keyOf(path, windows) {
  // Windows Shell 按扩展名枚举程序。其他系统可能依据文件内容或路径选择处理程序。
  const name = path.slice(Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1)
  const dot = name.lastIndexOf('.')
  return windows && dot > 0 && dot < name.length - 1 ? 'ext:' + name.slice(dot).toLowerCase() : 'path:' + path
}

/** 打开方式只在使用时刷新。关闭单个菜单不会中断同类型文件共享的查询。 */
export function associationCache(query, windows, storage, changed) {
  const answers = storage?.answers ?? new Map()
  const pending = new Map()
  function keyFor(path) {
    const key = keyOf(path, windows)
    return storage ? storage.key(key) : key
  }
  function peek(path) {
    return answers.get(keyFor(path))?.apps
  }
  function remember(key, entry) {
    answers.delete(key)
    answers.set(key, entry)
    if (answers.size > capacity) answers.delete(answers.keys().next().value)
  }

  function update(path, key, manual) {
    const existing = pending.get(key)
    if (existing) return existing.result
    const controller = new AbortController()
    const { signal } = controller
    const request = { controller }
    pending.set(key, request)
    async function run(saved) {
      if (signal.aborted) return null
      if (!manual && saved?.until > Date.now()) {
        remember(key, saved)
        changed?.()
        return saved.apps
      }
      let apps
      try {
        apps = await query(path, signal)
      } catch {
        apps = null
      }
      if (signal.aborted) return null
      // 另一个标签页可能已更新磁盘，也可能是本页更新后写入失败。
      const local = answers.get(key)
      const previous = !local || saved?.until > local.until ? saved : local
      // 首次失败下次可重试。已有列表自动刷新失败仍按天限频，手动刷新不受此限制。
      if (apps === null && (manual || !previous)) return null
      const entry = { apps: apps ?? previous.apps, until: Date.now() + lifetime }
      remember(key, entry)
      // 即使浏览器写入配额已满，本次成功结果仍可用于当前连接。
      if (storage) await storage.save(key, entry, capacity).catch(() => {})
      if (signal.aborted) return null
      changed?.()
      return apps
    }
    request.result = (storage ? storage.synchronize(key, run) : run())
      .finally(() => { if (pending.get(key) === request) pending.delete(key) })
    return request.result
  }

  async function read(path, signal) {
    if (signal?.aborted) return null
    const key = keyFor(path)
    const hit = answers.get(key)
    if (hit) {
      remember(key, hit)
      if (hit.until <= Date.now()) void update(path, key, false)
      return hit.apps
    }
    const apps = await update(path, key, false)
    return signal?.aborted ? null : apps
  }
  function clear() {
    for (const { controller } of pending.values()) controller.abort()
    pending.clear()
    answers.clear()
  }
  return { peek, read, refresh: path => update(path, keyFor(path), true), clear }
}
