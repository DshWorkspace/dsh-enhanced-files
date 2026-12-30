import { useState } from 'react'
import mime from 'mime'
import { Button, IconDownloadOutlineRegular, Tooltip } from '@deepseek-ai/dsh-client-ui-primitives'
import { fileMediaUrl, workspaceTitleOf } from '@deepseek-ai/dsh-util-workspace-path'
import { name } from './preferences.js'

/** DSH 的菜单只导出选择回调。分享与预览下载共用原文件的授权读取，菜单准备期间不读正文。 */
function fileSource(ctx, sessionId, path) {
  const mediaType = mime.getType(path) ?? ''
  const method = ctx.typert.remotes.get('workspaceFiles/readBytes')
  const location = method.parameters.some(parameter => parameter.name === 'location') ? { path } : path
  return {
    name: workspaceTitleOf(path), mediaType, url: fileMediaUrl(document.baseURI, path) ?? path,
    async read(signal) {
      const result = await ctx.remote.workspaceFiles.readBytes(sessionId, location, {}, signal)
      if (!result.ok) throw new Error(result.error.message)
      return new Blob([new Uint8Array(result.value.data)], { type: mediaType })
    },
  }
}

/** 手机外壳通过可选服务接管分享。原生菜单选择时会中止准备信号，实际读取必须使用服务自己的信号。 */
export function installShare(ctx, remote, absolutePath) {
  const t = ctx.locale.bind(name)
  ctx.inject(['mobileFiles'], scope => scope.effect(() => scope.contextMenus.register({
    id: name + '.mobile', target: 'file', order: 210,
    async resolve(target, signal) {
      if (!remote.getSnapshot() || target.hostId !== undefined || !scope.mobileFiles.share) return []
      const path = await absolutePath(target, signal)
      if (!path) return []
      return [{
        id: 'share', label: t('shareFile'), failureLabel: t('shareFailed'),
        run: () => scope.mobileFiles.share(fileSource(scope, target.sessionId, path)),
      }]
    },
  })))
}

/** 标题和无法预览的空状态都由原生预览提供已解析的路径。保存、取消和下载目的地交给 DSH。 */
export function DeviceDownload({ ctx, sessionId, path, prominent, t }) {
  const [busy, setBusy] = useState(false)
  const actions = ctx.get('fileActions')
  if (!actions) return null
  const label = t('downloadHere')
  async function download() {
    setBusy(true)
    const native = ctx.locale.bind('fileActions')
    try {
      const result = await actions.save(fileSource(ctx, sessionId, path), 'download')
      if (result.status !== 'cancelled') {
        ctx.contextMenus.notify(native(result.status === 'requested' ? 'menu.downloadStarted' : 'menu.downloaded'), true)
      }
    } catch {
      ctx.contextMenus.notify(native('menu.saveFailed'), false)
    } finally {
      setBusy(false)
    }
  }
  const button = <Button variant={prominent ? 'primary' : 'toolbar'} size={prominent ? 'md' : 'sm'}
    data-device-download="" aria-label={label} disabled={busy} onClick={download} icon={<IconDownloadOutlineRegular />}>
    {prominent && label}
  </Button>
  return prominent ? button : <Tooltip label={label} side="bottom" portal>{button}</Tooltip>
}
