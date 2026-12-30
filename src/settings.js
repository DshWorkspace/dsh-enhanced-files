import { viewLabels } from './view-labels.js'
import { multiselectLabels } from './multiselect-labels.js'
import { historyLabels } from './history-labels.js'
import { tabLabels } from './tab-labels.js'
import { addressLabels } from './address-labels.js'
import { quickLabels } from './quick-labels.js'
import { menuLabels } from './menu-labels.js'
import { Input, SegmentedControl, Switch } from '@deepseek-ai/dsh-client-ui-primitives'
import { createElement as h, useId, useState } from 'react'
import { defaults, defaultStarGap, pathPreferences } from './preferences.js'

import row from '@deepseek-ai/dsh-client-ui-theme/src/client/FontSizeRow.module.css'

export const dictionaries = {
  zh: {
    workspaceRoot: '工作区根目录', workspaceChild: '下级目录中有 {count} 个工作区', workspaceChildren: '下级目录中有 {count} 个工作区',
    directoryPicker: '增强目录选择器', pickerAddress: '输入目录路径', pickerProjects: '已有项目',
    pickerHere: '选择此目录', pickerSelect: '选择「{name}」', pickerPath: '选择此路径',
    pickerParent: '选择', pickerTarget: '当前将选择', pickerCount: '{count} 个目录', pickerHint: '单击左侧目录查看内容',
    pickerNoSiblings: '无法显示同级目录',
    ...viewLabels.zh, ...multiselectLabels.zh,
    temporaryPreview: '临时预览标签页', temporaryHint: '临时预览，双击保留', keepPreview: '保留预览标签',
    ...historyLabels.zh, ...tabLabels.zh, ...addressLabels.zh, ...quickLabels.zh, ...menuLabels.zh,
    favorites: '收藏夹', recent: '最近访问', history: '浏览历史',
    starGap: '收藏星标间距',
    anchorMissing: '未找到文档中的锚点',
    back: '后退', forward: '前进', up: '上一级', project: '回到项目', enter: '进入此目录', drillDown: '深入',
    searchFailed: '搜索未完成，请缩小搜索范围后重试。',
    simplifyPaths: '简化路径', openFolder: '打开文件夹', denied: '无法读取该目录，请检查目录是否存在及主机访问权限。',
    legacy: '路径显示和主目录相对路径的复制开关由「简化文件路径」管理。如需在这里设置，请停用「简化文件路径」并刷新页面。',
    convertWslPaths: '转换 WSL 盘符路径',
    windowsBackslashes: 'Windows 盘符使用反斜杠',
    copySimplifiedPath: '允许复制主目录相对路径（~）',
    fileMode: '文件操作模式', auto: '自动', local: '本机', remote: '远程',
    localMode: '优先在主机桌面打开文件。仅保存在当前浏览器。',
    remoteMode: '优先在当前设备预览和下载。仅保存在当前浏览器。',
    installPlugin: '作为插件安装',
    installFailed: '无法打开插件安装，请检查连接和安装权限。',
    saveFailed: '无法保存文件增强设置',
  },
  en: {
    workspaceRoot: 'Workspace root', workspaceChild: '{count} workspace below this folder', workspaceChildren: '{count} workspaces below this folder',
    directoryPicker: 'Enhanced directory picker', pickerAddress: 'Enter a folder path', pickerProjects: 'Projects',
    pickerHere: 'Select this folder', pickerSelect: 'Select “{name}”', pickerPath: 'Select this path',
    pickerParent: 'Select', pickerTarget: 'Selecting', pickerCount: 'Folders: {count}', pickerHint: 'Click a folder on the left to see its contents',
    pickerNoSiblings: 'Sibling folders unavailable',
    ...viewLabels.en, ...multiselectLabels.en,
    temporaryPreview: 'Temporary preview tabs', temporaryHint: 'Temporary preview, double-click to keep', keepPreview: 'Keep preview tab',
    ...historyLabels.en, ...tabLabels.en, ...addressLabels.en, ...quickLabels.en, ...menuLabels.en,
    favorites: 'Favorites', recent: 'Recent', history: 'Browsing history',
    starGap: 'Favorite star spacing',
    anchorMissing: 'Anchor not found in this document',
    back: 'Back', forward: 'Forward', up: 'Up one level', project: 'Back to project', enter: 'Enter folder', drillDown: 'Drill down',
    searchFailed: 'Search failed. Try a smaller folder.',
    simplifyPaths: 'Simplify paths', openFolder: 'Open folder', denied: 'Cannot read the folder. Check its location and host permissions.',
    legacy: 'Simplify paths controls path display and the home-relative copy option. To use these settings, disable Simplify paths and refresh the page.',
    convertWslPaths: 'Convert WSL drive paths',
    windowsBackslashes: 'Use backslashes in Windows drive paths',
    copySimplifiedPath: 'Allow copying home-relative paths (~)',
    fileMode: 'File action mode', auto: 'Auto', local: 'Local', remote: 'Remote',
    localMode: 'Open files on the host desktop. Saved in this browser only.',
    remoteMode: 'Prefer preview and download on this device. Saved in this browser only.',
    installPlugin: 'Install as plugin',
    installFailed: 'Could not open the plugin installer. Check the connection and installation permissions.',
    saveFailed: 'Could not save Enhanced Files settings',
  },
}

export function Preferences({ t, usePreferences, setPreference, legacy, useFileMode, useRemoteMode, setFileMode }) {
  const id = useId()
  const mode = useFileMode(value => value === 'local' || value === 'remote' ? value : 'auto')
  const remote = useRemoteMode(value => value)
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
  const gap = snapshot.value?.starGap ?? defaultStarGap
  // 旧插件和简化路径开关都会改变末行，保存失败提示不属于设置项。
  const switches = Object.entries(defaults).filter(([field]) =>
    !(field in pathPreferences) || (!legacy && (field === 'simplifyPaths' || snapshot.value?.simplifyPaths !== false)))
  return h('div', null,
    h('div', { className: row.row + ' ' + row.stacked },
      h('div', { className: row.rowText },
        h('span', { className: row.title }, t('fileMode')),
        h('span', { className: row.desc, role: 'tabpanel', id: id + '-' + mode + '-panel',
          'aria-labelledby': id + '-' + mode }, t(remote ? 'remoteMode' : 'localMode'))),
      h(SegmentedControl, {
        id, label: t('fileMode'), value: mode, onChange: setFileMode,
        options: ['auto', 'local', 'remote'].map(value => ({ value, label: t(value) })),
      })),
    h('label', { className: row.row },
      h('span', { className: row.rowText }, h('span', { className: row.title }, t('starGap'))),
      h('span', { className: row.control },
        h(Input, {
          key: gap, type: 'number', min: 0, step: 1, defaultValue: gap, disabled,
          'aria-label': t('starGap'), style: { width: '6ch' },
          // 提交完整数字，避免键入第二位前自动保存导致控件失焦。
          onKeyDown: event => {
            if (event.key === 'Enter') event.currentTarget.blur()
          },
          onBlur: ({ currentTarget: field }) => {
            const value = field.valueAsNumber
            field.value = String(gap)
            if (Number.isSafeInteger(value) && value >= 0 && value !== gap) void change('starGap', value)
          },
        }),
        h('span', { className: row.unit }, 'px'))),
    legacy && h('p', null, t('legacy')),
    switches.map(([field, initial], index) => {
      const label = t(field)
      const style = index === switches.length - 1 ? { borderBottom: 0 } : undefined
      return h('label', { key: field, className: row.row, style },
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
