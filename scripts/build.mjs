import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import pkg from '../package.json' with { type: 'json' }

const root = fileURLToPath(new URL('..', import.meta.url))

// 与 DSH 自带的客户端插件一样，发布可由 ModuleLoader 实例化的工厂。
const client = await build({
  write: false, jsx: 'automatic',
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

const bundled = Object.keys(pkg.devDependencies).filter(name => name.startsWith('@deepseek-ai/'))
bundled.push('parse5', 'entities', '@deepseek-ai/dsh-typert-protocol', '@deepseek-ai/dsh-error', '@deepseek-ai/dsh-official-bundles', 'fuzzysort')
const notices = await Promise.all(bundled.map(async name => {
  const directory = join(root, 'node_modules', name)
  return `${name}\n\n${await readFile(join(directory, 'LICENSE'), 'utf8')}`
}))
await writeFile(join(root, 'dist', 'THIRD-PARTY-LICENSES.txt'), notices.join('\n'))
