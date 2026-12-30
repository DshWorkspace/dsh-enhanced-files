import { sessionDirectory } from '@deepseek-ai/dsh-api-session-controller/client/directories'
import { observePathLabels } from './labels.js'
import { installPathCopies } from './path-copy.js'
import { name, pathPreferences } from './preferences.js'
import { Preferences, dictionaries } from './settings.js'
import { installApplications } from './applications.jsx'
import { installFolders } from './folders.jsx'
import { installHtmlImages } from './html-images.jsx'
import { installFileMode } from './file-mode.js'

const fields = Object.keys(pathPreferences)

export const inject = ['sessions', 'workspaces', 'slots', 'remote', 'locale']

/** 接入宿主会话上下文。显示和复制共享路径规则，各自读取所属的会话。 */
function installPaths(ctx, config, legacy) {
  const getOptions = () => Object.fromEntries(fields.map(field => [field, config?.[field]?.get() ?? pathPreferences[field]]))
  const getHome = () => ctx.remote.$host?.home
  const directoryOf = id => id === undefined ? undefined : sessionDirectory(ctx.sessions, id)
  const projectOf = id => id === undefined ? undefined
    : ctx.workspaces.list.getSnapshot().items.find(workspace => workspace.sessionIds.includes(id))?.path
      ?? ctx.sessions.list.getSnapshot().byId[id]?.cwd

  if (!legacy) ctx.effect(() => {
    let labels
    function refresh() {
      if (!getOptions().simplifyPaths) {
        labels?.dispose()
        labels = undefined
      } else if (labels) labels.refresh()
      else labels = observePathLabels(document, projectOf, directoryOf, getHome, getOptions)
    }
    refresh()
    const refreshSessions = () => labels?.refreshSessions()
    const subscriptions = [
      ctx.sessions.list.subscribe(refreshSessions),
      ctx.workspaces.list.subscribe(refreshSessions),
      ctx.on('connection/reset', refresh),
      ...fields.map(field => config?.[field]?.subscribe(refresh)),
    ]
    return () => {
      for (const dispose of subscriptions) dispose?.()
      labels?.dispose()
    }
  }, 'simplify-path: display')

  ctx.inject(['contextMenus'], child => installPathCopies(child, config, legacy, projectOf, directoryOf))
}

/** 「简化文件路径」在启动图中时沿用其显示和复制开关，避免两个观察者反复改写同一文本。 */
export function apply(ctx, config) {
  ctx.effect(() => ctx.locale.register(name, dictionaries))
  const legacy = window.__DSH_BOOT__?.entries?.some(entry => entry.id === 'dsh-simplify-path')
  const { preference, remote } = installFileMode(ctx)
  installPaths(ctx, config, legacy)
  installFolders(ctx, config, remote)
  installApplications(ctx, remote)
  installHtmlImages(ctx)
  ctx.slots.inject('plugins.bundle.config', () => ctx.inject(['configForms', 'remote.pluginManager'], async child => {
    // Profile 里的偏好会覆盖整段行配置，设置页归属以实际启用的组合包为准。
    const bundles = await child.remote.pluginManager.listBundles({ names: ['@lingsamuel/dsh-workspace', 'dsh-workspace'] })
    if (!bundles.ok) return
    const owner = bundles.value.find(pkg => pkg.enabled && pkg.rows.some(row => row.rowId === name && row.moduleName === name))
    const form = child.configForms.get(name)
    child.slots.register({
      name: owner ? 'plugins.row.config' : 'plugins.bundle.config',
      key: owner ? owner.name + '#' + name : name, locale: name,
      inject: () => ({
        legacy, hooks: { preferences: form, fileMode: preference, remoteMode: remote },
        setFileMode: value => preference.set(value),
        setPreference: (field, value) => form.set(field, value),
      }),
    }, Preferences)
  }).dispose)
}
