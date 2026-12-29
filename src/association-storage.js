import { parseNativeFileApplications } from '@deepseek-ai/dsh-native-command/types'
import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex } from '@noble/hashes/utils.js'
import { openDB } from 'idb'
import { name } from './preferences.js'

const database = name + '.associations'
const table = 'applications'

// 局域网 HTTP 页面没有 crypto.subtle。按路径区分关联时也不在索引中保存浏览过的文件名。
function digest(key) {
  return bytesToHex(sha256(new TextEncoder().encode(key)))
}

function decode(entry) {
  if (!Number.isFinite(entry?.until)) return
  try {
    return { apps: parseNativeFileApplications(entry.apps), until: entry.until }
  } catch {
    // 损坏的记录不影响同一 Host 下其他类型的打开方式。
  }
}

/** 复用已认证的桌面信息。站点由 IndexedDB 隔离，同站点下再区分服务路径、主机与桌面账号。 */
export async function associationStorage(info, home, signal) {
  if (!info?.available || !info.name || !info.fileManager || !home || signal.aborted) return
  const host = digest(JSON.stringify([new URL('api/present.host', document.baseURI).pathname, info.name, info.fileManager, home]))
  try {
    const db = await openDB(database, 1, {
      upgrade(db) {
        db.createObjectStore(table, { keyPath: ['host', 'key'] }).createIndex('expiry', ['host', 'until'])
      },
    })
    if (signal.aborted) return db.close()
    signal.addEventListener('abort', () => db.close(), { once: true })
    const range = IDBKeyRange.bound([host], [host, []])
    const entries = await db.getAllFromIndex(table, 'expiry', range)
    const answers = new Map()
    for (const entry of entries) {
      const value = decode(entry)
      if (value) answers.set(entry.key, value)
    }
    return {
      answers,
      key: digest,
      // 同站点的其他标签页可能已刷新。拿到锁后复查单条记录，避免再次启动系统查询。
      async synchronize(key, run) {
        const check = async () => {
          if (signal.aborted) return null
          const entry = await db.get(table, [host, key]).catch(() => undefined)
          return run(decode(entry))
        }
        // 普通 HTTP 下没有 Web Locks。连接切换时还在等锁的操作不会进入回调。
        if (!navigator.locks) return check()
        try {
          return await navigator.locks.request([database, host, key].join(':'), { signal }, check)
        } catch (error) {
          if (signal.aborted) return null
          if (error.name === 'SecurityError') return check()
          throw error
        }
      },
      async save(key, entry, capacity) {
        // 单条更新和容量回收在同一事务中完成，不用本页快照覆盖其他标签页的新结果。
        const tx = db.transaction(table, 'readwrite')
        const write = tx.store.put({ host, key, ...entry })
        const trim = tx.store.index('expiry').getAllKeys(range).then(keys =>
          Promise.all(keys.slice(0, -capacity).map(expired => tx.store.delete(expired))))
        await Promise.all([write, trim, tx.done])
      },
    }
  } catch {
    // 隐私模式或存储权限受限时，仍保留连接内缓存。
  }
}
