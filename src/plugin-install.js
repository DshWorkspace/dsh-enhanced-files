import { folderSteps } from './path.js'

const archive = /\.(?:tgz|tar\.gz)$/i

/** 先按后缀筛选，再使用 Host 确认的普通文件路径。相对链接本身可能不含项目目录名。 */
export async function pluginArchivePath(target, stat, signal) {
  if (!archive.test(target.path)) return
  const result = await stat(target, signal)
  if (!result?.ok) return
  const path = result.value.absolutePath
  if (archive.test(path) && folderSteps(path).some(step => /^dsh-/i.test(step.name))) return path
}

/** 管理页可能还没打开，首次点击时也要能识别已安装的来源。仅在启用重装插件时查询清单。 */
export async function openInstaller(ctx, manager, path, signal) {
  const install = () => manager.hooks.pluginManager.getSnapshot().install
  const busy = () => {
    const { open, requestId } = install()
    return open || requestId !== undefined
  }
  if (!busy() && ctx.get('pluginReinstall')) {
    const packages = await ctx.remote.pluginManager.listBundles({})
    if (signal.aborted) return
    if (!packages.ok) throw new Error(packages.error.message)
    if (!busy() && ctx.get('pluginReinstall')?.tryReinstall(path, packages.value)) return
  }
  ctx.pluginNavigation.openList()
  // 原生向导会重新显示后台的安装任务，不能把另一个文件的路径填进去。
  if (install().open) return
  manager.openInstall()
  if (install().phase === 'idle') manager.editInstallSpec(path)
}
