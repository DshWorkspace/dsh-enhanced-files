import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { chromium, firefox } from 'playwright-core'

const root = new URL('../../../', import.meta.url)
const runtime = fileURLToPath(new URL('.runtime/', root))
await mkdir(runtime, { recursive: true })
process.env.TMPDIR = runtime
const engine = process.env.FIREFOX_BIN ? firefox : chromium
const browser = await engine.launch({ executablePath: process.env.FIREFOX_BIN || process.env.CHROMIUM_BIN })
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 850 } })
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  page.setDefaultTimeout(6000)
  const item = (kind, value) => page.locator(value === undefined ? `[data-${kind}]` : `[data-${kind}="${value}"]`)
  const click = (kind, value) => item(kind, value).click()
  async function verify(path, success = true) {
    await item('result', path).waitFor()
    await item('success', success).waitFor()
  }
  async function start(kind, value) {
    await click(kind, value)
    await item('result').waitFor({ state: 'hidden' })
    await item('enter', 'Arena').waitFor()
    await item('enter', 'Skyport').waitFor({ state: 'hidden' })
  }

  await page.goto(new URL('artifacts/directory-picker/index.html', root).href)
  await item('enter', 'Arena').hover()
  await click('direct', 'Arena')
  await verify('~/Projects/Arena')
  await start('mode', 'B')
  await click('radio', 'Arena')
  assert.equal(await item('result').count(), 0)
  await item('enter', 'dsh-workspace').waitFor()
  await click('confirm')
  await verify('~/Projects/Arena')
  await start('mode', 'C')
  await click('enter', 'Arena')
  await item('enter', 'Skyport').waitFor()
  await item('enter', 'dsh-workspace').waitFor()
  await click('confirm')
  await verify('~/Projects/Arena')
  for (const [mode, count] of [['A', 1], ['B', 2], ['C', 2]]) {
    assert.equal(Number((await item('score', mode).innerText()).match(/\d+/)?.[0]), count, mode)
  }

  // 选错目标也必须展示实际交回的路径。进入后换方案应回到共同起点。
  await start('reset')
  await click('enter', 'dsh-workspace')
  await item('enter', 'extensions').waitFor()
  await click('confirm')
  await verify('~/Projects/dsh-workspace', false)
  await start('mode', 'A')
  await start('task', 1)
  await click('enter', 'Arena')
  await click('enter', 'Skyport')
  await item('enter', 'replays').hover()
  await click('direct', 'replays')
  await verify('~/Projects/Arena/Skyport/replays')

  await page.setViewportSize({ width: 375, height: 760 })
  await start('mode', 'C')
  await start('task', 2)
  await click('enter', 'Arena')
  await click('parent')
  await verify('~/Projects')
  await start('task', 3)
  await click('enter', 'Arena')
  await item('enter', 'Skyport').waitFor()
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await click('enter', 'dsh-workspace')
  await item('enter', 'extensions').waitFor()
  await click('confirm')
  await verify('~/Projects/dsh-workspace')
  await start('free')
  await click('enter', 'DSH_ChatGPT')
  await item('enter', 'artifacts').waitFor()
  await click('confirm')
  await verify('~/Projects/DSH_ChatGPT')
  assert.equal(await item('score', 'C').count(), 0)
  assert.deepEqual(errors, [])
  console.log(engine.name(), '通过三种选目录交互、任务计数、重置和窄屏检查。')
} finally {
  await browser.close()
}
