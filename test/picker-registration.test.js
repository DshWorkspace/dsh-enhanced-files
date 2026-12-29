import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { runInNewContext } from 'node:vm'
import { Context } from '@deepseek-ai/cordis'
import { registerPicker } from '../src/picker-registration.js'

test('系统选择窗口和未声明后端的页面均不接管', t => {
  t.after(() => { delete globalThis.__DSH_DIRECTORY_PICKER_BACKEND__ })
  registerPicker({})
  globalThis.__DSH_DIRECTORY_PICKER_BACKEND__ = { kind: 'native' }
  registerPicker({})
})

test('目录选择入口按权限、连接身份和开关启停，卸载后恢复原生组件', async t => {
  globalThis.__DSH_DIRECTORY_PICKER_BACKEND__ = { kind: 'browse' }
  t.after(() => { delete globalThis.__DSH_DIRECTORY_PICKER_BACKEND__ })

  // 使用 DSH 发布的插槽实现，检验增强和原生同时注册时真正渲染的组件。
  const script = new URL(import.meta.resolve('@deepseek-ai/dsh-client-ui-slots/client'))
  const { SlotCore } = runInNewContext(readFileSync(script, 'utf8'), {
    window: { __ModuleLoader__: { load: ({ factory }) => factory() } }, queueMicrotask,
  })
  const core = new SlotCore()
  const names = ['sidebar.workspaces', 'conversation.hero.workspace', 'workspace.picker', 'workspace.dialogs']
    .map(key => key + '.directoryFlow')
  const children = Object.fromEntries(names.map(name => [name, { kind: 'single', scope: 'root' }]))
  core.register({ name: 'root', children }, () => {})
  const native = () => {}
  const enhanced = () => {}
  for (const name of names) core.register({ name }, native)
  const check = expected => {
    for (const name of names) assert.equal(core.entriesOfSlot(name)[0].component, expected, name)
  }

  const host = new Context()
  const effect = callback => host.effect(callback)
  function source(value) {
    let notify
    return {
      get: () => value, getSnapshot: () => value,
      subscribe(listener) { notify = listener; return () => { notify = undefined } },
      set(next) { value = next; notify?.() },
    }
  }
  const config = source(true)
  const access = source({ enabled: false })
  let permission
  registerPicker({
    effect,
    slots: { inject: (_, setup) => effect(setup), register: core.register.bind(core) },
    remoteAccess: {
      whenAccess(action, setup) {
        assert.equal(action, 'directoryPicker/list')
        let dispose
        permission = allowed => {
          dispose?.()
          dispose = allowed ? effect(setup) : undefined
        }
        return () => { dispose?.(); permission = undefined }
      },
    },
  }, config, access, enhanced)

  assert.equal(permission, undefined)
  access.set({ enabled: true })
  check(native)
  permission(true)
  check(enhanced)
  access.set({ enabled: true })
  check(enhanced)
  permission(false)
  check(native)
  permission(true)
  config.set(false)
  check(native)
  config.set(true)
  permission(true)
  access.set({ enabled: false })
  check(native)
  access.set({ enabled: true })
  permission(true)
  check(enhanced)
  await host.fiber.dispose()
  config.set(false)
  config.set(true)
  check(native)
  assert.equal(permission, undefined)
})
