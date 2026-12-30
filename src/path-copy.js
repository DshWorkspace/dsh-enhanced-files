import { writeClipboard } from '@deepseek-ai/dsh-client-ui-primitives'
import { isAbsoluteWorkspacePath, resolveWorkspacePath } from '@deepseek-ai/dsh-util-workspace-path'
import { menuPaths } from './applications.jsx'
import { copyFormats } from './path.js'
import { name } from './preferences.js'

const provider = name + '.paths'
const fullId = provider + '/quickCopy'
const formatsId = provider + '/formats'

/** 主菜单和标签内嵌菜单共用同一组动作。优先交给 DSH 复制经过 Host 解析的完整路径。 */
export function pathCopyItems(items, kind) {
  const full = items.find(item => item.id === fullId)
  const legacy = items.find(item => item.id === 'dsh-simplify-path.' + kind + '/copySimplifiedPath')
  // 旧插件不识别远程 Host。没有本机绝对路径时不能用本机主目录简写。
  if (!full) return legacy ? items.filter(item => item !== legacy) : items
  const native = items.find(item => item.id === 'open-in-app.' + kind + '/copyPath')
  return items.flatMap(item => {
    if (item === native || item === legacy) return []
    if (item === full && native) return [{ ...native, label: full.label }]
    // 独立简化插件的复制开关由其菜单贡献反映。关闭时仍保留原有名称、项目和盘符格式。
    if (item.id === formatsId && item.legacy && !legacy) {
      const children = item.children.filter(child => child.id !== formatsId + '/copyHome')
      return children.length ? [{ ...item, children }] : []
    }
    return [item]
  })
}

/** 标签菜单只复用所属资源的叶项。每个叶项仍通过原菜单的 select 复核并执行。 */
export function tabCopies(items, kind, select) {
  return items.filter(item => item.id === fullId || item.id === formatsId || item.id === 'open-in-app.' + kind + '/copyPath')
    .map(item => item.children
      ? { ...item, resourceAction: item.id, children: item.children.map(child => ({ ...child, run: () => select(child.id) })) }
      : { ...item, resourceAction: item.id, run: () => select(item.id) })
}

export function installPathCopies(ctx, config, legacy, projectOf, directoryOf) {
  const t = ctx.locale.bind(name)
  function copy(id, text) {
    return {
      id, label: t(id),
      async run() {
        const copied = await writeClipboard(text)
        ctx.contextMenus.notify(t(copied ? 'quickCopied' : 'quickCopyFailed'), copied)
      },
    }
  }

  for (const target of ['file', 'directory', 'workspace']) {
    ctx.effect(() => ctx.contextMenus.register({
      id: provider, target, order: 110,
      observe: () => [config.simplifyPaths, config.copySimplifiedPath],
      resolve(value) {
        const { sessionId, path, hostId } = value
        if (hostId !== undefined || !path) return []
        const absolute = menuPaths.get(value) ?? resolveWorkspacePath(directoryOf(sessionId), path)
        if (!isAbsoluteWorkspacePath(absolute)) return []
        const home = legacy || (config.simplifyPaths.get() && config.copySimplifiedPath.get())
          ? ctx.remote.$host?.home : undefined
        const formats = copyFormats(absolute, projectOf(sessionId), home)
        const actions = [{ ...copy('quickCopy', absolute), icon: { key: 'open-in-app.copy' } }]
        const children = Object.entries(formats).map(([id, text]) => copy(id, text))
        if (children.length) actions.push({ id: 'formats', label: t('copyAs'), children, legacy })
        return actions
      },
    }))
  }
}
