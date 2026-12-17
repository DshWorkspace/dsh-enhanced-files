import { useEffect, useSyncExternalStore } from 'react'
import { IconWarningOutlineRegular, Toast } from '@deepseek-ai/dsh-client-ui-primitives'
import { InstallDialog, toastHoldMs } from '@deepseek-ai/dsh-client-ui-plugin-manager/src/client/PluginManagerPage.tsx'
import { isInstallPending } from '@deepseek-ai/dsh-client-ui-plugin-manager/src/client/manager-store.ts'
import { noticeText } from '@deepseek-ai/dsh-client-ui-plugin-manager/src/client/presentation.ts'

/** 右键入口只接管向导的显示。切到插件页后，同一份任务由 DSH 原生页面继续显示。 */
export function FileInstaller({ active, usePanelInfo, ...props }) {
  const opened = useSyncExternalStore(active.subscribe, active.getSnapshot)
  const onPage = usePanelInfo(info => info.activePanelId === 'plugins')
  useEffect(() => {
    if (opened && onPage) active.set(false)
  }, [active, opened, onPage])
  return opened && !onPage ? <Wizard {...props} active={active} /> : null
}

function Wizard({ active, manager, usePluginManager, useDocumentPortal, t }) {
  const Portal = useDocumentPortal()
  const install = usePluginManager(state => state.install)
  const notice = usePluginManager(state => state.notice)
  // 启用失败或要求重启时，原生控制器会关掉向导，通过管理页的提示报告结果。
  // 刷新失败已有 DSH 全局提示。
  const text = notice && notice.kind !== 'refresh-failed' && noticeText(notice, t)
  useEffect(() => { manager.ensure() }, [manager])
  useEffect(() => {
    if (!install.open && !isInstallPending(install.phase) && !text) active.set(false)
  }, [active, install, text])
  return <>
    {text && <Toast key={notice.seq} text={text} icon={<IconWarningOutlineRegular />}
      holdMs={toastHoldMs(text)} onDone={manager.dismissNotice} />}
    <InstallDialog install={install} t={t} Portal={Portal}
      onClose={manager.closeInstall} onEditSpec={manager.editInstallSpec} onRun={manager.runInstall}
      onCancel={manager.cancelInstall} onReconcile={manager.reconcileInstall}
      onToggleDetails={manager.toggleInstallDetails} onEnableNow={manager.enableInstalled}
      onApproveBuilds={manager.approveBuildsAndRetry} onToggleRegistry={manager.toggleRegistryOptions}
      onChooseRegistry={manager.chooseRegistry} onChangeRegistry={manager.changeRegistry}
      onUseGithubMirror={manager.useGithubMirror} />
  </>
}
