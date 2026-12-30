import { execFile, spawn } from 'node:child_process'
import { stat } from 'node:fs/promises'
import { isAbsolute, win32 } from 'node:path'
import { promisify } from 'node:util'
import { vscodeEndpoint } from './preferences.js'

const run = promisify(execFile)
const shared = /^\\\\(?:wsl\.localhost|wsl\$)\\([^\\]+)(\\.*)?$/i

async function output(command, args, signal) {
  const { stdout } = await run(command, args, { signal, windowsHide: true })
  return stdout.replace(/\r?\n$/, '')
}

function powershell(script, signal) {
  return output('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
    '[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)\n' + script], signal)
}

// Windows 的 PATH 与 WSL 服务的 PATH 独立。只查安装信息，不执行 PATH 中的脚本。
export function installedCode(signal) {
  return powershell(String.raw`
    $cmd = Get-Command code.cmd -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    $paths = @(
      if ($cmd) { Join-Path (Split-Path $cmd.Source -Parent) '..\Code.exe' }
      foreach ($root in 'HKCU:', 'HKLM:') {
        $key = Get-Item "$root\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\Code.exe" -ErrorAction SilentlyContinue
        if ($key) { $key.GetValue('') }
      }
      "$env:LOCALAPPDATA\Programs\Microsoft VS Code\Code.exe"
      "$env:ProgramFiles\Microsoft VS Code\Code.exe"
    )
    foreach ($path in $paths) {
      if ($path -and (Test-Path -LiteralPath $path -PathType Leaf)) {
        [IO.Path]::GetFullPath($path)
        break
      }
    }
  `, signal)
}

// 盘符可随时重新映射。仅将盘符字母交给 PowerShell，路径其余部分始终作为数据处理。
async function mappedRoot(letter, signal) {
  return powershell(String.raw`
    $drive = '${letter}'
    $root = (Get-PSDrive -Name $drive -ErrorAction SilentlyContinue).DisplayRoot
    if (!$root) { $root = (Get-ItemProperty "HKCU:\Network\$drive" -ErrorAction SilentlyContinue).RemotePath }
    if ($root) { $root }
  `, signal)
}

/** 从 WSL 共享名取得发行版。原生 Linux 文件名可能含有 wslpath 映射到私用区的字符。 */
export async function codeTarget(path, kind, signal, rootOf = mappedRoot) {
  const linux = process.platform !== 'win32' && path.startsWith('/') && !path.startsWith('//')
  const windows = linux ? await output('wslpath', ['-w', path], signal) : win32.normalize(path)
  let unc = windows
  if (/^[a-z]:\\/i.test(windows)) {
    const root = await rootOf(windows[0], signal)
    if (root) unc = root.replace(/\\+$/, '') + windows.slice(2)
  }
  const match = shared.exec(unc)
  if (!match) return { windows }
  const actual = linux && unc === windows ? path : (match[2] || '\\').replaceAll('\\', '/')
  const uri = 'vscode-remote://wsl+' + encodeURIComponent(match[1]) + actual.split('/').map(encodeURIComponent).join('/')
  return { windows, args: [kind === 'file' ? '--file-uri' : '--folder-uri', uri] }
}

/** 使用 VS Code 自身的 URI 参数。文件名不进入命令解释器，避免 cmd 对百分号和特殊字符的二次展开。 */
async function launch(executable, args, signal) {
  const command = process.platform === 'win32' ? executable : await output('wslpath', ['-u', executable], signal)
  signal.throwIfAborted()
  const env = { ...process.env }
  delete env.ELECTRON_RUN_AS_NODE
  const child = spawn(command, args, { stdio: 'ignore', detached: true, env })
  // 与 DSH 目录启动器相同，观察首秒内的启动错误，不等待编辑器窗口关闭。
  await new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, 1000)
    child.once('error', error => { clearTimeout(timer); reject(error) })
    child.once('exit', code => {
      clearTimeout(timer)
      if (code === 0) resolve()
      else reject(new Error('VS Code 启动失败'))
    })
  })
  child.unref()
}

/** 与原生目录入口一样仅面向所有者。204 表示尚未启动，原请求继续走 DSH。 */
export function vscodeRoute(ctx, start = launch, discover = installedCode, targetOf = codeTarget) {
  const environment = ctx.get('launchEnvironment')
  const ssh = ['SSH_CONNECTION', 'SSH_TTY'].some(key =>
    environment ? environment.getFrom(key, ['process'])?.value : process.env[key])
  const skip = () => new Response(null, { status: 204 })
  return {
    path: vscodeEndpoint, methods: ['GET', 'POST'], requestBody: 'buffered',
    async fetch(request) {
      const desktop = ctx.desktopFiles.hostDesktop()
      if (!desktop.available || desktop.fileManager !== 'explorer' || ssh) return skip()
      const { signal } = request
      if (request.method === 'GET') {
        const available = !!await discover(signal).catch(() => undefined)
        return Response.json({ available }, { headers: { 'Cache-Control': 'no-store' } })
      }
      if (request.headers.get('content-type')?.split(';')[0] !== 'application/json') return new Response(null, { status: 415 })
      const { path, kind, application, hostId } = await request.json().catch(() => null) ?? {}
      if (hostId !== undefined || typeof path !== 'string' || !isAbsolute(path) ||
          !['file', 'directory'].includes(kind)) return new Response(null, { status: 400 })
      try {
        const info = await stat(path)
        if (kind === 'file' && !info.isFile()) return skip()
        if (kind === 'directory' && !info.isDirectory()) return new Response(null, { status: 400 })
        const { windows, args } = await targetOf(path, kind, signal)
        let executable
        if (kind === 'file') {
          if (!args) return skip()
          // 与原生显式打开相同，每次经过 Host 文件映射和当前关联校验。绝不执行客户端传入的路径。
          // 系统无法枚举关联时，默认打开和手选应用仍各自由原生接口处理。
          const apps = await ctx.desktopFiles.applications({ path }, signal).catch(() => [])
          signal.throwIfAborted()
          const app = apps.find(item => application === undefined ? item.default : item.id === application)
          if (!app || !win32.isAbsolute(app.id) || win32.basename(app.id).toLowerCase() !== 'code.exe') return skip()
          executable = app.id
        } else {
          // WSL 中的 code 会把 Windows 挂载盘也交给远程扩展。向 Windows 版直接提交盘符路径。
          if (!args && process.platform === 'win32') return skip()
          executable = await discover(signal)
          if (!executable) return skip()
        }
        await start(executable, args ?? [windows], signal)
        return Response.json({ opened: true })
      } catch {
        signal.throwIfAborted()
        return new Response(null, { status: 502 })
      }
    },
  }
}
