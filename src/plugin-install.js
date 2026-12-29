import { folderSteps } from './path.js'

const archive = /\.(?:tgz|tar\.gz)$/i

/** 先按后缀筛选，再使用 Host 确认的普通文件路径。相对链接本身可能不含项目目录名。 */
export async function pluginArchivePath(target, stat, signal) {
  if (target.hostId !== undefined || !archive.test(target.path)) return
  const result = await stat(target, signal)
  if (!result?.ok) return
  const path = result.value.absolutePath
  if (archive.test(path) && folderSteps(path).some(step => /^dsh-/i.test(step.name))) return path
}

/** 右键操作直接发起安装或重装。返回 true 表示文件菜单应展示原生安装进度。 */
export async function openInstaller(ctx, manager, path, signal) {
  // 后台结束会留下 requestId，文件增强自身热重载后还可能留下 open。
  // 仅清理点击前已明确结束的安装。启用期间向导也处于 done。
  const { install: previous, notice } = manager.hooks.pluginManager.getSnapshot()
  if ((previous.phase === 'done' || previous.phase === 'failed') && !previous.enabling) {
    manager.closeInstall()
    if (notice?.kind === 'install') manager.dismissNotice()
  }
  const install = () => manager.hooks.pluginManager.getSnapshot().install
  const busy = () => {
    const { open, requestId } = install()
    return open || requestId !== undefined
  }
  if (!busy() && ctx.get('pluginReinstall')) {
    const packages = await ctx.remote.pluginManager.listBundles({})
    if (signal.aborted) return
    if (!packages.ok) throw new Error(packages.error.message)
    if (!busy()) {
      // 总包组件需要 Host 读取归档后才能判断归属。等待期间可能已切换 Host 或撤销权限。
      const handled = await ctx.get('pluginReinstall')?.tryReinstall(path, packages.value, signal)
      if (signal.aborted || handled) return
    }
  }
  // 不覆盖已有输入。重新显示后台任务时，openInstall 会恢复进度而非开始新任务。
  if (!install().open) {
    manager.openInstall()
    if (install().phase === 'idle') {
      manager.editInstallSpec(path)
      manager.runInstall()
    }
  }
  return true
}
