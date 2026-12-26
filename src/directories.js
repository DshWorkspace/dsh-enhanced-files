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
      const { root, path, search, fileLink } = await request.json().catch(() => null) ?? {}
      if (![root, path].every(value => typeof value === 'string' && isAbsolute(value))) return new Response(null, { status: 400 })
      const { signal } = request
      const { fs } = ctx
      try {
        const base = await fs.resolve(root, { signal })
        const target = root === path ? base : await fs.resolve(path, { signal })
        if (!fs.contains(base, target)) return new Response(null, { status: 403 })
        if (fileLink === true) {
          // 仅返回本次右键选中的普通文件目标。原生菜单仍要自行校验并读取该路径。
          if ((await fs.lstat(path, {}, signal))?.type !== 'symlink' || (await fs.stat(target, signal))?.type !== 'file') {
            return new Response(null, { status: 404 })
          }
          return Response.json({ absolutePath: fs.processPath(target) }, { headers })
        }
        if (search !== undefined) {
          // 仅在本次所有者请求中指定搜索根。复用 Host 的取消、忽略规则和搜索预算，
          // 不注册工作区，也不改动通过会话 ID 解析工作区的 Remote 接口。
          if (typeof search?.query !== 'string' || !search.query.trim() ||
              !Array.isArray(search.excludedPaths) || !search.excludedPaths.every(item => typeof item === 'string') ||
              typeof search.includeHidden !== 'boolean' || typeof search.respectGitignore !== 'boolean') {
            return new Response(null, { status: 400 })
          }
          const result = await ctx.workspaceFiles.search({ workspaceRoot: fs.processPath(target) }, search, signal)
          return Response.json(result, { headers })
        }
        const level = await fs.listDir(target, signal)
        const limit = ctx.workspaceFiles.config.maxEntries
        const entries = level.slice(0, limit).map(child => {
          if (fs.contains(base, child.target)) return { name: child.name, type: child.type }
          // 跨根目录链接仅提供主动进入操作，不能随树展开自动读取目标。
          return { name: child.name, type: 'other', directoryLink: child.type === 'directory' }
        })
        return Response.json({ entries, truncated: level.length > limit }, { headers })
      } catch (error) {
        signal.throwIfAborted()
        const status = error.code === 'ENOENT' || error.code === 'FS_NOT_FOUND' ? 404
          : error.code === 'workspace-file/search-failed' ? 503 : 403
        return new Response(null, { status })
      }
    },
  }
}
