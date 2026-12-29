import { useSyncExternalStore } from 'react'
import { Button, IconLayersOutlineRegular, MenuItemButton, Tooltip } from '@deepseek-ai/dsh-client-ui-primitives'
import { localDirectory } from './quick-records.js'
import { name } from './preferences.js'
import { QuickPanel } from './quick-panel.jsx'

/** 会话标题栏与开始页共用一个面板，收起右栏时也能直接查找。 */
export function installQuickEntry(ctx, access, t) {
  const id = 'enhancedFiles.quickAccess'
  const label = () => t('quickAccess')
  const open = () => access.show()
  const available = () => access.getSnapshot().enabled &&
    !!localDirectory(ctx.sessions.list.getSnapshot(), ctx.sidebarRight.mounted.getSnapshot())
  const subscribe = listener => {
    const stops = [access, ctx.sessions.list, ctx.sidebarRight.mounted].map(source => source.subscribe(listener))
    return () => stops.forEach(stop => stop())
  }
  const register = (slot, component) => ctx.slots.inject(slot, () =>
    ctx.slots.register({ name: slot, id, locale: name }, component))
  register('conversation.session.header.utilities', function Launcher({ useProjection }) {
    const remote = useProjection('workingDirectoryHost')
    if (!useSyncExternalStore(subscribe, available) || remote?.id) return null
    return <Tooltip label={label()} side="bottom" delayMs={500}>
      <Button size="sm" aria-label={label()} data-quick-launch="" onClick={open}>
        <IconLayersOutlineRegular size={18} />
      </Button>
    </Tooltip>
  })
  register('sidebar.right.tab.guide.actions', function GuideAction({ onDismiss }) {
    if (!useSyncExternalStore(subscribe, available)) return null
    return <MenuItemButton onSelect={() => { onDismiss(); access.show() }}>{label()}</MenuItemButton>
  })
  register('shell.overlay', () => <QuickPanel access={access} ctx={ctx} t={t} />)
  ctx.inject(['shortcuts'], scope => scope.effect(() => scope.shortcuts.register({
    id, label, aliases: ['快速访问', 'quick access'], defaults: {}, regions: ['page', 'editable'], modals: [],
    resolve: () => available() ? { status: 'handled', run: open } : { status: 'pass' },
  })))
  ctx.inject(['searchEverywhere'], scope => scope.effect(() => scope.searchEverywhere.register({
    id,
    actions: () => available()
      ? [{ id, label: label(), terms: ['quick access', '快速访问'], run: open }] : [],
  })))
}
