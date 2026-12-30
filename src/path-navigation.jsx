import { Fragment, useCallback, useLayoutEffect, useRef, useState } from 'react'
import { IconChevronRightOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import css from '@deepseek-ai/dsh-client-ui-sidebar-files/src/client/FilesBody.module.css'
import { fileAddressFor } from '@deepseek-ai/dsh-util-workspace-path'
import { folderSteps } from './path.js'
import { AddressEditor, Subfolders } from './address-editor.jsx'
import { HistoryList } from './history-list.jsx'
import { folderStepTarget, middleClick } from './path-menu.js'
import { installCompactPath } from './compact-path.js'
import './compact-path.css'

/** 原生 PathLabel 负责显示和右键操作。编辑、历史与逐级跳转共用一个浮层和真实路径。 */
export function PathNavigation({ path, file, enter, t, home, children, tab, sessionId, menu,
  project, access, showHidden, openBackground, mouse, activeMenu, history, change, style }) {
  const host = useRef(null)
  const popup = useRef(null)
  const pathLabel = useRef(null)
  const [mode, setMode] = useState(null)
  const [branch, setBranch] = useState()
  const steps = folderSteps(path)
  if (file) steps.pop()
  const current = steps.at(-1)?.path
  const show = useCallback(next => {
    setBranch()
    setMode(next)
  }, [])
  const dismiss = useCallback(() => show(null), [show])

  useLayoutEffect(() => {
    const anchor = host.current.querySelector(file ? '[data-textpreview-path]' : '[data-path-label][data-files-path]')
    if (!anchor || !popup.current) return
    pathLabel.current = anchor
    const compact = installCompactPath(anchor)
    // 两种路径简化实现都依赖外层 title。让文字层阻止继承，悬停时只显示可操作的目录。
    const text = anchor.firstElementChild
    text.setAttribute('title', '')
    // DSH 关闭右键菜单会将焦点还给标题。焦点本身不表示用户要求展开面包屑。
    let timer
    const cancel = () => clearTimeout(timer)
    const reveal = () => {
      if (!activeMenu.getSnapshot() && anchor.matches(':hover')) setMode(previous => previous ?? 'crumbs')
    }
    const hover = event => {
      if (event.pointerType !== 'mouse' || activeMenu.getSnapshot()) return
      // 仅目录页需要留出鼠标快速移向第二排工具的时间。
      if (file) reveal()
      else timer = setTimeout(reveal, 80)
    }
    const click = () => show(file ? 'crumbs' : 'edit')
    const key = event => {
      cancel()
      if (event.isComposing || !['Enter', ' ', 'ArrowDown'].includes(event.key)) return
      event.preventDefault()
      if (!file && event.key === 'ArrowDown') show('history')
      else if (!file && event.key === 'Enter') show('edit')
      else {
        show('crumbs')
        popup.current.querySelector('[data-folder-step]')?.focus()
      }
    }
    anchor.tabIndex = 0
    anchor.setAttribute('role', 'button')
    if (!file) anchor.dataset.folderAction = 'address'
    anchor.addEventListener('pointerenter', hover)
    anchor.addEventListener('pointerleave', cancel)
    anchor.addEventListener('pointerdown', cancel)
    anchor.addEventListener('click', click)
    anchor.addEventListener('keydown', key)
    return () => {
      cancel()
      compact()
      text.removeAttribute('title')
      anchor.removeEventListener('pointerenter', hover)
      anchor.removeEventListener('pointerleave', cancel)
      anchor.removeEventListener('pointerdown', cancel)
      anchor.removeEventListener('click', click)
      anchor.removeEventListener('keydown', key)
      anchor.removeAttribute('tabindex')
      anchor.removeAttribute('role')
      delete anchor.dataset.folderAction
      pathLabel.current = null
    }
  }, [path, file, activeMenu, show])

  useLayoutEffect(() => {
    const anchor = pathLabel.current
    const panel = popup.current
    if (!mode || !anchor || !panel || activeMenu.getSnapshot()) return
    const trigger = host.current.querySelector('[data-folder-action="history"]')
    let timer
    const close = () => {
      panel.hidePopover()
      dismiss()
    }
    const place = () => {
      const { left, top, bottom } = anchor.getBoundingClientRect()
      panel.style.left = Math.max(8, Math.min(left, window.innerWidth - panel.offsetWidth - 8)) + 'px'
      panel.style.top = (bottom + panel.offsetHeight <= window.innerHeight
        ? bottom : Math.max(0, top - panel.offsetHeight)) + 'px'
    }
    const leave = () => {
      if (mode !== 'crumbs') return
      clearTimeout(timer)
      timer = setTimeout(() => {
        if (!panel.matches(':hover, :focus-within') && !anchor.matches(':hover')) close()
      }, 180)
    }
    const outside = event => {
      if (!panel.contains(event.target) && !anchor.contains(event.target) && !trigger?.contains(event.target)) close()
    }
    const key = event => {
      if (event.key !== 'Escape' || event.isComposing || event.target.matches?.('input[aria-expanded="true"]')) return
      event.preventDefault()
      event.stopPropagation()
      const branchButton = panel.querySelector('[data-folder-children][aria-expanded="true"]')
      if (branchButton) {
        branchButton.focus()
        setBranch()
        return
      }
      close()
      const opener = mode === 'history' ? trigger : anchor
      opener?.focus({ preventScroll: true })
    }
    const listeners = [
      [anchor, 'pointerleave', leave], [panel, 'pointerleave', leave], [panel, 'focusout', leave],
      [document, 'pointerdown', outside], [document, 'focusin', outside],
      [document, 'keydown', key], [window, 'resize', close],
    ]
    const unsubscribe = activeMenu.subscribe(() => {
      if (activeMenu.getSnapshot()) close()
    })
    for (const [element, type, handler] of listeners) element.addEventListener(type, handler, true)
    panel.showPopover()
    place()
    const compact = installCompactPath(panel)
    const observer = new ResizeObserver(place)
    observer.observe(panel)
    if (mode === 'edit') panel.querySelector('input').select()
    if (mode === 'history') panel.querySelector('[data-history-current]')?.focus()
    if (mode === 'crumbs' && anchor.matches(':focus-visible')) panel.querySelector('[data-folder-step]')?.focus()
    return () => {
      clearTimeout(timer)
      compact()
      unsubscribe()
      observer.disconnect()
      for (const [element, type, handler] of listeners) element.removeEventListener(type, handler, true)
      panel.hidePopover()
    }
  }, [path, file, mode, activeMenu, dismiss])

  const go = (target, kind, line) => {
    dismiss()
    if (kind === 'file') {
      tab.actions.openResource(fileAddressFor(sessionId, current, target), { params: line ? { line } : undefined })
    } else enter(target)
  }
  function stepProps(target) {
    return { ...menu.getTriggerProps(folderStepTarget(sessionId, target, go)),
      ...middleClick(() => openBackground(target, 'directory')) }
  }
  return <div ref={host} {...mouse} style={style} data-folder-host={file ? 'preview' : 'page'}>
    {children(() => show('edit'), () => show(mode === 'history' ? null : 'history'), mode === 'history')}
    {current && <div popover="manual" ref={popup} data-folder-popup={mode ?? ''}>
      {mode === 'history' && <HistoryList {...{ history, change, access, t, go, dismiss, home }} />}
      {mode === 'edit' && <AddressEditor current={current} project={project} home={home} t={t} go={go}
        access={access} showHidden={showHidden}>
        <button type="submit" data-folder-action="jump" aria-label={t('jump')} className={css.tool}>
          <IconChevronRightOutlineRegular />
        </button>
      </AddressEditor>}
      {(mode === 'crumbs' || mode === 'edit') && <>
        <nav aria-label={t('jump')}>
          {steps.map(step => <Fragment key={step.path}>
            <button type="button" data-folder-step={step.path} {...stepProps(step.path)}
              onClick={() => go(step.path)}>{step.name}</button>
            <button type="button" aria-label={t('subfolders') + ' ' + step.path}
              data-folder-children={step.path} aria-expanded={branch === step.path}
              onClick={() => setBranch(branch === step.path ? undefined : step.path)}>›</button>
          </Fragment>)}
        </nav>
        {branch && <Subfolders path={branch} showHidden={showHidden} stepProps={stepProps} go={go} t={t} />}
      </>}
    </div>}
  </div>
}
