import { useLayoutEffect, useRef, useState } from 'react'
import {
  IconChevronLeftOutlineRegular, IconChevronRightOutlineRegular, IconChevronUpOutlineRegular,
  IconEditOutlineRegular, IconFolderOpenOutlineRegular, IconRightUpOutlineRegular, Tooltip,
} from '@deepseek-ai/dsh-client-ui-primitives'
import css from '@deepseek-ai/dsh-client-ui-sidebar-files/src/client/FilesBody.module.css'
import { folderInput, folderSteps } from './path.js'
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

export function FolderTools({ history, change, enter, t, edit }) {
  const { project, entries, index } = history
  const { root } = entries[index]
  const parent = folderSteps(root).at(-2)?.path
  return <div data-folder-nav="">
    <Tool t={t} action="back" icon={IconChevronLeftOutlineRegular} disabled={!index}
      onClick={() => change({ ...history, index: index - 1 })} />
    <Tool t={t} action="forward" icon={IconChevronRightOutlineRegular} disabled={index + 1 === entries.length}
      onClick={() => change({ ...history, index: index + 1 })} />
    <Tool t={t} action="up" icon={IconChevronUpOutlineRegular} disabled={!parent} onClick={() => enter(parent, root)} />
    <Tool t={t} action="project" icon={IconFolderOpenOutlineRegular} disabled={!project || project === root}
      onClick={() => enter(project)} />
    <Tool t={t} action="address" icon={IconEditOutlineRegular} onClick={edit} />
  </div>
}

/** 直接锚定 DSH 原生 PathLabel，保留它的裁剪、简化显示和右键菜单。
 * 跳转只取所属标签的原始路径，绝不反推被缩写的标题。
 */
export function PathNavigation({ path, file, enter, t, home, children }) {
  const host = useRef(null)
  const popup = useRef(null)
  const [editing, setEditing] = useState(false)
  const steps = folderSteps(path)
  if (file) steps.pop()
  const current = steps.at(-1)?.path

  useLayoutEffect(() => {
    const anchor = host.current.querySelector(file ? '[data-textpreview-path]' : '[data-path-label][data-files-path]')
    const panel = popup.current
    if (!anchor || !panel) return
    let timer
    const close = () => {
      clearTimeout(timer)
      panel.hidePopover()
      setEditing(false)
    }
    const show = () => {
      clearTimeout(timer)
      panel.showPopover()
      const box = anchor.getBoundingClientRect()
      const left = Math.max(8, Math.min(box.left, window.innerWidth - panel.offsetWidth - 8))
      panel.style.left = left + 'px'
      panel.style.top = (box.bottom + panel.offsetHeight <= window.innerHeight
        ? box.bottom : Math.max(0, box.top - panel.offsetHeight)) + 'px'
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
      if (event.key === 'Escape' && panel.matches(':popover-open')) {
        event.preventDefault()
        event.stopPropagation()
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
      [anchor, 'pointerenter', show], [anchor, 'focus', show], [anchor, 'click', show],
      [anchor, 'pointerleave', leave], [anchor, 'blur', leave],
      [panel, 'pointerleave', leave], [panel, 'focusout', leave],
      [document, 'pointerdown', outside], [document, 'keydown', key],
      [window, 'resize', close],
    ]
    for (const [element, type, handler] of events) element.addEventListener(type, handler, true)
    if (editing) {
      show()
      panel.querySelector('input').select()
    }
    return () => {
      clearTimeout(timer)
      for (const [element, type, handler] of events) element.removeEventListener(type, handler, true)
      anchor.removeAttribute('tabindex')
      anchor.removeAttribute('role')
      panel.hidePopover()
    }
  }, [path, file, editing, current])

  const go = target => {
    if (!target) return
    popup.current.hidePopover()
    setEditing(false)
    enter(target)
  }
  return <div ref={host} data-folder-host={file ? 'preview' : 'page'}>
    {children(() => setEditing(true))}
    {current && <div popover="manual" ref={popup} data-folder-popup="">
      {editing ? <form onSubmit={event => {
        event.preventDefault()
        go(folderInput(event.currentTarget.elements.path.value, current, home))
      }}>
        <input name="path" defaultValue={current} autoComplete="off" spellCheck="false" aria-label={t('address')} />
        <Tool action="jump" icon={IconChevronRightOutlineRegular} t={t} />
      </form> : <nav aria-label={t('jump')}>
        {steps.map(step => <button type="button" key={step.path} data-folder-step={step.path}
          onClick={() => go(step.path)}>{step.name}</button>)}
      </nav>}
    </div>}
  </div>
}
