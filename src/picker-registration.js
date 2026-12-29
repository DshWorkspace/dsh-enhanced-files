const flows = [
  'sidebar.workspaces.directoryFlow',
  'conversation.hero.workspace.directoryFlow',
  'workspace.picker.directoryFlow',
  'workspace.dialogs.directoryFlow',
]

/** 只接管本机 Web 浏览。身份重查时同步撤销所有入口，保留 DSH 自己的选择器和远程主机弹窗。 */
export function registerPicker(ctx, config, access, Component) {
  if (globalThis.__DSH_DIRECTORY_PICKER_BACKEND__?.kind !== 'browse') return

  function* install() {
    // 旧版没有编辑项目入口。由宿主跟踪声明的出现和卸载，不按版本猜测。
    for (const name of flows) {
      yield ctx.slots.inject(name, () => ctx.slots.register({ name, priority: -1 }, Component))
    }
  }

  ctx.effect(function* () {
    let stop
    function sync() {
      const enabled = config.get() && access.getSnapshot().enabled
      if (enabled === !!stop) return
      stop?.()
      stop = enabled ? ctx.remoteAccess.whenAccess('directoryPicker/list', install) : undefined
    }
    yield config.subscribe(sync)
    yield access.subscribe(sync)
    yield () => stop?.()
    sync()
  })
}
