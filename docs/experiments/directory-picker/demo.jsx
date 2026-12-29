import { useLayoutEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives/src/client/Button.tsx'
import { ICON_ARTWORK } from '@deepseek-ai/dsh-client-ui-primitives/src/client/icons/artwork.ts'
import css from '@deepseek-ai/dsh-client-ui-directory-picker-browse/src/client/DirectoryBrowser.module.css'
import { usePickerNavigation } from '../../../src/picker-navigation.js'
import { directory, display, home, tasks, workspace } from './folders.js'
import './demo.css'

const variants = {
  A: ['行尾选择', '单击目录名进入，点行尾的「选择」直接确认。'],
  B: ['行首单选', '单击目录名进入，点行首圆圈选中，再按底部按钮确认。'],
  C: ['Miller 双栏', '单击目录查看下一级。点左栏标题旁的「选择」选回父目录，或在底部确认当前目录。'],
}
const visibility = { subscribe: () => () => {}, getSnapshot: () => false }

// 图标只取自随构建锁定的 DSH 图库，离线打开也无需加载宿主的 SVG 资源。
function Icon({ name, size = 16 }) {
  return <span aria-hidden="true" className="glyph" style={{ width: size, height: size }}
    dangerouslySetInnerHTML={{ __html: ICON_ARTWORK[name].svg(1.2) }} />
}

function Tool({ name, label, ...props }) {
  return <Button size="sm" title={label} aria-label={label} {...props}><Icon name={name} /></Button>
}

function Row({ row, mode, chosen, nav, check }) {
  return <div className={css.row + (chosen ? ' ' + css.rowSelected : '')} data-chosen={chosen}>
    {mode === 'B' && <button className="radio" data-radio={row.name} aria-label={'选中 ' + row.name}
      aria-pressed={chosen} onClick={() => check(chosen ? undefined : row)}><span /></button>}
    <button className="enter" data-enter={row.name} title={row.name} onClick={() => row !== nav.parent?.current && nav.load(row.path)}>
      <Icon name={chosen ? 'folder-open' : 'folder-close'} size={17} />
      <span className={css.rowName}>{row.name}</span>
      {mode !== 'A' && <Icon name="chevron-right-outline" size={13} />}
    </button>
    {mode === 'A' && <button className="pick" data-direct={row.name}
      onClick={() => nav.load(row.path, { confirm: true })}>选择</button>}
  </div>
}

/** 三个原型共用正式插件的目录读取、导航历史和选择状态。只有双栏额外显示上一级目录。 */
function Picker({ mode, task, score, reset, next }) {
  const [attempt, setAttempt] = useState(null)
  const [count, setCount] = useState(0)
  const [visited, setVisited] = useState(false)
  const [checked, check] = useState()
  const nav = usePickerNavigation(workspace, visibility, choose, !!attempt)
  const { level, history } = nav
  const target = checked ?? level
  const parent = directory(level?.crumbs.at(-2)?.path)
  const miller = mode === 'C'
  const left = miller && nav.parent
  const clicks = useRef(0)

  useLayoutEffect(() => {
    check(undefined)
    if (task?.via && level?.path === task.via) setVisited(true)
  }, [level, task])

  function choose(path) {
    const success = !task || (path === task.target && (!task.via || visited))
    setAttempt({ path, success })
    if (success && task) score(clicks.current)
  }

  function travel(delta) {
    nav.change(current => ({ ...current, index: current.index + delta }))
  }

  const rows = <section className="level">
    {level && <div className="column-title"><b>{level.name}</b><small>{nav.rows.length} 个目录</small></div>}
    <div className={css.column} ref={nav.list} tabIndex={-1}>
      {nav.rows.map(row => <Row key={row.path} {...{ row, mode, nav, check }} chosen={row === checked} />)}
      {!nav.rows.length && <p className="empty">没有子目录</p>}
    </div>
  </section>

  return <section className="picker">
    <div className="heading">
      <h2>选择文件夹</h2>
      <Button data-reset="" size="sm" onClick={reset} icon={<Icon name="refresh-outline" size={14} />}>重新开始</Button>
    </div>
    <div className="sandbox" inert={!!attempt} onClickCapture={event => {
      // 只统计目录选择器里的操作，切换方案、任务和重新开始不计入。
      if (event.target.closest('button')) setCount(++clicks.current)
    }}>
      <div className="navigation">
        <Tool name="chevron-left-outline" label="后退" disabled={history.index <= 0} onClick={() => travel(-1)} />
        <Tool name="chevron-right-outline" label="前进" disabled={history.index + 1 >= history.entries.length} onClick={() => travel(1)} />
        <Tool name="chevron-up-outline" label="上一级" disabled={!parent} onClick={() => nav.load(parent.path)} />
        <nav className={css.crumbBar} aria-label="当前位置" data-location={level && display(level.path)}>
          {level?.crumbs.slice(Math.max(0, level.crumbs.findIndex(item => item.path === home))).map(({ path, name }, i) =>
            <span key={path}>
              {i > 0 && <Icon name="chevron-right-outline" size={12} />}
              <button className={css.crumb} title={path} onClick={() => nav.load(path)}>{path === home ? '~' : name}</button>
            </span>)}
        </nav>
      </div>
      <div className="pane">
        {left && <section className="level">
          <div className="column-title">
            <b>{parent.name}</b>
            <button className="pick" data-parent="" title={'选择 ' + display(parent.path)}
              onClick={() => nav.load(parent.path, { confirm: true })}>选择</button>
          </div>
          <div className={css.column} ref={nav.parentList}>
            {nav.siblings.map(row => <Row key={row.path} {...{ row, mode, nav }} chosen={row === left.current} />)}
          </div>
        </section>}
        {rows}
        {miller && !left && <section className="level placeholder"><Icon name="folder-open-outline" size={27} />
          <span>单击左侧目录查看内容</span></section>}
      </div>
      <footer>
        <div><small>当前将选择</small><div className="path">{target && display(target.path)}</div></div>
        <Button variant="primary" data-confirm="" disabled={!level || nav.loading}
          onClick={() => checked ? nav.load(checked.path, { confirm: true }) : nav.confirm()}>
          <span>{checked || left ? '选择「' + target.name + '」' : '选择此目录'}</span>
        </Button>
      </footer>
    </div>
    {attempt && <div role="status" className="receipt" data-success={attempt.success}>
      <span>{!task ? '已选择' : attempt.success ? '选对了' : '未选中目标'} · {count} 次操作</span>
      <strong data-result={display(attempt.path)}>{display(attempt.path)}</strong>
      {task && <p>{attempt.success ? '已记录本次操作次数。' : task.via && !visited ? '请先打开 Arena 看看里面的目录。' :
        '这次的目标是 ' + display(task.target)}</p>}
      <div>
        <Button variant="outline" onClick={reset}>再试一次</Button>
        <Button variant="primary" onClick={next}>换个方案</Button>
      </div>
    </div>}
  </section>
}

function App() {
  const [mode, setMode] = useState('A')
  const [task, setTask] = useState(0)
  const [round, setRound] = useState(0)
  const [scores, save] = useState({})
  const reset = () => setRound(value => value + 1)
  const ids = Object.keys(variants)
  function begin(index) {
    setTask(index)
    reset()
    if (window.matchMedia('(max-width: 850px)').matches) window.scrollTo(0, 0)
  }
  return <main>
    <header><span className="logo"><Icon name="folder-open-outline" size={22} /></span>
      <h1>目录选择器</h1><span className="subtitle">交互对比</span>
      <small>仅使用示例目录，不会修改工作区</small>
    </header>
    <div className="modes" role="group" aria-label="切换交互方式">
      {ids.map(id => <button key={id} data-mode={id} aria-pressed={mode === id} onClick={() => setMode(id)}>
        <b>{id}</b>{variants[id][0]}
      </button>)}
    </div>
    <p className="hint">{variants[mode][1]}</p>
    <div className="layout">
      <Picker key={[mode, task, round].join('-')} mode={mode} task={tasks[task]} reset={reset}
        next={() => setMode(ids[(ids.indexOf(mode) + 1) % ids.length])}
        score={value => save({ ...scores, [task + mode]: value })} />
      <aside>
        <div className="task-title">
          <h2>选一个任务试试</h2>
          <button data-free="" aria-pressed={task === null} onClick={() => begin(null)}>自由试用</button>
        </div>
        {tasks.map(({ title, target }, index) => <button key={index} data-task={index} aria-pressed={index === task}
          onClick={() => begin(index)}>
          <span className="number">{index + 1}</span>
          <span>{title}<span className="path">{display(target)}</span></span>
        </button>)}
        {task !== null && <div className="record">
          <h3>本任务上次成功的操作次数</h3>
          <div>{ids.map(id => <span key={id}>{id}<b data-score={id}>{scores[task + id] ?? '—'}</b></span>)}</div>
        </div>}
      </aside>
    </div>
  </main>
}

createRoot(document.getElementById('root')).render(<App />)
