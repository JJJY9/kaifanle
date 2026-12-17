import { test } from 'node:test'
import assert from 'node:assert/strict'

declare const require: any
declare const __dirname: string

const fs = require('fs')
const path = require('path')
const ROOT = path.resolve(__dirname, '..', '..')
const MINI = path.join(ROOT, 'miniprogram')
const wxToastLoading = require('../../scripts/wx-toast-loading')

test('try 块内 showToast + finally 内 hideLoading 报错（含 if 分支），嵌套回调不误报', () => {
  const bad = `
    async function run() {
      wx.showLoading({ title: '加载中', mask: true })
      try {
        if (!ok) {
          wx.showToast({ title: '没供应了', icon: 'none' })
          return
        }
        wx.showToast({ title: '完成', icon: 'none' })
      } finally {
        wx.hideLoading()
      }
    }
  `
  const problems = wxToastLoading.checkToastLoadingOrder(bad)
  assert.equal(problems.length, 2)
  assert.ok(problems[0].includes('第 6 行'))
  assert.ok(problems[1].includes('第 9 行'))
  assert.ok(problems.every((p: string) => p.includes('finally')))

  const nestedCallback = `
    async function run() {
      try {
        something().then(() => {
          wx.showToast({ title: '异步回调里弹的', icon: 'none' })
        })
      } finally {
        wx.hideLoading()
      }
    }
  `
  assert.deepEqual(wxToastLoading.checkToastLoadingOrder(nestedCallback), [])
})

test('正确顺序不报错：先 hideLoading 再 showToast、toast 在 finally 之后、无 finally', () => {
  const good = `
    async function a() {
      wx.showLoading({ title: '同步中' })
      try {
        await doWork()
        wx.hideLoading()
        wx.showToast({ title: '已是最新', icon: 'none' })
      } catch (err) {
        wx.hideLoading()
        wx.showToast({ title: '同步失败', icon: 'none' })
      }
    }
    async function b() {
      wx.showLoading({ title: '加载中', mask: true })
      let title = ''
      try {
        title = await pick()
      } finally {
        wx.hideLoading()
      }
      if (title) {
        wx.showToast({ title, icon: 'none' })
      }
    }
    async function c() {
      try {
        wx.showToast({ title: '只有 toast 没有 loading', icon: 'none' })
      } finally {
        cleanup()
      }
    }
  `
  assert.deepEqual(wxToastLoading.checkToastLoadingOrder(good), [])
})

test('同一代码块先 showToast 后 hideLoading 报错；注释和字符串里的同形文本忽略', () => {
  const bad = `
    function a() {
      wx.showToast({ title: '已复制', icon: 'none' })
      wx.hideLoading()
    }
  `
  const problems = wxToastLoading.checkToastLoadingOrder(bad)
  assert.equal(problems.length, 1)
  assert.ok(problems[0].includes('第 3 行'))
  assert.ok(problems[0].includes('同一代码块'))

  const ignored = `
    function b() {
      // wx.showToast({ title: 'x' })
      // wx.hideLoading()
      const text = 'wx.showToast({ title: "x" }); wx.hideLoading()'
      wx.hideLoading()
      wx.showToast({ title: text, icon: 'none' })
    }
  `
  assert.deepEqual(wxToastLoading.checkToastLoadingOrder(ignored), [])

  const reversed = `
    function c() {
      wx.hideLoading()
      wx.showToast({ title: 'ok', icon: 'none' })
    }
  `
  assert.deepEqual(wxToastLoading.checkToastLoadingOrder(reversed), [])
})

test('全仓库 miniprogram TS 无 showToast 被 hideLoading 立即关掉的问题', () => {
  const problems: string[] = []
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) {
        walk(full)
      } else if (entry.name.endsWith('.ts') && !entry.name.endsWith('.d.ts')) {
        const rel = path.relative(ROOT, full).replace(/\\/g, '/')
        for (const problem of wxToastLoading.checkToastLoadingOrder(
          fs.readFileSync(full, 'utf8')
        )) {
          problems.push(`${rel}: ${problem}`)
        }
      }
    }
  }
  walk(MINI)
  assert.deepEqual(problems, [])
})
