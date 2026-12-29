import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { join, relative } from 'node:path'

const endpoint = '**/api/directoryPicker/list'
const listing = path => request => request.url().endsWith('/api/directoryPicker/list') &&
  request.postDataJSON().payload.args.path === path

/** 先让第二次导航落地，再放行第一次请求。既允许取消旧请求，也允许丢弃迟到的响应。 */
async function holdListing(page, path, start, change) {
  const matches = listing(path)
  const gate = Promise.withResolvers()
  const hold = async route => {
    if (matches(route.request())) await gate.promise
    await route.fallback()
  }
  await page.route(endpoint, hold)
  try {
    const [pending] = await Promise.all([page.waitForRequest(matches), start()])
    await change()
    gate.resolve()
    const response = await pending.response()
    await response?.finished()
  } finally {
    gate.resolve()
    await page.unroute(endpoint, hold)
  }
}

export async function checkPickerConcurrency(page, picker, base) {
  const group = join(base, 'race')
  const [first, slow, last] = ['z1', 'z2', 'z3'].map(name => join(group, name))
  const deeper = join(first, 'child')
  const denied = join(base, 'restricted')
  const reachable = join(denied, 'child')
  await Promise.all([mkdir(deeper, { recursive: true }), mkdir(reachable, { recursive: true })])
  await Promise.all([mkdir(slow), mkdir(last), ...Array.from({ length: 30 }, (_, i) => mkdir(join(group, String(i))))])
  const row = path => picker.locator(`[data-picker-row="${path}"]`)
  const parent = path => picker.locator(`[data-picker-parent="${path}"]`)
  const target = path => picker.locator(`[data-picker-target="${path}"]`).waitFor()
  const confirm = picker.locator('[data-picker-confirm]')
  async function jump(path) {
    const text = relative(await picker.getAttribute('data-picker-path'), path)
    await picker.locator('[data-picker-edit]').click()
    const input = picker.locator('input[name="path"]')
    await input.selectText()
    await input.pressSequentially(text)
    await input.press('Enter')
    await target(path)
  }

  // 直达目录已能确认或继续进入，慢父层不得覆盖进入后的两栏。
  await holdListing(page, group, () => jump(first), async () => {
    assert.ok(await confirm.isEnabled())
    await row(deeper).click()
    await target(deeper)
  })
  await parent(first).waitFor()
  assert.equal(await row(deeper).getAttribute('aria-selected'), 'true')
  await picker.locator('[data-picker-action="up"]').click()
  await parent(group).waitFor()

  // 左栏滚到底后连点两个同级目录。未读完时保持原高亮，确认按钮不能提交旧位置。
  const siblings = picker.locator('[data-picker-list="parent"]')
  const scroll = await siblings.evaluate(node => { node.scrollTop = node.scrollHeight; return node.scrollTop })
  assert.ok(scroll > 0)
  await holdListing(page, slow, () => row(slow).click(), async () => {
    assert.ok(await confirm.isDisabled())
    assert.equal(await row(first).getAttribute('aria-selected'), 'true')
    await row(last).click()
    await target(last)
  })
  assert.equal(await row(last).getAttribute('aria-selected'), 'true')
  assert.equal(await siblings.evaluate(node => node.scrollTop), scroll)
  assert.ok(await confirm.isEnabled())

  // 读取开始就锁住确认，但短请求不应让三个按钮闪暗、空目录提示消失或加载字样闪现。
  const appearance = () => picker.evaluate(node => ({
    buttons: [...node.querySelectorAll('[data-picker-parent], [data-picker-create], [data-picker-confirm]')]
      .map(button => getComputedStyle(button).opacity),
    contents: node.querySelector('[data-picker-list="current"]').innerText,
    status: node.querySelector('[role="status"]')?.innerText,
  }))
  const idle = await appearance()
  assert.ok(idle.contents)
  const loading = picker.getByRole('status').filter({ hasText: 'Loading' })
  await holdListing(page, slow, () => row(slow).click(), async () => {
    assert.ok(await confirm.isDisabled())
    assert.deepEqual(await appearance(), idle)
    await loading.waitFor()
    assert.equal((await appearance()).contents, idle.contents)
    await row(last).click()
  })
  await loading.waitFor({ state: 'hidden' })
  assert.ok(await confirm.isEnabled())

  // 后退到上一次聚焦的左栏，在补读完成前开始过滤。恢复历史不能打断新输入。
  await siblings.press('ArrowUp')
  await jump(base)
  const filter = picker.locator('[data-picker-filter]')
  const current = picker.locator('[data-picker-list="current"]')
  let beforeParent
  await holdListing(page, group, () => picker.locator('[data-picker-action="back"]').click(), async () => {
    await target(last)
    beforeParent = await current.boundingBox()
    await filter.click()
    await page.keyboard.press('x')
  })
  await parent(group).waitFor()
  assert.equal((await current.boundingBox()).x, beforeParent.x, '父层补齐时当前目录不能从左栏跳到右栏')
  assert.ok(await filter.evaluate(el => el.matches(':focus') && el.value === 'x'))
  await filter.press('Escape')

  // 只拒绝列出父目录，目标自身可读。不可遗留上一个位置的同级项或父目录按钮。
  const unreadable = listing(denied)
  const reject = async route => {
    if (!unreadable(route.request())) return route.fallback()
    const { rpcId } = route.request().postDataJSON()
    const error = { code: 'directory-picker/unreadable', message: 'Access denied', details: { path: denied } }
    await route.fulfill({ json: { type: 'server-response', rpcId, result: { ok: false, error } } })
  }
  await page.route(endpoint, reject)
  try {
    const [response] = await Promise.all([page.waitForResponse(res => unreadable(res.request())), jump(reachable)])
    await response.finished()
    assert.equal(await siblings.count(), 0)
    assert.equal(await picker.locator('[data-picker-parent]').count(), 0)
    assert.equal(await picker.getAttribute('data-picker-path'), reachable)
    assert.ok(await confirm.isEnabled())
  } finally { await page.unroute(endpoint, reject) }
  await jump(base)
}
