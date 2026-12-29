import { sessionDirectory } from '@deepseek-ai/dsh-api-session-controller/client/directories'
import { resolveWorkspacePath } from '@deepseek-ai/dsh-util-workspace-path'
import { observePathLabels } from './labels.js'
import { formatPath } from './path.js'
import { defaults, name } from './preferences.js'
import { Preferences, dictionaries } from './settings.js'
import { installApplications } from './applications.jsx'
import { installFolders } from './folders.jsx'
import { installHtmlImages } from './html-images.jsx'

const fields = Object.keys(defaults).filter(field => field !== 'temporaryPreview')

export const inject = ['sessions', 'workspaces', 'slots', 'remote', 'locale']

/** 接入宿主会话上下文。显示和复制共享路径规则，各自读取所属的会话。 */
function installPathLabels(ctx, config) {
  const getOptions = () => Object.fromEntries(fields.map(field => [field, config?.[field]?.get() ?? defaults[field]]))
  const getHome = () => ctx.remote.$host?.home
  const directoryOf = id => id === undefined ? undefined : sessionDirectory(ctx.sessions, id)
  const projectOf = id => id === undefined ? undefined
    : ctx.workspaces.list.getSnapshot().items.find(workspace => workspace.sessionIds.includes(id))?.path
      ?? ctx.sessions.list.getSnapshot().byId[id]?.cwd

  ctx.effect(() => {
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

  ctx.inject(['contextMenus'], child => {
    const t = child.locale.bind(name)
    for (const target of ['file', 'directory', 'workspace']) {
      child.effect(() => child.contextMenus.register({
        id: `${name}.${target}`,
        target,
        order: 110,
        resolve({ sessionId, path, hostId }) {
          if (hostId !== undefined) return []
          const { simplifyPaths, copySimplifiedPath } = getOptions()
          if (!simplifyPaths || !copySimplifiedPath) return []
          return [{
            id: 'copySimplifiedPath', label: t('copy'), failureLabel: t('copyFailed'),
            async run() {
              const resolved = resolveWorkspacePath(directoryOf(sessionId), path)
              const options = { ...getOptions(), preserveProjectRoot: target === 'directory' }
              await navigator.clipboard.writeText(formatPath(resolved, projectOf(sessionId), getHome(), options))
              child.contextMenus.notify(t('copied'), true)
            },
          }]
        },
        observe: () => [config.simplifyPaths, config.copySimplifiedPath],
      }), 'simplify-path: path clipboard menu')
    }
  })
}

/** 「简化文件路径」在启动图中时沿用其显示和复制行为，避免两个观察者反复改写同一文本。 */
export function apply(ctx, config) {
  ctx.effect(() => ctx.locale.register(name, dictionaries))
  const legacy = window.__DSH_BOOT__?.entries?.some(entry => entry.id === 'dsh-simplify-path')
  if (!legacy) installPathLabels(ctx, config)
  installFolders(ctx, config)
  installApplications(ctx)
  installHtmlImages(ctx)
  ctx.inject(['configForms'], child => {
    const form = child.configForms.get(name)
    child.slots.inject('plugins.bundle.config', () => child.slots.register({
      name: 'plugins.bundle.config', key: name, locale: name,
      inject: () => ({
        legacy, hooks: { preferences: form },
        setPreference: (field, value) => form.set(field, value),
      }),
    }, Preferences))
  })
}
