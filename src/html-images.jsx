import { useCallback, useEffect, useState } from 'react'
import { createReadHtmlRelative } from '@deepseek-ai/dsh-client-ui-sidebar-documentpreview/src/client/html/read-relative.ts'
import { hostFileOf } from '@deepseek-ai/dsh-client-ui-sidebar-documentpreview/src/client/rpc.ts'
import { selectSessionDirectory } from '@deepseek-ai/dsh-api-session-controller/client/directories'
import { pathPartsOf, relativeDirectoryUnder, relativePathUnder, resolveWorkspacePath } from '@deepseek-ai/dsh-util-workspace-path'
import { StateDot } from '@deepseek-ai/dsh-client-ui-primitives'
import { inlineImages } from './local-images.js'
import { adaptPreview } from './preview-slots.js'

/** 两种模式共享同一份预处理字节。原生组件继续负责净化、脚本和样式表、沙箱与 Blob 生命周期。 */
export function installHtmlImages(ctx) {
  adaptPreview(ctx, 'sidebar.right.tab.document', '@deepseek-ai/dsh-client-ui-sidebar-documentpreview/html', Native =>
    function HtmlWithImages(props) {
      const { content, resourceAddress, addResource, setResources, readRelated } = props
      const { tab } = props.useTabInfo()
      const file = hostFileOf(resourceAddress)
      const cwd = props.useSessions(list => selectSessionDirectory(list, file.sessionId))
      const path = resolveWorkspacePath(cwd, file.path)
      const data = content.kind === 'bytes' ? content.data : undefined
      const [prepared, setPrepared] = useState()
      useEffect(() => {
        if (!data) return
        const controller = new AbortController()
        const signal = AbortSignal.any([controller.signal, tab.signal])
        const dependencies = new Set()
        const relative = cwd && relativeDirectoryUnder(cwd, path)
        const root = relative ? cwd : pathPartsOf(path).directory
        const depth = relative ? relative.split('/').length - 1 : 0
        // Host 返回解析后的绝对路径。避免中间目录的链接让页面脚本取得范围外图片的字节。
        const read = createReadHtmlRelative(async (...args) => {
          const result = await readRelated(...args)
          if (result.ok && relativePathUnder(root, result.value.absolutePath.replaceAll('\\', '/')) === undefined) {
            throw new Error('Image outside preview root')
          }
          return result
        }, resourceAddress, signal, address => {
          dependencies.add(address)
          addResource(address)
        })
        void inlineImages(data, read, signal, depth).catch(() => data).then(bytes => {
          if (!signal.aborted) setPrepared({ data, resourceAddress, bytes, dependencies })
        })
        return () => controller.abort()
      }, [data, cwd, path, tab.signal, resourceAddress, addResource, readRelated])
      // 原生静态页清空脚本依赖、交互页重建脚本依赖时，保留本次读取的图片以便刷新。
      const keepImages = useCallback(addresses => {
        setResources([...new Set([...addresses, ...prepared.dependencies])])
      }, [setResources, prepared])
      if (!data) return <Native {...props} />
      if (prepared?.data !== data || prepared.resourceAddress !== resourceAddress) return <StateDot state="ongoing" size={28} />
      return <Native {...props} content={{ ...content, data: prepared.bytes }} setResources={keepImages} />
    })
}
