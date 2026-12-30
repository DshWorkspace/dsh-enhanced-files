import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import pkg from '../package.json' with { type: 'json' }

const root = fileURLToPath(new URL('..', import.meta.url))

// 与 DSH 自带的客户端插件一样，发布可由 ModuleLoader 实例化的工厂。
const client = await build({
  write: false, jsx: 'automatic', metafile: true,
  absWorkingDir: root,
  entryPoints: ['src/client.js'],
  outfile: 'dist/client.js',
  bundle: true,
  platform: 'browser',
  alias: {
    // filesFace 只需要错误类型，避免把协议包的 Host 服务一起打入浏览器。
    '@deepseek-ai/dsh-typert-protocol': '@deepseek-ai/dsh-typert-protocol/src/remote-error.ts',
    // slots 的 /client 入口会注册整套客户端模块，源码入口可由 esbuild 裁剪。
    '@deepseek-ai/dsh-client-ui-slots/client': '@deepseek-ai/dsh-client-ui-slots/src/client/index.ts',
  },
  // DSH 的安装向导是管理页私有组件。只在构建时补充导出，复用锁定版本的实现及样式。
  plugins: [{
    name: 'dsh-install-dialog',
    setup(builder) {
      builder.onLoad({ filter: /PluginManagerPage\.tsx$/ }, async ({ path }) => ({
        contents: await readFile(path, 'utf8') + '\nexport { InstallDialog, toastHoldMs }',
        loader: 'tsx',
      }))
    },
  }, {
    // 只扩展插件内嵌的锁定版文件树。目录标记放入原按钮，沿用展开、多选和菜单，
    // 并保留原生的名称匹配与高亮。宿主和其他插件使用的工厂不变。
    name: 'dsh-folder-order',
    setup(builder) {
      builder.onLoad({ filter: /dsh-client-ui-sidebar-files\/src\/client\/FileTree\.tsx$/ }, async ({ path }) => {
        const source = await readFile(path, 'utf8')
        const ordered = source.replace('orderOf(level), [sortKey]',
          'tree.input.order?.(level, byName) ?? orderOf(level), [sortKey, tree.input.order]')
        if (source === ordered) throw new Error('请核对 DSH FileTree 的目录排序接口')
        const contents = ordered.replace(/\{expanded \? <IconFolderOpenRegular [^\n]+\}\s*\{label\}/,
          '{input.folderLabel?.(entry.path, expanded, label, css.icon) ?? <>$&</>}')
        if (ordered === contents) throw new Error('请核对 DSH FileTree 的目录图标与名称')
        return { contents, loader: 'tsx' }
      })
    },
  }, {
    // 运行时使用宿主的 React 组件，构建时只引入 Markdown 路径和语法辅助函数。
    name: 'dsh-primitives',
    setup(builder) {
      builder.onResolve({ filter: /^@deepseek-ai\/dsh-client-ui-primitives\/src\// }, ({ path }) =>
        ({ path: fileURLToPath(import.meta.resolve(path)) }))
    },
  }],
  format: 'cjs',
  external: pkg.dsh.client.external,
  banner: { js: `window.__ModuleLoader__.load({ id: ${JSON.stringify(pkg.name)}, factory: (require) => { const module = { exports: {} };` },
  footer: { js: 'return module.exports; }' },
})

// 仅打包所引用的 DSH 原生 CSS Modules，由宿主随插件生命周期装卸。
const entry = client.outputFiles.find(file => file.path.endsWith('.js'))
const css = client.outputFiles.find(file => file.path.endsWith('.css'))
const meta = css ? `, meta: () => ({ stylesheets: { 'client.css': { text: () => ${JSON.stringify(css.text)} } } })` : ''
await mkdir(dirname(entry.path), { recursive: true })
await writeFile(entry.path, entry.text.trimEnd() + meta + ' });\n')

// Markdown 的语法扩展带入多级依赖，按实际构建输入收集随包声明。
const bundled = new Set()
for (const output of Object.values(client.metafile.outputs)) {
  for (const [input, { bytesInOutput }] of Object.entries(output.inputs)) {
    const directory = input.match(/^.*node_modules\/(?:@[^/]+\/)?[^/]+/)?.[0]
    if (directory && bytesInOutput) bundled.add(directory)
  }
}
const notices = await Promise.all([...bundled].sort().map(async path => {
  const directory = join(root, path)
  const license = (await readdir(directory)).find(file => /^licen[sc]e(\.md|\.txt)?$/i.test(file))
  if (!license) throw new Error('缺少许可文件 ' + path)
  return `${path.split('node_modules/').at(-1)}\n\n${await readFile(join(directory, license), 'utf8')}`
}))
await writeFile(join(root, 'dist', 'THIRD-PARTY-LICENSES.txt'), notices.join('\n'))
