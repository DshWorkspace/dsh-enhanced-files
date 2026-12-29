import { Fragment, useCallback, useLayoutEffect, useRef, useState } from 'react'
import {
  IconChevronLeftOutlineRegular, IconChevronRightOutlineRegular, IconChevronUpOutlineRegular,
  IconEditOutlineRegular, IconFolderOpenOutlineRegular, IconRightUpOutlineRegular, Tooltip,
} from '@deepseek-ai/dsh-client-ui-primitives'
import css from '@deepseek-ai/dsh-client-ui-sidebar-files/src/client/FilesBody.module.css'
import { fileAddressFor } from '@deepseek-ai/dsh-util-workspace-path'
import { historyMenu, useFolderShortcuts } from './history-controls.js'
import { folderSteps } from './path.js'
import { AddressEditor, Subfolders } from './address-editor.jsx'
import { folderStepTarget, middleClick } from './path-menu.js'
import './folder-navigation.css'

function Tool({ action, t, icon: Icon, ...props }) {
  const label = t(action)
  return <Tooltip label={label} side="bottom" delayMs={500}>
    <button type={action === 'jump' ? 'submit' : 'button'} className={css.tool} data-folder-action={action}
      aria-label={label} {...props}><Icon /></button>
  </Tooltip>
}

/** 树和搜索结果共用原生行尾插槽，保留目录行本身的展开与收起。 */
export function folderAccessory(enter, links, t, rowProps) {
  return function EnterFolder({ entry }) {
    if (entry.meta?.kind !== 'directory' && !links?.has(entry.path)) return null
    // 跨根目录链接的名称不可展开，行尾按钮也提供相同的菜单和中键操作。
    return <Tool action="enter" t={t} icon={IconRightUpOutlineRegular} {...rowProps(entry.path)}
      onClick={() => enter(entry.path)} />
  }
}

export function FolderTools({ history, change, enter, t, edit, menu, files, info }) {
  const { project, entries, index } = history
  const { root } = entries[index]
  const parent = folderSteps(root).at(-2)?.path
  const up = parent ? () => enter(parent, root) : undefined
  useFolderShortcuts(files, info, edit, up)
  return <div data-folder-nav="">
    <Tool t={t} action="back" icon={IconChevronLeftOutlineRegular} disabled={!index}
      {...historyMenu(menu, history, change, -1)} />
    <Tool t={t} action="forward" icon={IconChevronRightOutlineRegular} disabled={index + 1 === entries.length}
      {...historyMenu(menu, history, change, 1)} />
    <Tool t={t} action="up" icon={IconChevronUpOutlineRegular} disabled={!parent} onClick={up} />
    <Tool t={t} action="project" icon={IconFolderOpenOutlineRegular} disabled={!project || project === root}
      onClick={() => enter(project)} />
    <Tool t={t} action="address" icon={IconEditOutlineRegular} onClick={edit} />
  </div>
}

/** 直接锚定 DSH 原生 PathLabel，保留它的裁剪、简化显示和右键菜单。
 * 跳转只取所属标签的原始路径，绝不反推被缩写的标题。
 */
export function PathNavigation({ path, file, enter, t, home, children, tab, sessionId, menu,
  project, access, showHidden, openBackground, mouse, activeMenu }) {
  const host = useRef(null)
  const popup = useRef(null)
  const [editing, setEditing] = useState(false)
  const [branch, setBranch] = useState()
  const steps = folderSteps(path)
  if (file) steps.pop()
  const current = steps.at(-1)?.path
  const dismiss = useCallback(() => {
    popup.current?.hidePopover()
    setEditing(false)
    setBranch()
  }, [])

  useLayoutEffect(() => {
    const anchor = host.current.querySelector(file ? '[data-textpreview-path]' : '[data-path-label][data-files-path]')
    const panel = popup.current
    if (!anchor || !panel) return
    let timer
    const close = () => {
      clearTimeout(timer)
      dismiss()
    }
    const place = () => {
      if (!panel.matches(':popover-open')) return
      const box = anchor.getBoundingClientRect()
      const left = Math.max(8, Math.min(box.left, window.innerWidth - panel.offsetWidth - 8))
      panel.style.left = left + 'px'
      panel.style.top = (box.bottom + panel.offsetHeight <= window.innerHeight
        ? box.bottom : Math.max(0, box.top - panel.offsetHeight)) + 'px'
    }
    // 手动 popover 位于浏览器顶层。原生右键也会聚焦路径，菜单消失前不能重新弹出。
    const show = () => {
      if (activeMenu.getSnapshot()) return
      clearTimeout(timer)
      panel.showPopover()
      place()
    }
    const click = event => {
      // PathLabel 的内层文字只占真实内容宽度，右侧空白属于外层锚点。
      if (!file && event.target === anchor) setEditing(true)
      else show()
    }
    const leave = () => {
      clearTimeout(timer)
      timer = setTimeout(() => {
        if (!panel.matches(':hover, :focus-within') && !anchor.matches(':hover, :focus-visible')) close()
      }, 180)
    }
    const outside = event => {
      if (!panel.contains(event.target) && !anchor.contains(event.target)) close()
    }
    const key = event => {
      if (event.isComposing) return
      if (event.key === 'Escape' && panel.matches(':popover-open')) {
        if (panel.contains(event.target) && event.target.matches('input[aria-expanded="true"]')) return
        event.preventDefault()
        event.stopPropagation()
        const branchButton = panel.querySelector('[data-folder-children][aria-expanded="true"]')
        if (branchButton) {
          branchButton.focus()
          setBranch()
          return
        }
        anchor.focus()
        close()
      } else if (event.target === anchor && ['Enter', ' ', 'ArrowDown'].includes(event.key)) {
        event.preventDefault()
        show()
        panel.querySelector('button, input')?.focus()
      }
    }
    anchor.tabIndex = 0
    anchor.setAttribute('role', 'button')
    const events = [
      [anchor, 'pointerenter', show], [anchor, 'focus', show], [anchor, 'click', click],
      [anchor, 'pointerleave', leave], [anchor, 'blur', leave],
      [panel, 'pointerleave', leave], [panel, 'focusout', leave],
      [document, 'pointerdown', outside], [document, 'keydown', key],
      [window, 'resize', close],
    ]
    const unsubscribe = activeMenu.subscribe(() => {
      if (activeMenu.getSnapshot() && panel.matches(':popover-open')) close()
    })
    const observer = new ResizeObserver(place)
    observer.observe(panel)
    for (const [element, type, handler] of events) element.addEventListener(type, handler, true)
    if (editing) {
      show()
      panel.querySelector('input').select()
    }
    return () => {
      clearTimeout(timer)
      unsubscribe()
      observer.disconnect()
      for (const [element, type, handler] of events) element.removeEventListener(type, handler, true)
      anchor.removeAttribute('tabindex')
      anchor.removeAttribute('role')
      panel.hidePopover()
    }
  }, [path, file, editing, current, dismiss, activeMenu])

  const go = (target, kind, line) => {
    dismiss()
    if (kind === 'file') {
      tab.actions.openResource(fileAddressFor(sessionId, current, target), { params: line ? { line } : undefined })
    } else enter(target)
  }
  function stepProps(target) {
    const props = menu.getTriggerProps(folderStepTarget(sessionId, target, go))
    return { ...props, ...middleClick(() => openBackground(target, 'directory')) }
  }
  return <div ref={host} {...mouse} data-folder-host={file ? 'preview' : 'page'}>
    {children(() => setEditing(true))}
    {current && <div popover="manual" ref={popup} data-folder-popup="">
      {editing ? <AddressEditor current={current} project={project} home={home} t={t} go={go}
        access={access} showHidden={showHidden}>
        <Tool action="jump" icon={IconChevronRightOutlineRegular} t={t} />
      </AddressEditor> : <>
        <nav aria-label={t('jump')}>
          {steps.map((step, index) => <Fragment key={step.path}>
            <button type="button" data-folder-step={step.path} {...stepProps(step.path)}
              onClick={() => go(step.path)}>{step.name}</button>
            {index + 1 < steps.length && <button type="button" aria-label={t('subfolders') + ' ' + step.path}
              data-folder-children={step.path} aria-expanded={branch === step.path}
              onClick={() => setBranch(branch === step.path ? undefined : step.path)}>›</button>}
          </Fragment>)}
        </nav>
        {branch && <Subfolders path={branch} showHidden={showHidden} stepProps={stepProps} go={go} t={t} />}
      </>}
    </div>}
  </div>
}
