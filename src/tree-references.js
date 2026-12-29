import { formatFileMention } from '@deepseek-ai/dsh-file-reference/grammar'
import { workspaceTitleOf } from '@deepseek-ai/dsh-util-workspace-path'

// 目录补全使用未闭合的引号继续深入。已选定的目录需先加末尾斜杠，再按完整路径加引号。
function reference({ path, kind }) {
  const folder = kind === 'directory'
  const suffix = folder ? '/' : ''
  const mention = formatFileMention({ path: path.replace(/\/+$/, '') + suffix, kind: 'file' }, false)
  if (!mention) return
  return {
    source: 'reference', ref: mention, label: workspaceTitleOf(path) + suffix,
    appearance: folder ? 'folder' : 'file', clipboardText: mention,
  }
}

/** 目录菜单、多选和拖放共用一次草稿编辑。不可表示的路径或已变化的会话不能造成部分插入。 */
export function referenceAction(ctx, sessionId, items) {
  const t = ctx.locale.bind('reference')
  const binding = ctx.sessions.binding(sessionId)
  const input = binding && ctx.conversation.input.for(binding.ctx)
  const refs = items.map(reference)
  const editable = () => ctx.sidebarRight.mounted.getSnapshot() === sessionId &&
    ctx.sessions.binding(sessionId) === binding && input?.canInsertReferences() && refs.every(Boolean)
  return {
    id: 'addToChat', icon: { key: 'reference.addToChat' }, label: t('menu.addToChat'),
    disabled: !editable(), failureLabel: t('menu.addToChatFailed'), separatorBefore: true,
    run() {
      if (!editable()) throw new Error('Reference insertion unavailable')
      // 拖动时浏览器可能移动文档选区，先让原生输入框恢复自己的插入点。
      input.focus()
      if (!input.addReferences(refs)) throw new Error('Reference insertion failed')
    },
  }
}
