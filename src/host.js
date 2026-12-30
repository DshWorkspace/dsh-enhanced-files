import { directoryRoute } from './directories.js'
import { vscodeRoute } from './vscode-wsl.js'
import z from '@deepseek-ai/schemastery'
import { defaults, defaultStarGap } from './preferences.js'

/** 由 DSH 保存并同步给各个 Web 客户端。 */
export const Config = z.object({
  ...Object.fromEntries(Object.entries({ ...defaults, showHidden: false }).map(([key, value]) => [
    key, z.boolean().default(value).volatile(),
  ])),
  starGap: z.natural().default(defaultStarGap).volatile(),
})

export function apply(ctx) {
  ctx.inject(['connection', 'workspaceFiles', 'fs', 'typert'], scope => {
    scope.effect(() => scope.connection.fetch.register(directoryRoute(scope)))
  })
  ctx.inject(['connection', 'desktopFiles'], scope => {
    scope.effect(() => scope.connection.fetch.register(vscodeRoute(scope)))
  })
}
