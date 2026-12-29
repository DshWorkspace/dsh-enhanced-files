import { useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { visitRoot } from './folder-history.js'

function visible(row, filter, hidden) {
  return (hidden || !row.hidden) && row.name.toLowerCase().includes(filter.toLowerCase())
}

/** 弹窗只保留一层目录内容。每个历史位置单独保存选择、过滤和滚动，返回时重新向 Host 列目录。 */
export function usePickerNavigation(workspace, visibility, onPicked, busy) {
  const hidden = useSyncExternalStore(visibility.subscribe, visibility.getSnapshot)
  const [history, setHistory] = useState({ entries: [], index: -1 })
  const [level, setLevel] = useState()
  const [filter, setFilter] = useState('')
  const [selection, setSelection] = useState()
  const [focus, setFocus] = useState()
  const [error, setError] = useState()
  const [loading, setLoading] = useState(false)
  const [mode, setMode] = useState('browse')
  const list = useRef(null)
  const pending = useRef(null)
  const savedScroll = useRef(0)
  const focusList = useRef(false)
  const rows = level?.entries.filter(row => visible(row, filter, hidden)) ?? []
  const selected = rows.find(row => row.path === selection)
  const active = rows.findIndex(row => row.path === focus)

  // 隐藏设置可能由其他窗口改变，重新显示条目时不能恢复已经失效的选择。
  useLayoutEffect(() => {
    if (selection && !selected) setSelection(undefined)
    if (focus && active < 0) setFocus(undefined)
  }, [selection, selected, focus, active])

  function reset() {
    pending.current?.abort()
    pending.current = null
    setLoading(false)
    setError(undefined)
  }

  function select(path) {
    reset()
    setSelection(path)
    setFocus(path)
    list.current.focus({ preventScroll: true })
  }

  function land(next, index, created) {
    let updated = history
    if (level) {
      const position = { ...history.entries[history.index], filter, selection, focus, scroll: list.current.scrollTop }
      updated = { ...history, entries: history.entries.with(history.index, position) }
    }
    const up = index === undefined && next.path === level?.crumbs.at(-2)?.path
    const previous = up && updated.entries.slice(0, history.index).findLast(entry => entry.root === next.path)
    if (index !== undefined) updated = { ...updated, index }
    else updated = visitRoot(updated, next.path)
    const saved = updated.entries[updated.index]
    savedScroll.current = previous?.scroll ?? saved.scroll ?? 0
    focusList.current = true
    setHistory(updated)
    setFilter(saved.filter ?? '')
    setSelection(created ?? saved.selection)
    setFocus(created ?? (up ? level.path : saved.focus))
    setLevel(next)
    setMode('browse')
  }

  useLayoutEffect(() => {
    if (level) list.current.scrollTop = savedScroll.current
  }, [level])
  useLayoutEffect(() => {
    if (mode === 'browse' && focusList.current) list.current.focus({ preventScroll: true })
    focusList.current = false
  }, [mode, level])
  useLayoutEffect(() => {
    if (active >= 0) list.current.children[active]?.scrollIntoView({ block: 'nearest' })
  }, [level, active])

  /** 只有最后一次读取可以改变显示位置或提交。创建不可撤销，刷新失败后保留原列表并提示。 */
  async function load(path, { index, confirm, create } = {}) {
    if (busy || ((confirm || create) && pending.current)) return
    reset()
    const request = new AbortController()
    const { signal } = request
    pending.current = request
    setLoading(true)
    try {
      const created = create && await workspace.createDirectory(path, create)
      if (signal.aborted) return
      if (created) setMode('browse')
      const next = await workspace.listDirectory(path, signal)
      if (signal.aborted) return
      if (confirm) onPicked(next.path)
      else if (created && !next.entries.some(row => row.path === created && visible(row, filter, hidden))) {
        // 新目录可能被过滤、隐藏或超出本层条数上限。此时直接进入，不能让确认按钮误指父目录。
        const child = await workspace.listDirectory(created, signal)
        if (!signal.aborted) land(child)
      } else land(next, index, created)
    } catch (reason) {
      if (!signal.aborted) setError(reason?.rpcError?.message ?? reason?.message ?? String(reason))
    } finally {
      if (!signal.aborted) {
        pending.current = null
        setLoading(false)
      }
    }
  }

  useLayoutEffect(() => {
    void load()
    return () => pending.current?.abort()
  }, [])

  // 主动取消时归还列表焦点，改点过滤框等控件时服从它们自己的聚焦行为。
  function browse(restoreFocus = true) {
    reset()
    focusList.current = restoreFocus
    setMode('browse')
    if (!level) void load()
  }

  function change(move) {
    const { index } = move(history)
    if (index !== history.index) void load(history.entries[index].root, { index })
  }

  return {
    list, rows, active, selected, select, level, filter, history, change,
    setFilter(text) {
      if (level) reset()
      setFilter(text)
    },
    mode, setMode, loading, error, reset, browse, load,
    confirm() {
      if (busy || loading || !level) return
      if (selected) void load(selected.path, { confirm: true })
      else onPicked(level.path)
    },
  }
}
