import assert from 'node:assert/strict'
import { test } from 'node:test'
import { remoteMenu } from '../src/remote-menu.js'

const t = key => key

test('主机子菜单保留原始选择标识和禁用状态，不移动第三方的同名操作', () => {
  const disabled = { id: 'open-in-app.file/reveal', disabled: true }
  const open = { id: 'open-in-app.file/open', label: 'Open' }
  const other = { id: 'custom/open', label: 'Open' }
  const items = remoteMenu([disabled, other, open], t)
  assert.equal(items[0], other)
  assert.equal(items[1].disabled, false)
  assert.deepEqual(items[1].children, [disabled, open])
  assert.equal(remoteMenu([disabled], t)[0].disabled, true)
  assert.deepEqual(remoteMenu([other], t), [other])
})

test('图片菜单使用原图下载，保留复制操作，系统定位在主机子菜单中', () => {
  const copy = { id: 'file-actions.image/copy' }
  const download = { id: 'file-actions.image/download' }
  const reveal = { id: 'open-in-app.image/reveal' }
  const items = remoteMenu([copy, download, reveal], t)
  assert.deepEqual(items.slice(0, 2), [{ ...download, label: 'downloadHere' }, copy])
  assert.equal(items[2].label, 'onHost')
  assert.deepEqual(items[2].children, [reveal])
})

test('会话目录保留原有应用子菜单，不再套一层', () => {
  const menu = { id: 'open-in-app.openWith/openWith', children: [{ id: 'open-in-app.openWith/openWith/app%3Avscode' }] }
  assert.deepEqual(remoteMenu([menu], t), [{ ...menu, label: 'onHost' }])
})
