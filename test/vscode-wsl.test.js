import assert from 'node:assert/strict'
import { test } from 'node:test'
import { codeTarget, vscodeRoute } from '../src/vscode-wsl.js'

test('两种 WSL 共享写法按真实类型打开，URI 不误解空格、中文、#、% 和问号', async () => {
  for (const host of ['wsl.localhost', 'WSL$']) {
    const root = '\\\\' + host + '\\Arch'
    assert.deepEqual((await codeTarget(root, 'directory')).args, ['--folder-uri', 'vscode-remote://wsl+Arch/'])
    assert.deepEqual((await codeTarget(root + '\\a.b\\中文 #100%?', 'file')).args,
      ['--file-uri', 'vscode-remote://wsl+Arch/a.b/%E4%B8%AD%E6%96%87%20%23100%25%3F'])
    assert.deepEqual((await codeTarget(root + '\\a.b', 'directory')).args,
      ['--folder-uri', 'vscode-remote://wsl+Arch/a.b'])
  }
})

test('只转换映射到 WSL 的盘符，保留映射根的子目录和大小写', async () => {
  const target = (path, root) => codeTarget(path, 'file', undefined, async letter => {
    assert.equal(letter, 'Z')
    return root
  })
  const path = 'Z:\\Projects\\Makefile'
  assert.deepEqual((await target(path, '\\\\wsl$\\Test Distro\\home\\Dev\\')).args,
    ['--file-uri', 'vscode-remote://wsl+Test%20Distro/home/Dev/Projects/Makefile'])
  for (const root of [undefined, '\\\\server\\docs', '\\\\wsl.localhost.example\\Linux']) {
    assert.deepEqual(await target(path, root), { windows: path })
  }
  assert.deepEqual(await target('\\\\server\\code\\file'), { windows: '\\\\server\\code\\file' })
})

const code = { id: 'D:\\VS Code\\Code.exe', default: true }
const editor = { id: 'D:\\Editor.exe', default: false, name: 'VS Code' }

function desktop() {
  return {
    get: () => ({ getFrom: () => undefined }),
    desktopFiles: {
      hostDesktop: () => ({ available: true, fileManager: 'explorer' }),
      applications: async () => [code, editor],
    },
  }
}

function open(route, body) {
  return route.fetch(new Request('http://localhost' + route.path, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  })).then(response => response.status)
}

const target = (_, kind) => codeTarget('\\\\wsl$\\Arch\\home\\Dev', kind)
const file = { kind: 'file', path: import.meta.filename }
const directory = { kind: 'directory', path: import.meta.dirname }

test('文件默认和手选均校验当前系统关联，变更及失效时不执行旧路径', async () => {
  const ctx = desktop()
  const launches = []
  const route = vscodeRoute(ctx, (exe, args) => launches.push([exe, ...args]), undefined, target)
  assert.equal(await open(route, file), 200)
  assert.equal(await open(route, { ...file, application: editor.id }), 204)
  ctx.desktopFiles.applications = async () => [{ ...editor, default: true }, { ...code, default: false }]
  assert.equal(await open(route, file), 204)
  assert.equal(await open(route, { ...file, application: code.id }), 200)
  ctx.desktopFiles.applications = async () => []
  assert.equal(await open(route, { ...file, application: code.id }), 204)
  const expected = [code.id, '--file-uri', 'vscode-remote://wsl+Arch/home/Dev']
  assert.deepEqual(launches, [expected, expected])
})

test('目录需要主机发现的程序，拒绝错误类型与执行主机目标，失败不重启', async () => {
  const ctx = desktop()
  const launches = []
  const route = vscodeRoute(ctx, (exe, args) => {
    launches.push([exe, ...args])
    throw new Error('启动失败')
  }, async () => code.id, target)
  assert.equal(await open(route, { ...directory, hostId: 'other' }), 400)
  assert.equal(await open(route, { ...directory, path: 'relative' }), 400)
  assert.equal(await open(route, { ...directory, path: file.path }), 400)
  assert.equal(await open(route, { ...file, path: directory.path }), 204)
  assert.equal(await open(route, { ...directory, application: editor.id }), 502)
  ctx.desktopFiles.hostDesktop = () => ({ available: false, fileManager: 'explorer' })
  assert.equal(await open(route, directory), 204)
  assert.deepEqual(launches, [[code.id, '--folder-uri', 'vscode-remote://wsl+Arch/home/Dev']])
})

test('普通 Windows 文件交还原生关联，WSL 下的 Windows 目录传递盘符路径', async () => {
  const launches = []
  const route = vscodeRoute(desktop(), (exe, args) => launches.push([exe, ...args]),
    async () => code.id, () => ({ windows: 'D:\\Local' }))
  assert.equal(await open(route, file), 204)
  const windows = process.platform === 'win32'
  assert.equal(await open(route, directory), windows ? 204 : 200)
  assert.deepEqual(launches, windows ? [] : [[code.id, 'D:\\Local']])
})
