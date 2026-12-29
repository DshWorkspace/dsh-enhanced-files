import { viewLabels } from './view-labels.js'
import { multiselectLabels } from './multiselect-labels.js'
import { historyLabels } from './history-labels.js'
import { tabLabels } from './tab-labels.js'
import { addressLabels } from './address-labels.js'
import { quickLabels } from './quick-labels.js'
import { menuLabels } from './menu-labels.js'
import { Switch } from '@deepseek-ai/dsh-client-ui-primitives'
import { createElement as h, useState } from 'react'
import { defaults } from './preferences.js'

import row from '@deepseek-ai/dsh-client-ui-theme/src/client/FontSizeRow.module.css'

export const dictionaries = {
  zh: {
    ...viewLabels.zh, ...multiselectLabels.zh,
    temporaryPreview: '临时预览标签页', temporaryHint: '临时预览，双击保留', keepPreview: '保留预览标签',
    ...historyLabels.zh, ...tabLabels.zh, ...addressLabels.zh, ...quickLabels.zh, ...menuLabels.zh,
    favorites: '收藏夹', recent: '最近访问', history: '浏览历史',
    anchorMissing: '未找到文档中的锚点',
    back: '后退', forward: '前进', up: '上一级', project: '回到项目', enter: '进入此目录', drillDown: '深入',
    searchFailed: '搜索未完成，请缩小搜索范围后重试。',
    simplifyPaths: '简化路径', openFolder: '打开文件夹', denied: '无法读取该目录，请检查目录是否存在及主机访问权限。',
    legacy: '路径显示和复制由「简化文件路径」管理。如需在这里设置，请停用「简化文件路径」并刷新页面。',
    convertWslPaths: '转换 WSL 盘符路径',
    windowsBackslashes: 'Windows 盘符使用反斜杠',
    copySimplifiedPath: '允许复制简化路径',
    copy: '复制简化路径',
    copied: '已复制简化路径',
    copyFailed: '无法复制简化路径',
    refreshAssociations: '刷新打开方式',
    associationsRefreshed: '已刷新打开方式',
    refreshAssociationsFailed: '无法刷新打开方式',
    installPlugin: '作为插件安装',
    installFailed: '无法打开插件安装，请检查连接和安装权限。',
    saveFailed: '无法保存文件增强设置',
  },
  en: {
    ...viewLabels.en, ...multiselectLabels.en,
    temporaryPreview: 'Temporary preview tabs', temporaryHint: 'Temporary preview, double-click to keep', keepPreview: 'Keep preview tab',
    ...historyLabels.en, ...tabLabels.en, ...addressLabels.en, ...quickLabels.en, ...menuLabels.en,
    favorites: 'Favorites', recent: 'Recent', history: 'Browsing history',
    anchorMissing: 'Anchor not found in this document',
    back: 'Back', forward: 'Forward', up: 'Up one level', project: 'Back to project', enter: 'Enter folder', drillDown: 'Drill down',
    searchFailed: 'Search failed. Try a smaller folder.',
    simplifyPaths: 'Simplify paths', openFolder: 'Open folder', denied: 'Cannot read the folder. Check its location and host permissions.',
    legacy: 'Simplify paths controls how paths are displayed and copied. To use these settings, disable Simplify paths and refresh the page.',
    convertWslPaths: 'Convert WSL drive paths',
    windowsBackslashes: 'Use backslashes in Windows drive paths',
    copySimplifiedPath: 'Allow copying simplified paths',
    copy: 'Copy simplified path',
    copied: 'Simplified path copied',
    copyFailed: 'Could not copy simplified path',
    refreshAssociations: 'Refresh file associations',
    associationsRefreshed: 'File associations refreshed',
    refreshAssociationsFailed: 'Could not refresh file associations',
    installPlugin: 'Install as plugin',
    installFailed: 'Could not open the plugin installer. Check the connection and installation permissions.',
    saveFailed: 'Could not save Enhanced Files settings',
  },
}

export function Preferences({ t, usePreferences, setPreference, legacy }) {
  const snapshot = usePreferences(state => state)
  const [failed, setFailed] = useState(false)
  const [saving, setSaving] = useState(false)

  async function change(field, value) {
    setSaving(true)
    setFailed(false)
    try {
      setFailed(!await setPreference(field, value))
    } catch {
      setFailed(true)
    } finally {
      setSaving(false)
    }
  }

  const disabled = snapshot.status !== 'ready' || !snapshot.writable || saving
  return h('div', null,
    legacy && h('p', null, t('legacy')),
    Object.entries(defaults).map(([field, initial]) => {
      if (field !== 'temporaryPreview' && (legacy || (field !== 'simplifyPaths' && snapshot.value?.simplifyPaths === false))) return null
      const label = t(field)
      return h('label', { key: field, className: row.row },
        h('span', { className: row.rowText }, h('span', { className: row.title }, label)),
        h(Switch, {
          label, checked: snapshot.value?.[field] ?? initial, disabled,
          onChange: value => { void change(field, value) },
        }),
      )
    }),
    failed ? h('p', { role: 'alert' }, t('saveFailed')) : null,
  )
}
