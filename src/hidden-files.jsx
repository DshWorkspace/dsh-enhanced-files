import { useSyncExternalStore } from 'react'
import { IconEyeOffOutlineRegular, IconEyeOutlineRegular, Tooltip } from '@deepseek-ai/dsh-client-ui-primitives'
import css from '@deepseek-ai/dsh-client-ui-sidebar-files/src/client/FilesBody.module.css'
import { name } from './preferences.js'
import './hidden-files.css'

const actions = 'sidebar.right.tab.files.actions'
const navigatorSlot = 'sidebar.files.navigator'

/** 文件页和外部目录共用标题栏按钮，沿用原生文件导航的图标、快捷提示和按下状态。 */
export function HiddenToggle({ visibility, t, children, ...props }) {
  const shown = useSyncExternalStore(visibility.subscribe, visibility.getSnapshot)
  const label = t('search.showHidden')
  return <Tooltip label={label} side="bottom" delayMs={500}>
    <button type="button" className={css.tool} data-files-show-hidden="" aria-label={label} {...props}
      aria-pressed={shown} onClick={() => visibility.set(!shown)}>
      {shown ? <IconEyeOutlineRegular /> : <IconEyeOffOutlineRegular />}{children}
    </button>
  </Tooltip>
}

// 原生搜索控制器与导航组件直接订阅同一工作区对象。保留对象身份，让正在进行的搜索
// 也能收到全局变化，由 DSH 取消旧请求、重查并更新结果数量和空结果提示。
export function shareVisibility(source, visibility) {
  const { getSnapshot, subscribe } = source
  let original
  let snapshot
  const read = () => {
    const local = getSnapshot()
    const showHidden = visibility.getSnapshot()
    if (original !== local || snapshot?.showHidden !== showHidden) {
      original = local
      snapshot = { ...local, showHidden }
    }
    return snapshot
  }
  const follow = listener => {
    const stopLocal = subscribe(listener)
    const stopGlobal = visibility.subscribe(listener)
    return () => { stopLocal(); stopGlobal() }
  }
  source.getSnapshot = read
  source.subscribe = follow
  return {
    getSnapshot,
    restore() {
      if (source.getSnapshot === read) source.getSnapshot = getSnapshot
      if (source.subscribe === follow) source.subscribe = subscribe
    },
  }
}

// 一个工作区的偏好会被多会话、多面板复用。仅在导航工厂存活期间接入一次。
function bindNavigator(entry, visibility) {
  const original = entry.inject
  const sources = new Map()
  function inject(...args) {
    const face = original(...args)
    const sourceOf = face.keyedHooks.searchPreferences
    function searchPreferences(cwd) {
      const source = sourceOf(cwd)
      if (!sources.has(source)) sources.set(source, shareVisibility(source, visibility))
      return source
    }
    return {
      ...face,
      keyedHooks: { ...face.keyedHooks, searchPreferences },
      setSearchPreferences(cwd, { showHidden, ...local }) {
        if (showHidden !== undefined) visibility.set(showHidden)
        if (!Object.keys(local).length) return
        // DSH 写入排除规则时会合并当前快照，显式保留原工作区的隐藏项选择。
        const saved = sources.get(searchPreferences(cwd)).getSnapshot()
        face.setSearchPreferences(cwd, { ...local, showHidden: saved.showHidden })
      },
    }
  }
  entry.inject = inject
  return () => {
    if (entry.inject === inject) entry.inject = original
    for (const source of sources.values()) source.restore()
    sources.clear()
  }
}

// 所有入口读取同一行配置。设置页被停用时仍然能查看文件。
export function installHiddenFiles(ctx, t, showHidden) {
  const translate = ctx.locale.bind(name)
  const visibility = {
    getSnapshot: () => showHidden.get(),
    subscribe: listener => showHidden.subscribe(listener),
    async set(value) {
      try {
        if (await ctx.get('configForms')?.get(name).set('showHidden', value)) return
      } catch {}
      ctx.contextMenus.notify(translate('saveFailed'), false)
    },
  }
  // DSH 先注册导航工厂，随后声明文件页的操作区。两个改动都随操作区一同启停。
  ctx.slots.inject(actions, function* () {
    yield bindNavigator(ctx.slots.hostFace().factoryOf(navigatorSlot), visibility)
    yield ctx.slots.register({ name: actions, id: name, order: -10 },
      () => <HiddenToggle visibility={visibility} t={t} />)
  })

  return visibility
}
