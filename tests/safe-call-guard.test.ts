import { test } from 'node:test'
import assert from 'node:assert/strict'

declare const require: any
declare const __dirname: string

const fs = require('fs')
const path = require('path')
const ROOT = path.resolve(__dirname, '..', '..')
const MINI = path.join(ROOT, 'miniprogram')
const guard = require('../../scripts/safe-call-guard')

test('未在 try 块内的 JSON.parse 报错并带行号，字面量与 JSON.stringify 深拷贝豁免', () => {
  const bad = `function readCheckoutPrefs() {
  const raw = wx.getStorageSync('k')
  const data = raw ? JSON.parse(raw) : null
  return data
}`
  const problems = guard.findUnguardedCalls(bad)
  assert.equal(problems.length, 2)
  assert.equal(problems[0].api, 'wx.getStorageSync')
  assert.equal(problems[0].line, 2)
  assert.equal(problems[1].line, 3)
  assert.equal(problems[1].api, 'JSON.parse')
  assert.ok(problems[1].message.includes('第 3 行 JSON.parse'))
  assert.ok(problems[1].message.includes('try/catch'))

  const good = `const a = JSON.parse('{"x":1}')
const b = JSON.parse(JSON.stringify(demo))
function safe(raw) {
  try {
    return raw ? JSON.parse(raw) : null
  } catch (e) {
    return null
  }
}
function viaTry(body) {
  try {
    return body.items.map(item => JSON.parse(item.raw))
  } catch (e) {
    return []
  }
}`
  assert.deepEqual(guard.checkSafeCalls(good), [])
})

test('未在 try 块内的 decodeURIComponent / decodeURI 报错，try 内放行', () => {
  const bad = `Page({
  onLoad(options) {
    const name = decodeURIComponent(options.name || '')
    const raw = decodeURI(options.q || '')
    return { name, raw }
  }
})`
  const problems = guard.findUnguardedCalls(bad)
  assert.equal(problems.length, 2)
  assert.equal(problems[0].api, 'decodeURIComponent')
  assert.equal(problems[0].line, 3)
  assert.equal(problems[1].api, 'decodeURI')
  assert.equal(problems[1].line, 4)

  const good = `Page({
  onLoad(options) {
    let name = String(options.name || '')
    try {
      name = decodeURIComponent(name)
    } catch (e) {
      // 保留原值
    }
    return name
  }
})`
  assert.deepEqual(guard.checkSafeCalls(good), [])
})

test('未在 try 块内的 wx.getStorageSync / setStorageSync / removeStorageSync 报错，try 内放行', () => {
  const bad = `Page({
  onShow() {
    this.setData({ text: String(wx.getStorageSync('k') || '') })
    this.loadMe()
  }
})`
  const problems = guard.findUnguardedCalls(bad)
  assert.equal(problems.length, 1)
  assert.equal(problems[0].api, 'wx.getStorageSync')
  assert.equal(problems[0].line, 3)

  const badWrite = `function saveAt(at) {
  const marker = 1
  wx.setStorageSync('k', at)
  wx.removeStorageSync('old')
  return marker
}`
  const writeProblems = guard.findUnguardedCalls(badWrite)
  assert.equal(writeProblems.length, 2)
  assert.equal(writeProblems[0].api, 'wx.setStorageSync')
  assert.equal(writeProblems[1].api, 'wx.removeStorageSync')

  const good = `function read() {
  try {
    return wx.getStorageSync('k') || ''
  } catch (e) {
    return ''
  }
}
function write(value) {
  try {
    wx.setStorageSync('k', value)
  } catch (e) {
    // 忽略存储失败
  }
}
function clear() {
  try {
    wx.removeStorageSync('k')
  } catch (e) {
    // 忽略
  }
}`
  assert.deepEqual(guard.checkSafeCalls(good), [])
})

test('catch / finally 块里的调用不算受保护', () => {
  const source = `function read() {
  try {
    doWork()
  } catch (e) {
    return JSON.parse(e.message || '{}')
  } finally {
    wx.removeStorageSync('tmp')
  }
}`
  const problems = guard.findUnguardedCalls(source)
  assert.equal(problems.length, 2)
  assert.equal(problems[0].api, 'JSON.parse')
  assert.equal(problems[0].line, 5)
  assert.equal(problems[1].api, 'wx.removeStorageSync')
  assert.equal(problems[1].line, 7)
})

test('注释与字符串里的调用不误报，模板 ${} 表达式里的代码照常校验', () => {
  const source = `// wx.getStorageSync('a')
/* JSON.parse(raw) decodeURIComponent(x) */
const tip = '请勿用 JSON.parse(raw) 直接解析'
const msg = \`decodeURIComponent 会抛错\`
function real(raw) {
  const out = \`\${JSON.parse(raw)}\`
  return out
}`
  const problems = guard.findUnguardedCalls(source)
  assert.equal(problems.length, 1)
  assert.equal(problems[0].api, 'JSON.parse')
  assert.equal(problems[0].line, 6)
})

test('countCheckedCalls 只统计参与校验的调用点', () => {
  const source = `const a = JSON.parse('{"x":1}')
const b = JSON.parse(JSON.stringify(demo))
try { JSON.parse(raw) } catch (e) {}
wx.getStorageSync('k')
decodeURIComponent(x)`
  assert.equal(guard.countCheckedCalls(source), 3)
})

test('真实仓库 miniprogram 全部通过存储与解析异常保护检查', () => {
  const tsFiles: string[] = []
  const walk = (dir: string) => {
    for (const name of fs.readdirSync(dir)) {
      if (name === 'node_modules') {
        continue
      }
      const full = path.join(dir, name)
      if (fs.statSync(full).isDirectory()) {
        walk(full)
      } else if (full.endsWith('.ts') && !full.endsWith('.d.ts')) {
        tsFiles.push(full)
      }
    }
  }
  walk(MINI)
  let checked = 0
  for (const file of tsFiles) {
    const source = fs.readFileSync(file, 'utf8')
    checked += guard.countCheckedCalls(source)
    const problems = guard.findUnguardedCalls(source).map((p: any) => p.message)
    assert.deepEqual(
      problems,
      [],
      `${path.relative(ROOT, file)} 存在问题: ${problems.join('; ')}`
    )
  }
  assert.ok(checked >= 30, `应至少扫描到 30 处调用点，实际 ${checked}`)
})
