// 所有方案使用同一份虚拟目录，只有路径和子目录名，不访问本机。
export const home = '/home/demo'
export const start = home + '/Projects'
const projects = {
  Arena: {
    Skyport: { bots: {}, replays: { 'round-1': {}, 'round-2': {} }, rules: {} },
    assets: { icons: {}, sprites: {} }, docs: { matches: {} }, runs: {}, src: {}, test: {},
  },
  DSH_ChatGPT: { artifacts: {}, docs: {}, src: { client: {}, host: {} }, test: {} },
  'dsh-enhanced-files': { assets: {}, docs: {}, manual: {}, scripts: {}, src: {}, test: {} },
  'dsh-orchestrator': { docs: {}, skills: {}, src: {} },
  'dsh-search-everywhere': { locale: {}, src: {}, test: {} },
  'dsh-workspace': { docs: {}, extensions: {}, src: {} },
  'dsh-workspace-order': { src: {}, test: {} },
}
const levels = new Map()
function index(path, name, tree, parents) {
  const crumbs = [...parents, { path, name }]
  const entries = Object.entries(tree).map(([child, children]) =>
    index((path === '/' ? '' : path) + '/' + child, child, children, crumbs))
  levels.set(path, { path, name, crumbs, entries, home: start })
  return crumbs.at(-1)
}
index('/', '/', { home: { demo: { Documents: {}, Downloads: {}, Projects: projects, Videos: {} } } }, [])

export const display = path => path.replace(home, '~')
export const directory = path => levels.get(path)
export const workspace = {
  async listDirectory(path = start) {
    const level = directory(path)
    if (!level) throw new Error('示例中没有这个目录。可从 ~/Projects 开始浏览。')
    return level
  },
}
export const tasks = [
  { title: '选一级目录', target: start + '/Arena' },
  { title: '深入三层', target: start + '/Arena/Skyport/replays' },
  { title: '看过 Arena 后，选回上一级', via: start + '/Arena', target: start },
  { title: '看过 Arena 后，改选同级目录', via: start + '/Arena', target: start + '/dsh-workspace' },
]
