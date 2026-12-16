const lifetime = 5 * 60 * 1000
const capacity = 64

function keyOf(path, windows) {
  // Windows Shell 按扩展名枚举程序。其他系统可能依据文件内容或路径选择处理程序。
  const name = path.slice(Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1)
  const dot = name.lastIndexOf('.')
  return windows && dot > 0 && dot < name.length - 1 ? 'ext:' + name.slice(dot).toLowerCase() : 'path:' + path
}

/** 每个连接独占一份已成功的应用元数据。单个菜单关闭只撤销该使用者，刷新仍可供其他入口复用。 */
export function associationCache(query, windows) {
  const answers = new Map()
  const pending = new Map()
  function peek(path) {
    return answers.get(keyOf(path, windows))?.apps
  }
  async function refresh(key, path, signal) {
    try {
      const apps = await query(path, signal)
      if (signal.aborted) return null
      if (apps !== null) {
        answers.delete(key)
        answers.set(key, { apps, until: Date.now() + lifetime })
        if (answers.size > capacity) answers.delete(answers.keys().next().value)
      }
      return apps
    } catch {
      return null
    } finally {
      if (!signal.aborted) pending.delete(key)
    }
  }
  async function read(path, signal) {
    if (signal?.aborted) return null
    const key = keyOf(path, windows)
    const hit = answers.get(key)
    if (hit && hit.until > Date.now()) {
      answers.delete(key)
      answers.set(key, hit)
      return hit.apps
    }
    let request = pending.get(key)
    if (!request) {
      const controller = new AbortController()
      request = { controller }
      pending.set(key, request)
      request.result = refresh(key, path, controller.signal)
    }
    const apps = await request.result
    return signal?.aborted ? null : apps
  }
  function clear() {
    for (const { controller } of pending.values()) controller.abort()
    pending.clear()
    answers.clear()
  }
  return { peek, read, clear }
}
