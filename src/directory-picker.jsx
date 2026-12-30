import { useLayoutEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import {
  Button, IconFolderOpenRegular, IconPlusOutlineRegular, Modal, PathLabel, observeComposition,
} from '@deepseek-ai/dsh-client-ui-primitives'
import css from '@deepseek-ai/dsh-client-ui-directory-picker-browse/src/client/DirectoryBrowser.module.css'
import { historyMouse } from './history-controls.js'
import { HiddenToggle } from './hidden-files.jsx'
import { usePickerNavigation } from './picker-navigation.js'
import { PickerColumn } from './picker-column.jsx'
import { PickerToolbar } from './picker-toolbar.jsx'
import { useFolderLabel } from './workspace-label.jsx'
import './directory-picker.css'

const modal = 'enhancedFiles.directoryPicker'

/** 仅在 DSH 的目录选择流程打开时挂载。工作区保存、创建会话及相关错误仍由入口处理。 */
export function DirectoryPicker({ ctx, access, visibility, t, browser, busy, onPicked, onCancel, useRemoteAccess }) {
  const canCreate = useRemoteAccess('directoryPicker/createDirectory')
  const nav = usePickerNavigation(ctx.uiWorkspace, visibility, onPicked, busy)
  const folderLabel = useFolderLabel(access.projects, t)
  const { level, mode, ancestor, list, history, loading, slow } = nav
  const [name, setName] = useState('')
  const address = useRef(null)
  const filter = useRef(null)
  const composition = useRef(null)
  const editing = mode === 'edit'
  const creating = mode === 'create'

  function edit() {
    // DSH 在原始按键事件中决定是否消费斜杠。同步挂载输入框，聚焦成功才阻止默认输入。
    flushSync(() => {
      nav.reset()
      nav.setMode('edit')
    })
    return address.current.focus()
  }

  useLayoutEffect(() => {
    composition.current = observeComposition(document)
    return () => composition.current.dispose()
  }, [])
  useLayoutEffect(() => {
    if (busy || mode !== 'browse') return
    return ctx.shortcuts.observeFixedInput(input => {
      if (input.type !== 'keydown') return
      const { gesture: key, context } = input
      if (key.code !== 'Slash' || key.shift || key.control || key.alt || key.meta || key.repeat ||
          key.composing || key.defaultPrevented || context.modal !== modal ||
          context.region !== 'page' || context.target?.isContentEditable) return
      if (edit()) input.consume()
    })
  }, [ctx, busy, mode])

  function create() {
    if (canCreate && name.trim()) void nav.load(level.path, { create: name })
  }
  function confirm() {
    if (creating) create()
    else if (editing) address.current.confirm()
    else nav.confirm()
  }
  function keydown(event) {
    // 菜单用 Portal 挂在对话框外，按键仍会沿 React 组件树冒泡。
    if (!event.currentTarget.contains(event.target) || event.defaultPrevented || busy) return
    const { key, target } = event
    if (key === 'Enter' && (event.ctrlKey || (creating && target.matches('input')))) {
      if (!event.repeat) confirm()
    } else if (mode !== 'browse' || event.ctrlKey || event.altKey || event.metaKey) return
    else if (target === filter.current) {
      if (key === 'Escape') {
        nav.setFilter('')
        list.current.focus()
      } else if (key === 'ArrowDown') nav.point('current', nav.rows[0]?.path)
      else return
    } else if (!target.matches('[data-picker-list]')) return
    else if (key.length === 1 && key !== '/' && event.code !== 'Slash') {
      filter.current.focus()
      nav.setFilter(nav.filter + key)
    } else return
    event.preventDefault()
    event.stopPropagation()
  }

  if (!folderLabel) return null
  const label = creating ? browser('browser.create') : editing ? t('pickerPath')
    : ancestor
      ? t('pickerSelect', { name: level.crumbs.at(-1).name }) : t('pickerHere')
  // Esc 可能落在 Modal 卡片上。交给宿主统一处理，逐层退出编辑或新建，最后才关闭选择器。
  const cancel = () => {
    if (busy || (creating && loading)) return
    if (mode === 'browse') onCancel()
    else nav.browse()
  }
  return <Modal open headless className={css.dialog} title={browser('browser.title')} onClose={cancel} shortcutModal={modal}>
    <div data-directory-picker="" data-picker-path={level?.path} onKeyDown={keydown} inert={busy}
      data-picker-pending={level && !creating && loading && !slow ? '' : undefined}
      onClickCapture={event => {
        // 在目标处理点击前撤销旧路径请求。候选、确认和取消仍由编辑器处理。
        const { target } = event
        if (!editing || !event.currentTarget.contains(target) ||
            target.closest('[data-picker-address], [data-picker-confirm], [data-picker-cancel]')) return
        const control = target.closest('button, [data-picker-search], [data-picker-row]')
        // 空白点击只取消编辑，不再让下面的列表清除原选择。
        if (!control) event.stopPropagation()
        nav.browse(!control)
      }}
      onKeyDownCapture={event => {
        // 选词的 Enter 可能在 compositionend 之后才到达。让地址框和弹窗共享同一次判定。
        if (composition.current.guards(event.nativeEvent)) event.stopPropagation()
      }}
      {...(mode === 'browse' && historyMouse(history, nav.change))}>
      <PickerToolbar {...{ nav, access, ctx, t, browser, visibility, address, edit, filter }} />
      <div className={css.content} data-picker-content="">
        <div className={css.millerRow} data-picker-columns="">
          {ancestor && <>
            <PickerColumn side="parent" {...{ nav, t, browser, folderLabel }} />
            <span className={css.divider} />
          </>}
          <PickerColumn side="current" {...{ nav, t, browser, folderLabel }}>
            {creating && <label data-picker-new="">
              <span className={css.createIn} title={level.path}>{browser('browser.createIn', { name: level.path })}</span>
              <input autoFocus data-picker-name="" className={css.createInput} aria-label={browser('browser.folderName')}
                autoComplete="off" value={name} readOnly={loading} placeholder={browser('browser.untitledFolder')}
                onChange={event => { nav.reset(); setName(event.target.value) }} />
            </label>}
          </PickerColumn>
          {!ancestor && <>
            <span className={css.divider} />
            <div data-picker-placeholder="">
              <IconFolderOpenRegular size={26} />
              {t('pickerHint')}
            </div>
          </>}
        </div>
        {slow && <span role="status" className={css.status + ' ' + css.loadingFloat}>{browser('browser.loading')}</span>}
        {nav.error && <span className={css.error} role="alert">{nav.error}</span>}
      </div>
      {level && mode === 'browse' && <div data-picker-target={level.path}>
        <span>{t('pickerTarget')}</span>
        <PathLabel path={level.path} />
      </div>}
      <footer className={css.footerBar}>
        {!creating && <>
          {canCreate && <Button variant="outline" data-picker-create="" aria-label={browser('browser.newFolder')}
            icon={<IconPlusOutlineRegular size={14} />}
            disabled={!level || loading} onClick={() => {
              nav.reset()
              setName('')
              nav.setMode('create')
            }}><span>{browser('browser.newFolder')}</span></Button>}
          <HiddenToggle visibility={visibility} t={ctx.locale.bind('sidebarFiles')} data-picker-action="hidden">
            <span>{browser('browser.showHidden')}</span>
          </HiddenToggle>
        </>}
        <span className={css.footerGap} />
        <Button variant="outline" data-picker-cancel="" disabled={creating && loading}
          onClick={cancel}>{browser('browser.cancel')}</Button>
        <Button variant="primary" data-picker-confirm="" disabled={loading || (!editing && !level) ||
          (creating && (!canCreate || !name.trim()))} onClick={confirm}><span>{label}</span></Button>
      </footer>
    </div>
  </Modal>
}
