import { access, constants, lstat } from 'node:fs/promises'
import { basename, isAbsolute, join } from 'node:path'
import { ownerIdentity } from './owner-identity.js'
import { endpoint } from './preferences.js'

/** 补全只筛选当前这一层。先匹配再应用原生条数限制，避免大目录后半段永远无法补全。 */
function matchingEntries(fs, base, entries, { prefix, includeHidden, directoriesOnly }) {
  const lower = prefix.toLowerCase()
  const directories = []
  const files = []
  for (const entry of entries) {
    if (!includeHidden && !prefix.startsWith('.') && entry.name.startsWith('.')) continue
    if (!entry.name.toLowerCase().startsWith(lower)) continue
    // 输入分隔符会自动列出下一层，因此不提供会越过浏览根的目录链接。
    if (entry.type === 'directory' && fs.contains(base, entry.target)) directories.push(entry)
    else if (!directoriesOnly && entry.type === 'file') files.push(entry)
  }
  return directories.concat(files)
}

/** 精确的 Connection 路由只允许 Host 所有者。目录展开和搜索以实际目标检查边界。 */
export function directoryRoute(ctx) {
  const headers = { 'Cache-Control': 'no-store' }
  return {
    path: endpoint, methods: ['POST'], requestBody: 'buffered',
    async fetch(request) {
      if (request.headers.get('content-type')?.split(';')[0] !== 'application/json') return new Response(null, { status: 415 })
      const body = await request.json().catch(() => null)
      if (body?.identity === true && body.hostId === undefined) {
        // 0.4 的执行主机插件会登记本机占位目录。沿用已有所有者请求排除它们，不读取远端或标记文件。
        const store = ctx.get('execHostOption')?.store
        return Response.json({ identity: ownerIdentity(ctx),
          remoteStore: typeof store === 'string' && isAbsolute(store) ? store : undefined }, { headers })
      }
      const { root, path, search, fileLink, hostId, inspect, completion, properties } = body ?? {}
      if (hostId !== undefined) return new Response(null, { status: 400 })
      if (completion !== undefined && (typeof completion?.prefix !== 'string' ||
          typeof completion.includeHidden !== 'boolean' || typeof completion.directoriesOnly !== 'boolean')) {
        return new Response(null, { status: 400 })
      }
      const paths = fileLink === true || inspect === true ? [path] : [root, path]
      if (!paths.every(value => typeof value === 'string' && isAbsolute(value))) return new Response(null, { status: 400 })
      const { signal } = request
      const { fs } = ctx
      try {
        const target = await fs.resolve(path, { signal })
        if (inspect === true) {
          // 地址栏和快速访问只在用户确认打开时核对类型，不向客户端暴露解析后的链接目标。
          const info = await fs.stat(target, signal)
          if (!info) return new Response(null, { status: 404 })
          if (info.type !== 'directory' && info.type !== 'file') return new Response(null, { status: 403 })
          // stat 成功不代表本机账号可以读取。这里不预读正文或重复扫描目录，实际打开仍由原接口校验。
          await access(fs.processPath(target), constants.R_OK | (info.type === 'directory' ? constants.X_OK : 0))
          signal.throwIfAborted()
          return Response.json({ type: info.type }, { headers })
        }
        if (fileLink === true) {
          // 所有者主动选中的单个文件可以在浏览根之外。仅返回路径，后续操作仍由原生菜单校验。
          if ((await fs.lstat(path, {}, signal))?.type !== 'symlink' || (await fs.stat(target, signal))?.type !== 'file') {
            return new Response(null, { status: 404 })
          }
          return Response.json({ absolutePath: fs.processPath(target) }, { headers })
        }
        const base = root === path ? target : await fs.resolve(root, { signal })
        if (!fs.contains(base, target)) return new Response(null, { status: 403 })
        if (properties !== undefined) {
          // 列表已有名称、类型和大小。Host 的 version 是不透明令牌，时间只在需要时
          // 按已列出的直接子项补读。lstat 保留链接本身的时间，不跟随到根外。
          if (!Array.isArray(properties) || properties.length > ctx.workspaceFiles.config.maxEntries ||
              properties.some(name => typeof name !== 'string' || !name || name === '.' || name === '..' ||
                basename(name) !== name || name.includes('\0'))) return new Response(null, { status: 400 })
          const parent = fs.processPath(target)
          const entries = []
          for (const name of properties) {
            signal.throwIfAborted()
            const stat = await lstat(join(parent, name)).catch(() => undefined)
            if (stat) entries.push({ name, modified: stat.mtimeMs, size: stat.isFile() ? stat.size : undefined })
          }
          return Response.json({ entries }, { headers })
        }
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
        const children = await fs.listDir(target, signal)
        const level = completion ? matchingEntries(fs, base, children, completion) : children
        const limit = ctx.workspaceFiles.config.maxEntries
        const entries = level.slice(0, limit).map(child => {
          // 跨根目录只能主动进入。文件沿用原生行菜单，列表不暴露链接目标路径。
          if (child.type === 'directory' && !fs.contains(base, child.target)) {
            return { name: child.name, type: 'other', directoryLink: true }
          }
          const size = !completion && child.type === 'file' && fs.contains(base, child.target) ? child.size : undefined
          return { name: child.name, type: child.type, size }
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
