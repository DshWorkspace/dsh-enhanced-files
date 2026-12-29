import assert from 'node:assert/strict'
import { test } from 'node:test'
import { copyFormats } from '../src/path.js'

test('按真实目标提供项目相对路径与主目录缩写，结果不受标题省略影响', () => {
  const home = '/home/alex'
  const repo = home + '/Projects/demo'
  const formats = path => copyFormats(path, repo, home)
  assert.deepEqual(formats(repo + '/src/说明 1.md'), {
    copyRelative: 'src/说明 1.md', copyName: '说明 1.md', copyHome: '~/Projects/demo/src/说明 1.md',
  })
  assert.deepEqual(formats(repo + '/README.md'), {
    copyRelative: 'README.md', copyHome: '~/Projects/demo/README.md',
  })
  assert.deepEqual(formats(repo), { copyRelative: '.', copyName: 'demo', copyHome: '~/Projects/demo' })
  assert.deepEqual(formats(home), { copyName: 'alex', copyHome: '~' })
  assert.deepEqual(formats(home + '/notes.md'), { copyName: 'notes.md', copyHome: '~/notes.md' })
  assert.deepEqual(formats('/home/alex2/notes.md'), { copyName: 'notes.md' })
  assert.deepEqual(formats('/'), {})
  assert.deepEqual(formats('//server'), {})
  assert.deepEqual(formats('/tmp/a\\b'), { copyName: 'a\\b' })
  assert.deepEqual(formats('\\\\server\\share\\src\\demo.txt'), { copyName: 'demo.txt' })
  assert.deepEqual(copyFormats(repo + '/README.md', repo), { copyRelative: 'README.md' })
})

test('盘符与 WSL 仅列出不同于完整路径的格式，保留文件名空格，不推测其他挂载点', () => {
  assert.deepEqual(copyFormats('/mnt/d/My Documents/doc '), { copyName: 'doc ', copyWindows: 'D:\\My Documents\\doc ' })
  assert.deepEqual(copyFormats('D:\\My Documents\\doc '), { copyName: 'doc ', copyWsl: '/mnt/d/My Documents/doc ' })
  assert.deepEqual(copyFormats('/mnt/data/notes.md'), { copyName: 'notes.md' })
  assert.deepEqual(copyFormats('C:\\Users\\Me\\Docs\\a.txt', 'c:/users/me', 'C:\\Users\\Me'), {
    copyRelative: 'Docs/a.txt', copyName: 'a.txt', copyHome: '~/Docs/a.txt', copyWsl: '/mnt/c/Users/Me/Docs/a.txt',
  })
})
