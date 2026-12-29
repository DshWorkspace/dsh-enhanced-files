import assert from 'node:assert/strict'
import { test } from 'node:test'
import { compactPath } from '../src/compact-path.js'

const compact = (path, width = 0) => compactPath(path, candidate => candidate.length <= width)

test('路径充足时不变，目录从左向右按实际宽度逐段缩写，完整保留末级', () => {
  const path = '~/Projects/DSH_ChatGPT'
  assert.equal(compact(path, path.length), path)
  assert.equal(compact(path, path.length - 1), '~/Pr/DSH_ChatGPT')
  assert.equal(compact('./source/components/index.jsx', './so/components/index.jsx'.length), './so/components/index.jsx')
  assert.equal(compact('./source/components/index.jsx'), './so/co/index.jsx')
  assert.equal(compact('/source/lib/a/long name.txt:123'), '/so/li/a/long name.txt:123')
  assert.equal(compact('/folder name/'), '/folder name/')
  assert.equal(compact('../src/../.config/settings/'), '../sr/../.c/settings/')
})

test('Windows、UNC、WSL 与短路径保留根和分隔符', () => {
  assert.equal(compact('D:\\Projects\\Mixed Case\\File.cpp'), 'D:\\Pr\\Mi\\File.cpp')
  assert.equal(compact('d:/Work/Reports'), 'd:/Wo/Reports')
  assert.equal(compact('\\\\server\\share\\Projects\\Team'), '\\\\server\\share\\Pr\\Team')
  assert.equal(compact('//server/share/Projects/Team'), '//server/share/Pr/Team')
  assert.equal(compact('/mnt/c/Windows/Fonts'), '/mnt/c/Wi/Fonts')
  for (const path of ['/', '~', '~/app', './app', 'README.md', 'C:/', 'a/b', '/a/b/c']) assert.equal(compact(path), path)
})

test('两个可见字符不会切断复合 emoji、组合音标或中文', () => {
  assert.equal(compact('~/开发环境/👨‍👩‍👦Family/e\u0301cole/文档.md'), '~/开发/👨‍👩‍👦F/e\u0301c/文档.md')
})

test('窄栏放不下缩写时合并中间层，保留根和最近的可辨识目录', () => {
  assert.equal(compact('~/Projects/logs/weekly/report.txt', '~/…/we/report.txt'.length), '~/…/we/report.txt')
  assert.equal(compact('D:\\Work\\logs\\weekly\\report.txt', 'D:\\…\\report.txt'.length), 'D:\\…\\report.txt')
})
