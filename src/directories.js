import { isAbsolute } from 'node:path'
import { endpoint } from './preferences.js'

/** 精确的 Connection 路由只允许 Host 所有者。每次展开都以当前解析的实际目标检查边界。
 * DSH 工作区列表允许通过目录内的链接离开根，外部预览必须额外检查每个返回项的目标。
 */
export function directoryRoute(ctx) {
  const headers = { 'Cache-Control': 'no-store' }
  return {
    path: endpoint, methods: ['POST'], requestBody: 'buffered',
    async fetch(request) {
      if (request.headers.get('content-type')?.split(';')[0] !== 'application/json') return new Response(null, { status: 415 })
      const { root, path } = await request.json().catch(() => null) ?? {}
      if (![root, path].every(value => typeof value === 'string' && isAbsolute(value))) return new Response(null, { status: 400 })
      const { signal } = request
      const { fs } = ctx
      try {
        const base = await fs.resolve(root, { signal })
        const target = root === path ? base : await fs.resolve(path, { signal })
        if (!fs.contains(base, target)) return new Response(null, { status: 403 })
        const level = await fs.listDir(target, signal)
        const limit = ctx.workspaceFiles.config.maxEntries
        const entries = level.slice(0, limit).map(child => ({
          name: child.name, type: fs.contains(base, child.target) ? child.type : 'other',
        }))
        return Response.json({ entries, truncated: level.length > limit }, { headers })
      } catch (error) {
        signal.throwIfAborted()
        const status = error.code === 'ENOENT' || error.code === 'FS_NOT_FOUND' ? 404 : 403
        return new Response(null, { status })
      }
    },
  }
}
