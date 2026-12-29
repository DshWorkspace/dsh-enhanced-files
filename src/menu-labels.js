import { name } from './preferences.js'

export const checkIcon = { key: name + '.check' }

export const menuLabels = {
  zh: {
    runFile: '运行',
    openTerminalHere: '在此处打开终端', terminalUnavailable: '底栏终端不可用，请检查连接。',
    duplicateTab: '复制标签页', splitTab: '在另一分栏打开', newTab: '在新标签打开',
    copyAs: '复制为', copyHome: '主目录相对路径（~）', copyName: '名称', copyRelative: '项目相对路径',
    copyWindows: 'Windows 路径', copyWsl: 'WSL 路径',
    searchHere: '在此目录搜索', collapseAll: '折叠全部',
  },
  en: {
    runFile: 'Run',
    openTerminalHere: 'Open terminal here', terminalUnavailable: 'Global terminal unavailable. Check your connection.',
    duplicateTab: 'Duplicate tab', splitTab: 'Open in another pane', newTab: 'Open in new tab',
    copyAs: 'Copy as', copyHome: 'Home-relative path (~)', copyName: 'Name', copyRelative: 'Project-relative path',
    copyWindows: 'Windows path', copyWsl: 'WSL path',
    searchHere: 'Search in this folder', collapseAll: 'Collapse all',
  },
}
