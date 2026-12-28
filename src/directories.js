import { isAbsolute } from 'node:path'
import { endpoint } from './preferences.js'

/** 精确的 Connection 路由只允许 Host 所有者。目录展开和搜索以实际目标检查边界。 */
export function directoryRoute(ctx) {
  const headers = { 'Cache-Control': 'no-store' }
  return {
    path: endpoint, methods: ['POST'], requestBody: 'buffered',
    async fetch(request) {
      if (request.headers.get('content-type')?.split(';')[0] !== 'application/json') return new Response(null, { status: 415 })
      const { root, path, search, fileLink, hostId } = await request.json().catch(() => null) ?? {}
      if (hostId !== undefined) return new Response(null, { status: 400 })
      const paths = fileLink === true ? [path] : [root, path]
      if (!paths.every(value => typeof value === 'string' && isAbsolute(value))) return new Response(null, { status: 400 })
      const { signal } = request
      const { fs } = ctx
      try {
        const target = await fs.resolve(path, { signal })
        if (fileLink === true) {
          // 所有者主动选中的单个文件可以在浏览根之外。仅返回路径，后续操作仍由原生菜单校验。
          if ((await fs.lstat(path, {}, signal))?.type !== 'symlink' || (await fs.stat(target, signal))?.type !== 'file') {
            return new Response(null, { status: 404 })
          }
          return Response.json({ absolutePath: fs.processPath(target) }, { headers })
        }
        const base = root === path ? target : await fs.resolve(root, { signal })
        if (!fs.contains(base, target)) return new Response(null, { status: 403 })
        if (search !== undefined) {
          // 仅在本次所有者请求中指定搜索根。复用 Host 的取消、忽略规则和搜索预算，
          // 不注册工作区，也不改动通过会话 ID 解析工作区的 Remote 接口。
          if (typeof search?.query !== 'string' || !search.query.trim() ||
              !Array.isArray(search.excludedPaths) || !search.excludedPaths.every(item => typeof item === 'string') ||
              typeof search.includeHidden !== 'boolean' || typeof search.respectGitignore !== 'boolean') {
            return new Response(null, { status: 400 })
          }
          const workspaceRoot = fs.processPath(target)
          // 位置协议把搜索目标与授权根分开传入。两者都只能取本次已校验的本机目录。
          const method = ctx.typert.local.get('workspaceFiles/search')
          const result = method.parameters.some(parameter => parameter.name === 'location')
            ? await ctx.workspaceFiles.search({ roots: [{ host: { kind: 'local' }, rootDir: workspaceRoot }] },
              { path: workspaceRoot }, search, signal)
            : await ctx.workspaceFiles.search({ workspaceRoot }, search, signal)
          return Response.json(result, { headers })
        }
        const level = await fs.listDir(target, signal)
        const limit = ctx.workspaceFiles.config.maxEntries
        const entries = level.slice(0, limit).map(child => {
          // 跨根目录只能主动进入。文件沿用原生行菜单，列表不暴露链接目标路径。
          if (child.type === 'directory' && !fs.contains(base, child.target)) {
            return { name: child.name, type: 'other', directoryLink: true }
          }
          return { name: child.name, type: child.type }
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
