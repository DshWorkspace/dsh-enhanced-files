export const name = 'dsh-enhanced-files'
export const endpoint = '/api/dsh-enhanced-files'
export const vscodeEndpoint = endpoint + '/vscode'
export const defaultStarGap = 12
export const pathPreferences = Object.freeze({
  simplifyPaths: true,
  convertWslPaths: true,
  windowsBackslashes: false,
  copySimplifiedPath: true,
})
export const defaults = Object.freeze({
  directoryPicker: true,
  temporaryPreview: false,
  ...pathPreferences,
})
