import { name } from './preferences.js'

const onHost = new Set([
  'open-in-app.file/open', 'open-in-app.file/reveal', name + '.associations/open',
  'open-in-app.directory/reveal', name + '.browse/enter',
  'open-in-app.workspace/reveal', 'open-in-app.image/reveal',
])
const downloads = new Set(['file-actions.file/download', 'file-actions.image/download'])
const share = name + '.mobile/share'
const chat = new Set(['reference.file/addToChat', name + '.folder/addToChat'])

/** 标签继承的叶项会被 DSH 再加一层命名空间，分类时仍使用原资源的操作标识。 */
export function hostAction(item) {
  return item.hostApp || onHost.has(item.resourceAction ?? item.id)
}

export function deviceAction(item) {
  return downloads.has(item.id) || item.id === share
}

/** 仅重排展示层。原生菜单仍按完整 id 选择，权限、禁用状态及已捕获的目标不会随分组改变。 */
export function remoteMenu(items, t, unpreviewable) {
  const preview = []
  const download = []
  const sharing = []
  const references = []
  const copies = []
  const rest = []
  const host = []
  for (const item of items) {
    const id = item.resourceAction ?? item.id
    if (hostAction(item)) host.push(item)
    else if (id === 'open-in-app.openWith/openWith') {
      // 会话的「打开方式」已经是原生子菜单，保留其应用列表和快捷键。
      rest.push({ ...item, label: t('onHost') })
    } else if (id === 'open-in-app.file/sidebar' && !unpreviewable) {
      preview.push({ ...item, label: t('previewFile') })
    } else if (id === name + '.browse/sidebar' || id === name + '.enter/enter') preview.push(item)
    else if (downloads.has(id)) download.push({ ...item, label: t('downloadHere') })
    else if (id === share) sharing.push(item)
    else if (chat.has(id)) references.push(item)
    else if (id === name + '.paths/quickCopy' || id === name + '.paths/formats' ||
      (id.startsWith('open-in-app.') && id.endsWith('/copyPath'))) copies.push(item)
    else rest.push(item)
  }
  if (host.length) rest.push({
    id: name + '.host', label: t('onHost'), icon: { key: 'open-in-app.application' },
    children: host, disabled: host.every(action => action.disabled),
  })
  return [...preview, ...download, ...sharing, ...references, ...copies, ...rest]
}
