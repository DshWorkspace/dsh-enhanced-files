import { createHash } from 'node:crypto'
import { hostname, userInfo } from 'node:os'

/** 只在所有者路由返回本机存储分区标识。无稳定账号信息时仍可在内存中浏览。 */
export function ownerIdentity(ctx) {
  try {
    const { username, homedir, uid } = userInfo()
    const host = hostname()
    if (host && username && homedir) {
      return createHash('sha256').update(JSON.stringify([host, username, uid, homedir, ctx.get('profileContext')?.dir])).digest('hex')
    }
  } catch {}
  return null
}
