import { abbreviateHomePath, relativizeToCwd, resolveWorkspacePath } from '@deepseek-ai/dsh-util-workspace-path'
import { defaults } from './preferences.js'

const drive = /^[a-z]:[/\\]/i
const networkShare = /^(?:\\\\|\/\/)[^/\\]+[/\\][^/\\]+(?:[/\\]|$)/
const wslDrive = /^\/mnt\/([a-zA-Z])(?:\/|$)/
const location = /(?::\d+(?::\d+|-\d+)?|#L\d+(?:-L\d+)?)$/i

/** UNC 共享根和 WSL 挂载点应整体保留，避免将盘符所在目录当成普通父目录缩写。 */
export function pathRootLength(path) {
  return (networkShare.exec(path) ?? wslDrive.exec(path) ?? drive.exec(path))?.[0].length ?? 0
}

function absolutePath(value) {
  if (typeof value !== 'string') return undefined
  const windows = drive.test(value) || networkShare.test(value)
  if (!windows && (!value.startsWith('/') || value.startsWith('//'))) return undefined
  return { windows, path: windows ? value.replaceAll('\\', '/') : value }
}

function inside(path, directory) {
  const root = absolutePath(directory)
  if (root === undefined || root.windows !== path.windows) return undefined
  const candidate = path.windows ? path.path.toLowerCase() : path.path
  const comparableRoot = root.windows ? root.path.toLowerCase() : root.path
  const base = comparableRoot.replace(/\/+$/, '')
  if (candidate.replace(/\/+$/, '') === base) return ''
  if (!candidate.startsWith(`${base}/`)) return undefined
  // 只改写前缀，保留相对路径的点段。路径经过符号链接时，折叠点段可能改变它指向的位置。
  const relative = relativizeToCwd(candidate, comparableRoot).replace(/^\/+/, '')
  // Windows 比较忽略大小写，保留原始路径段可避免 Unicode 大小写折叠改变切片长度。
  return path.windows ? path.path.split('/').slice(-relative.split('/').length).join('/') : relative
}

function explicitRelativePath(path) {
  if (path === '') return '.'
  return /^\.{1,2}(?:[/\\]|$)/.test(path) ? path : `./${path}`
}

/** 根据所属项目、Host 主目录和用户选项生成可见路径。调用方保留原始目标用于文件操作。 */
export function formatPath(value, project, home, options = defaults) {
  if (typeof value !== 'string') return value
  if (value === '~' || value.startsWith('~/')) {
    const expanded = value === '~' ? home : resolveWorkspacePath(home, value.slice(2))
    const path = absolutePath(expanded)
    const relative = path === undefined ? undefined : inside(path, project)
    return relative === undefined || (relative === '' && options.preserveProjectRoot) ? value : explicitRelativePath(relative)
  }
  const normalized = absolutePath(value)
  if (normalized === undefined) return value
  const relative = inside(normalized, project)
  if (relative !== undefined && (relative !== '' || !options.preserveProjectRoot)) return explicitRelativePath(relative)

  if (normalized.windows) {
    const fromHome = inside(normalized, home)
    if (fromHome !== undefined) return fromHome === '' ? '~' : `~/${fromHome}`
  } else {
    const homeRoot = absolutePath(home)
    const abbreviated = abbreviateHomePath(normalized.path, homeRoot?.path)
    if (abbreviated !== normalized.path) return abbreviated
  }

  const mountedDrive = (options.convertWslPaths ?? defaults.convertWslPaths) && wslDrive.exec(normalized.path)
  const windows = drive.test(value) ? normalized.path : mountedDrive
    ? `${mountedDrive[1].toUpperCase()}:/${normalized.path.slice(mountedDrive[0].length).replace(/^\/+/, '')}` : undefined
  if (windows === undefined) return value
  return options.windowsBackslashes ? windows.replaceAll('/', '\\') : windows
}

function mountedPath(path) {
  return `/mnt/${path[0].toLowerCase()}/${path.slice(3).replaceAll('\\', '/')}`
}

/** 复制格式各自取真实路径作为基准，不能用标题里的省略结果。根目录下名称与相对路径相同时只列后者。 */
export function copyFormats(path, project, home) {
  const formats = {}
  const normalized = absolutePath(path)
  if (!normalized) return formats
  const seen = new Set([path])
  const add = (id, value) => {
    if (!value || seen.has(value)) return
    seen.add(value)
    formats[id] = value
  }
  const relative = inside(normalized, project)
  if (relative !== undefined) add('copyRelative', relative || '.')
  // POSIX 文件名可以包含反斜杠。仅 Windows 路径已在上面统一分隔符。
  add('copyName', normalized.path.replace(/\/+$/, '').split('/').at(-1))
  if (home) {
    const abbreviated = formatPath(path, undefined, home, { convertWslPaths: false })
    if (abbreviated === '~' || abbreviated.startsWith('~/')) add('copyHome', abbreviated)
  }
  if (drive.test(path) || wslDrive.test(path)) {
    add('copyWindows', formatPath(path, undefined, undefined, { windowsBackslashes: true }))
    if (drive.test(path)) add('copyWsl', mountedPath(path))
  }
  return formats
}

/** DSH 的专用路径标签也可能已由宿主转成相对路径，可直接补上项目相对前缀。 */
export function formatFilePath(value, project, home, options) {
  const path = formatPath(value, project, home, options)
  if (!path || /^(?:~(?:\/|$)|[/\\]|[a-z]:)/i.test(path) || path.includes('://')) return path
  return explicitRelativePath(path)
}

/** 可见文件引用的行号或范围跟随路径显示，实际路径的调用方使用 formatPath。 */
export function formatPathLabel(value, project, home, options) {
  const suffix = location.exec(value)
  if (suffix === null) return formatPath(value, project, home, options)
  return formatPath(value.slice(0, suffix.index), project, home, options) + suffix[0]
}

const pathStart = String.raw`(?:~?\/(?!\/)|[a-z]:[/\\]|\\\\)`
const pathInText = new RegExp(
  String.raw`(?<url>\b[a-z][a-z\d+.-]*:\/\/[^\s<>"'“”‘’「」『』]+)|(?<quote>["'“‘「『])(?<quoted>${pathStart}[^\r\n"'“”‘’「」『』]+)(?<close>["'”’」』])|(?<prefix>^|[\s=(\[{（【，：；])(?<bare>${pathStart}[^\s<>"'“”‘’「」『』,;!?()\[\]{}，。；！？（）【】]+)`,
  'giu',
)

/** 简化正文中的路径字面量。带空格的路径由引用符或宿主路径标签确定边界。 */
export function formatPathText(text, project, home, options) {
  return text.replace(pathInText, (match, ...parts) => {
    const { url, prefix, quote, quoted, close, bare } = parts.at(-1)
    if (url !== undefined) return match
    if (quoted !== undefined) return `${quote}${formatPathLabel(quoted, project, home, options)}${close}`
    const path = /[/\\]\.{1,2}$/.test(bare) ? bare : bare.replace(/\.+$/, '')
    return `${prefix}${formatPathLabel(path, project, home, options)}${bare.slice(path.length)}`
  })
}

/** 从真实路径生成可点击的各级目录，盘符根或共享根不可继续向上拆分。 */
export function folderSteps(value) {
  const absolute = absolutePath(value)
  if (!absolute) return []
  const { path, windows } = absolute
  const share = networkShare.exec(path)
  const root = share ? share[0].replace(/\/$/, '') : windows ? path.slice(0, 3) : '/'
  const steps = [{ name: root, path: root }]
  for (const name of path.slice(root.length).split('/')) {
    if (!name || name === '.') continue
    if (name === '..') {
      if (steps.length > 1) steps.pop()
    } else {
      steps.push({ name, path: resolveWorkspacePath(steps.at(-1).path, name) })
    }
  }
  return steps
}

function addressPath(path, current, home) {
  if (!path) return
  if (/^~(?:[/\\]|$)/.test(path)) {
    if (!home) return
    path = path.length === 1 ? home : resolveWorkspacePath(home, path.slice(2))
  }
  if (drive.test(path) && current.startsWith('/') && !current.startsWith('//')) {
    path = mountedPath(path)
  }
  return folderSteps(resolveWorkspacePath(current, path)).at(-1)?.path
}

/** 只解析用户在地址栏提交的文本。真实文件名来自树节点，不应被去空格或当作缩写。 */
export function folderInput(text, current, home) {
  return addressPath(text.trim().replace(/^"(.+)"$/, '$1'), current, home)
}

/** 拆出用户仍在输入的末段。相对路径的项目根候选只用于显式选择，不改变直接回车的基准。 */
export function addressLevels(text, current, project, home) {
  let draft = text.trimStart().replace(/^"(.*?)"?$/, '$1')
  if (!draft) return []
  if (drive.test(draft) || networkShare.test(draft) || absolutePath(current)?.windows || draft.startsWith('~\\')) {
    draft = draft.replaceAll('\\', '/')
  }
  const split = draft === '~' || draft === '..' ? draft.length : draft.lastIndexOf('/') + 1
  const head = draft.slice(0, split) || '.'
  const prefix = draft.slice(split)
  const result = []
  for (const base of [current, project]) {
    if (!base) continue
    const path = addressPath(head, base, home)
    if (!path || result.some(level => level.path === path)) continue
    const parent = absolutePath(path)
    const root = [base, project].find(dir => inside(parent, dir) !== undefined) ?? path
    result.push({ root, path, prefix, fromProject: base !== current })
  }
  return result
}

/** 文件名可以真的以 :42 或 #L42 结尾。仅在完整路径不存在时拆分行号。 */
export async function inspectAddress(path, request, signal) {
  const { value, status } = await request({ path, inspect: true }, signal)
  if (value) return { path, kind: value.type }
  if (status !== 404 || signal.aborted) return
  const suffix = location.exec(path)
  if (!suffix) return
  const line = Number(suffix[0].match(/\d+/)[0])
  if (!Number.isSafeInteger(line) || line < 1) return
  const file = path.slice(0, suffix.index)
  const result = await request({ path: file, inspect: true }, signal)
  if (result.value?.type === 'file') return { path: file, kind: 'file', line }
}
