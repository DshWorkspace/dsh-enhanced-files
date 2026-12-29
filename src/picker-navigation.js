import { useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { visitRoot } from './folder-history.js'
import { targetKey } from './quick-records.js'

const key = path => targetKey({ kind: 'directory', path })
// 和 DSH 原生目录选择器一致。短请求保留当前画面，操作权限仍从请求发出时就锁定。
const slowScanDelay = 300

function parentPath(level) {
  if (level && key(level.path) !== key(level.home)) return level.crumbs.at(-2)?.path
}

// 同级列表必须确实包含当前位置。保留 Host 的原始拼写，避免 Windows 大小写导致高亮丢失。
function parentWithCurrent(parent, level) {
  const path = parentPath(level)
  if (!path || !parent || key(parent.path) !== key(path)) return
  const current = key(level.path)
  const row = parent.entries.find(entry => key(entry.path) === current)
  if (row) return { ...parent, current: row }
}

/** 只保留眼前两层。历史记录保存两栏的位置和焦点，重新访问时从 Host 读取目标目录。 */
export function usePickerNavigation(workspace, visibility, onPicked, busy) {
  const hidden = useSyncExternalStore(visibility.subscribe, visibility.getSnapshot)
  const [history, setHistory] = useState({ entries: [], index: -1 })
  const [level, setLevel] = useState()
  const [parent, setParent] = useState()
  const [filter, setFilter] = useState('')
  const [cursor, setCursor] = useState({})
  const [error, setError] = useState()
  const [scan, setScan] = useState('idle')
  const loading = scan !== 'idle'
  const ancestor = parentPath(level)
  const [mode, setMode] = useState('browse')
  const list = useRef(null)
  const parentList = useRef(null)
  const pending = useRef(null)
  const landing = useRef({})
  const focused = useRef('current')
  const restoreFocus = useRef(false)
  const rows = useMemo(() => {
    const query = filter.toLowerCase()
    return level?.entries.filter(row => (hidden || !row.hidden) && row.name.toLowerCase().includes(query)) ?? []
  }, [level, filter, hidden])
  const siblings = useMemo(() => parent?.entries.filter(row =>
    hidden || !row.hidden || row === parent.current) ?? [], [parent, hidden])

  // 先按真实祖先固定两栏，再补读左栏。undefined 表示尚未读到，null 表示没有可用的同级列表。
  useLayoutEffect(() => {
    if (!ancestor || parent !== undefined) return
    const request = new AbortController()
    workspace.listDirectory(ancestor, request.signal).then(result => {
      if (!request.signal.aborted) setParent(parentWithCurrent(result, level) ?? null)
    }, () => {
      if (!request.signal.aborted) setParent(null)
    })
    return () => request.abort()
  }, [level, ancestor, parent, workspace])

  function reset() {
    landing.current.waitForParent = false
    pending.current?.abort()
    pending.current = null
    setScan('idle')
    setError(undefined)
  }

  // 键盘焦点和当前目录相互独立。上下移动不触发读取，也不改变确认目标。
  function point(side, path) {
    landing.current.waitForParent = false
    setCursor(current => ({ ...current, [side]: path }))
    const element = side === 'parent' ? parentList.current : list.current
    element.focus({ preventScroll: true })
  }

  function land(next, index) {
    let updated = history
    if (level) {
      const position = {
        root: level.path, filter, cursor, side: focused.current,
        scroll: list.current.scrollTop, parentScroll: parentList.current?.scrollTop,
      }
      updated = { ...history, entries: history.entries.with(history.index, position) }
    }
    const saved = index === undefined ? undefined : updated.entries[index]
    const up = !saved && next.path === level?.crumbs.at(-2)?.path
    const nextParent = parentWithCurrent(level, next) ?? parentWithCurrent(parent, next)
    const down = nextParent && nextParent.path === level?.path
    landing.current = {
      scroll: saved?.scroll ?? (up ? parentList.current?.scrollTop : 0),
      parentScroll: saved?.parentScroll ?? (down ? list.current.scrollTop : nextParent && parentList.current?.scrollTop),
      revealParent: saved?.parentScroll === undefined,
      waitForParent: saved?.side === 'parent' && !nextParent,
    }
    focused.current = saved?.side ?? 'current'
    restoreFocus.current = true
    setHistory(saved ? { ...updated, index } : visitRoot(updated, next.path))
    setFilter(saved?.filter ?? '')
    setCursor(saved?.cursor ?? { current: up ? level.path : undefined })
    setParent(nextParent)
    setLevel(next)
    setMode('browse')
  }

  useLayoutEffect(() => {
    if (level) list.current.scrollTop = landing.current.scroll ?? 0
  }, [level])
  useLayoutEffect(() => {
    if (!parentList.current) return
    const { parentScroll, revealParent, waitForParent } = landing.current
    parentList.current.scrollTop = parentScroll ?? 0
    if (revealParent) parentList.current.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' })
    // 后退时左栏可能还在读取。仅在焦点仍临时停在当前列表时恢复，不能抢走新的输入。
    if (waitForParent && document.activeElement === list.current) parentList.current.focus({ preventScroll: true })
  }, [parent])
  useLayoutEffect(() => {
    if (mode !== 'browse' || !restoreFocus.current) return
    const element = focused.current === 'parent' && parentList.current ? parentList.current : list.current
    element.focus({ preventScroll: true })
    restoreFocus.current = false
  }, [mode, level])

  /** 按最后一次导航请求提交整组位置。创建只写入一次，成功后直接读取新目录。 */
  async function load(path, { index, confirm, create } = {}) {
    if (busy || ((confirm || create) && pending.current)) return
    reset()
    const request = new AbortController()
    const { signal } = request
    pending.current = request
    setScan('pending')
    const timer = setTimeout(() => {
      if (!signal.aborted) setScan('slow')
    }, slowScanDelay)
    try {
      if (create) {
        path = await workspace.createDirectory(path, create)
        if (signal.aborted) return
        setMode('browse')
      }
      const next = await workspace.listDirectory(path, signal)
      if (signal.aborted) return
      if (confirm) onPicked(next.path)
      else land(next, index)
    } catch (reason) {
      if (!signal.aborted) setError(reason?.rpcError?.message ?? reason?.message ?? String(reason))
    } finally {
      clearTimeout(timer)
      if (!signal.aborted) {
        pending.current = null
        setScan('idle')
      }
    }
  }

  useLayoutEffect(() => {
    void load()
    return () => pending.current?.abort()
  }, [])

  // 主动取消时归还列表焦点，改点过滤框等控件时服从它们自己的聚焦行为。
  function browse(refocus = true) {
    reset()
    restoreFocus.current = refocus
    setMode('browse')
    if (!level) void load()
  }

  function change(move) {
    const { index } = move(history)
    if (index !== history.index) void load(history.entries[index].root, { index })
  }

  return {
    level, list, rows, ancestor, parent, parentList, siblings, cursor, focused, point, filter, history, change,
    setFilter(text) {
      if (level) reset()
      setCursor(current => ({ ...current, current: undefined }))
      setFilter(text)
    },
    mode, setMode, loading, slow: scan === 'slow', error, reset, browse, load,
    confirm() {
      if (!busy && !loading && level) onPicked(level.path)
    },
  }
}
