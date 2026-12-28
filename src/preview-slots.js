import { parseFileAddress } from '@deepseek-ai/dsh-util-workspace-path'
import { selectSessionDirectory } from '@deepseek-ai/dsh-api-session-controller/client/directories'

/** 内嵌的旧版地址解析器会丢弃查询串。带执行主机的地址必须完整交回原生预览。 */
export function localSessionFile(address) {
  const file = parseFileAddress(address)
  if (file?.scope === 'session' && !new URL(address).searchParams.has('host')) return file
}

/** 与宿主文件页共用当前会话的工作目录，远程工作区不能进入本机浏览路由。 */
export function useSessionLocation({ useSession, useProjection, useSessions, sessionId }, owner = sessionId) {
  const host = useProjection('workingDirectoryHost')
  const projection = useProjection('workingDirectory')
  const cwd = useSession(session => session.cwd)
  // 旧版 Codex 只在会话列表提供 cwd。跨会话地址也必须读取文件所属会话的目录。
  const current = owner === sessionId ? (typeof projection === 'string' ? projection : cwd) : undefined
  const directory = useSessions(list => current ?? selectSessionDirectory(list, owner))
  return { hostId: host?.id, cwd: directory }
}

/** DSH 可以独立启停文件页、打开方式和 HTML 预览。只替换当前插槽的组件，保留其注入、存储和后续其他插件的修改。 */
export function adaptPreview(ctx, slot, key, decorate) {
  ctx.effect(() => {
    let current
    let restore
    function sync() {
      const entry = ctx.slots.entries(slot).find(({ options }) => (options.key ?? options.id) === key)
      if (current === entry) return
      restore?.()
      current = entry
      if (!entry) return
      const original = entry.component
      const component = decorate(original)
      entry.component = component
      restore = () => { if (entry.component === component) entry.component = original }
    }
    const dispose = ctx.on('slots/changed', changed => { if (slot === changed) sync() })
    sync()
    return () => { dispose(); restore?.() }
  })
}
