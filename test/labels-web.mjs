import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { fileURLToPath } from 'node:url'

/** 使用真实 DOM 检查列表通知、标签重新挂载及工作目录变化，无需构造远端会话。 */
export async function checkLabelUpdates(browser) {
  const page = await browser.newPage()
  try {
    const js = await build({
      entryPoints: [fileURLToPath(new URL('../src/labels.js', import.meta.url))],
      bundle: true, write: false, globalName: 'labels',
    })
    await page.addScriptTag({ content: js.outputFiles[0].text })
    const cases = await page.evaluate(async () => {
      const projects = { a: '/home/user/p', b: '/home/user/q' }
      let cwd = '/home/user/p/inner'
      const path = '/home/user/p/src/a.js'
      const main = document.createElement('main')
      main.dataset.conversationSession = 'a'
      main.innerHTML = `<button class="demo_fileLink" title="${path}">${path}</button>
        <div data-session-panel-project><span class="demo_folder"><span class="demo_parent">p</span><span class="demo_name">inner</span></span></div>`
      document.body.append(main)
      const file = main.querySelector('button')
      const name = main.querySelector('.demo_name')
      const counts = []
      let scans = 0
      let reads = 0
      const root = document.documentElement
      const query = root.querySelectorAll
      root.querySelectorAll = function (...args) {
        scans++
        return query.apply(this, args)
      }
      const observer = labels.observePathLabels(document, id => {
        reads++
        return projects[id]
      }, () => cwd, () => '/home/user', () => ({}))
      const check = async () => {
        await new Promise(resolve => setTimeout(resolve, 0))
        counts.push([file.title, name.textContent, scans, reads])
        reads = 0
      }
      await check()
      for (let i = 0; i < 4; i++) observer.refreshSessions()
      await check()
      cwd = '/home/user/p/other'
      observer.refreshSessions()
      await check()
      projects.a = '/home/user'
      observer.refreshSessions()
      await check()
      main.dataset.conversationSession = 'b'
      await check()
      main.remove()
      await check()
      observer.refreshSessions()
      await check()
      document.body.append(main)
      await check()
      observer.dispose()
      await check()
      return counts
    })
    assert.deepEqual(cases.map(([path, name]) => [path, name]), [
      ['./src/a.js', 'inner'], ['./src/a.js', 'inner'], ['./src/a.js', 'other'],
      ['./p/src/a.js', 'other'], ['~/p/src/a.js', 'other'], ['/home/user/p/src/a.js', 'inner'],
      ['/home/user/p/src/a.js', 'inner'], ['~/p/src/a.js', 'other'], ['/home/user/p/src/a.js', 'inner'],
    ])
    assert.ok(cases.every(row => row[2] === 1))
    assert.equal(cases[1][3], 1)
    assert.equal(cases[6][3], 0)
  } finally {
    await page.close()
  }
}
