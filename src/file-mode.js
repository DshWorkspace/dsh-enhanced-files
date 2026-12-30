import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { isMobileDevice } from '@deepseek-ai/dsh-client-ui-primitives'
import { name } from './preferences.js'

const key = name + '.file-action-mode'

/** 偏好属于访问设备。非回环地址也可能指向本机，不能用它或工作区的 hostId 推断客户端位置。 */
export function installFileMode(ctx) {
  const preference = createSnapshotStore('auto', { persist: { name: key } })
  let mobile = false
  const enabled = () => {
    const mode = preference.getSnapshot()
    return mode === 'remote' || (mode !== 'local' && (mobile || isMobileDevice()))
  }
  const remote = createSnapshotStore(enabled())
  const update = () => remote.set(enabled())
  ctx.effect(() => preference.subscribe(update))
  // 手机服务可以晚于文件增强加载，停用时立即恢复浏览器本身的判断。
  ctx.inject(['mobileFiles'], scope => scope.effect(() => {
    mobile = true
    update()
    return () => { mobile = false; update() }
  }))
  ctx.effect(() => {
    function sync(event) {
      if (event.key !== key && event.key !== null) return
      const value = localStorage.getItem(key)
      preference.set(value === '"local"' ? 'local' : value === '"remote"' ? 'remote' : 'auto')
    }
    window.addEventListener('storage', sync)
    return () => window.removeEventListener('storage', sync)
  })
  return { preference, remote }
}
