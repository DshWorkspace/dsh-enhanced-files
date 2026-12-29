import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { createRequire } from 'node:module'
import { build } from 'esbuild'

// 与插件构建隔离。单个 HTML 也可以在没有 DSH、没有网络的浏览器里打开。
const here = import.meta.dirname
const out = join(here, '../../../artifacts/directory-picker')
const require = createRequire(import.meta.url)
const bundle = await build({
  absWorkingDir: here, entryPoints: ['demo.jsx'], outfile: 'demo.js', write: false,
  bundle: true, jsx: 'automatic', minify: true, nodePaths: [join(here, 'node_modules')],
  define: { 'process.env.NODE_ENV': '"production"' },
})
const content = ext => bundle.outputFiles.find(file => file.path.endsWith(ext)).text
const licenses = await Promise.all([
  'react', 'react-dom', 'scheduler', '@deepseek-ai/dsh-client-ui-primitives',
  '@deepseek-ai/dsh-client-ui-directory-picker-browse', '@deepseek-ai/dsh-util-workspace-path', 'clsx',
].map(async name => {
  const root = dirname(require.resolve(name === 'clsx' ? name : name + '/package.json'))
  const dir = name === 'clsx' ? dirname(root) : root
  const license = (await readdir(dir)).find(file => /^license$/i.test(file))
  return name + '\n' + await readFile(join(dir, license), 'utf8')
}))
await mkdir(out, { recursive: true })
await writeFile(join(out, 'index.html'), `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>目录选择器 · 交互对比</title><style>${content('.css')}</style></head>
<body><div id="root"></div><script>${content('.js')}</script></body></html>
<!-- ${licenses.join('\n')} -->`)
