import { vscodeEndpoint } from './preferences.js'

const endpoint = vscodeEndpoint.slice(1)
const directorySlot = 'sidebar.right.tab.files.actions'

// 服务进程可能没有 Windows 的 PATH。把 Host 确认的 VS Code 补到共享列表末尾，保留已选应用和原顺序。
function addDirectoryChoice(ctx, signal) {
  const entry = ctx.slots.entries(directorySlot).find(item => item.options.id === 'open-in-app')
  const apps = entry?.inject().hooks.openInAppApps
  if (!apps || apps.getSnapshot()?.includes('vscode')) return
  fetch(endpoint, { signal }).then(response => response.ok && response.status !== 204 && response.json())
    .then(result => {
      if (!result?.available || signal.aborted) return
      let added
      function append() {
        const items = apps.getSnapshot()
        if (!items || items.includes('vscode')) return
        added = [...items, 'vscode']
        apps.set(added)
      }
      const stop = apps.subscribe(append)
      append()
      signal.addEventListener('abort', () => {
        stop()
        if (added && apps.getSnapshot() === added) apps.set(added.slice(0, -1))
      }, { once: true })
    }).catch(() => {})
}

/** 文件关联走 desktopFiles，目录按钮、会话菜单与快捷键共用原生控制器的启动 POST。
 * 只处理两版 DSH 的这一个相对路由，保留控制器的忙碌状态、选择记忆和提示。 */
export function installCodeActions(ctx, signal) {
  const desktop = ctx.remote.desktopFiles
  const previous = Object.getOwnPropertyDescriptor(desktop, 'open')
  const originalOpen = desktop.open.bind(desktop)
  const originalFetch = globalThis.fetch
  const request = (body, abort) => originalFetch(endpoint, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    signal: abort ? AbortSignal.any([signal, abort]) : signal, body: JSON.stringify(body),
  })
  const open = async (input, abort) => {
    const { action, application, path } = input
    if (action !== 'reveal' && input.hostId === undefined &&
        (application === undefined || /[\\/]code\.exe$/i.test(application))) {
      const result = await request({ kind: 'file', path, application }, abort)
      if (result.status !== 204) {
        if (!result.ok) throw new Error('VS Code 启动失败')
        return { ok: true, value: await result.json() }
      }
    }
    return originalOpen(input, abort)
  }
  const directory = (input, init) => {
    if (!signal.aborted && input === 'open-in-app/open' && init?.method === 'POST' && typeof init.body === 'string') {
      let body
      try { body = JSON.parse(init.body) } catch { return originalFetch(input, init) }
      if (body?.app === 'vscode' && body.hostId === undefined) {
        return request({ kind: 'directory', path: body.path }, init.signal)
          .then(result => result.status === 204 ? originalFetch(input, init) : result)
      }
    }
    return originalFetch(input, init)
  }
  Object.defineProperty(desktop, 'open', { configurable: true, enumerable: true, value: open })
  globalThis.fetch = directory
  signal.addEventListener('abort', () => {
    if (globalThis.fetch === directory) globalThis.fetch = originalFetch
    if (Object.getOwnPropertyDescriptor(desktop, 'open')?.value !== open) return
    if (previous) Object.defineProperty(desktop, 'open', previous)
    else Reflect.deleteProperty(desktop, 'open')
  }, { once: true })
  addDirectoryChoice(ctx, signal)
}
