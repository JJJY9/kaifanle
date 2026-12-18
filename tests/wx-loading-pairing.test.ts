import { test } from 'node:test'
import assert from 'node:assert/strict'

declare const require: any
declare const __dirname: string

const fs = require('fs')
const path = require('path')
const ROOT = path.resolve(__dirname, '..', '..')
const MINI = path.join(ROOT, 'miniprogram')
const wxLoadingPairing = require('../../scripts/wx-loading-pairing')

test('showLoading 后同一函数内没有 hideLoading 报错；别的函数里的 hideLoading 不算', () => {
  const bad = `
    function a() {
      wx.showLoading({ title: '加载中', mask: true })
      doWork()
    }
    function b() {
      wx.hideLoading()
    }
  `
  const problems = wxLoadingPairing.checkLoadingPairing(bad)
  assert.equal(problems.length, 1)
  assert.ok(problems[0].includes('第 3 行'))
  assert.ok(problems[0].includes('没有 wx.hideLoading'))
})

test('showLoading 后裸 await 抛错时不会 hideLoading 报错（无 try 或 try 的 catch 无 hide）', () => {
  const noTry = `
    async function a() {
      wx.showLoading({ title: '同步中' })
      const res = await fetchAll()
      wx.hideLoading()
      return res
    }
  `
  const problemsA = wxLoadingPairing.checkLoadingPairing(noTry)
  assert.equal(problemsA.length, 1)
  assert.ok(problemsA[0].includes('第 3 行'))
  assert.ok(problemsA[0].includes('第 4 行'))

  const tryTailHide = `
    async function b() {
      wx.showLoading({ title: '同步中' })
      try {
        const res = await fetchAll()
        wx.hideLoading()
        wx.showToast({ title: '好了', icon: 'none' })
      } catch (err) {
        wx.showToast({ title: '失败', icon: 'none' })
      }
    }
  `
  const problemsB = wxLoadingPairing.checkLoadingPairing(tryTailHide)
  assert.equal(problemsB.length, 1)
  assert.ok(problemsB[0].includes('第 5 行'))

  const catchReturns = `
    async function c() {
      wx.showLoading({ title: '同步中' })
      try {
        await fetchAll()
      } catch (err) {
        return
      }
      wx.hideLoading()
    }
  `
  assert.equal(wxLoadingPairing.checkLoadingPairing(catchReturns).length, 1)
})

test('安全写法不报错：finally / catch 内 hideLoading、catch 吞错后继续 hide、then 回调 hide', () => {
  const good = `
    async function a() {
      wx.showLoading({ title: '加回购物车', mask: true })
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
    async function b() {
      wx.showLoading({ title: '同步中' })
      try {
        await syncAll()
        wx.hideLoading()
        wx.showToast({ title: '已是最新', icon: 'none' })
      } catch (err) {
        wx.hideLoading()
        wx.showToast({ title: '同步失败', icon: 'none' })
      }
    }
    async function c() {
      wx.showLoading({ title: '加载中' })
      try {
        await load()
      } catch (err) {
        console.error(err)
      }
      wx.hideLoading()
    }
    function d() {
      wx.showLoading({ title: '加载中' })
      request().then(
        res => {
          wx.hideLoading()
          done(res)
        },
        () => {
          wx.hideLoading()
          fail()
        }
      )
    }
    async function e() {
      wx.showLoading({ title: '外层' })
      try {
        await setup()
        for (const item of list) {
          try {
            await save(item)
          } catch (err) {
            report(err)
          }
        }
      } finally {
        wx.hideLoading()
      }
    }
  `
  assert.deepEqual(wxLoadingPairing.checkLoadingPairing(good), [])
})

test('嵌套回调里的 await 不当作 loading 期间的直接 await；注释与字符串里的同形文本忽略', () => {
  const nested = `
    async function a() {
      wx.showLoading({ title: '加载中' })
      try {
        await load()
      } finally {
        wx.hideLoading()
      }
      setTimeout(async () => {
        await afterHide()
      }, 10)
    }
  `
  assert.deepEqual(wxLoadingPairing.checkLoadingPairing(nested), [])

  const ignored = `
    function b() {
      // wx.showLoading({ title: 'x' })
      const text = 'wx.showLoading({ title: "x" }); wx.hideLoading()'
      console.log(text)
    }
  `
  assert.deepEqual(wxLoadingPairing.checkLoadingPairing(ignored), [])

  const nonWx = `
    function c() {
      loader.showLoading({ title: 'x' })
    }
  `
  assert.deepEqual(wxLoadingPairing.checkLoadingPairing(nonWx), [])
})

test('多个 showLoading 各自独立校验；catch 内 hide 后 rethrow 也算保护', () => {
  const mixed = `
    async function a() {
      wx.showLoading({ title: '第一步' })
      try {
        await step1()
      } catch (err) {
        wx.hideLoading()
        throw err
      }
      wx.hideLoading()
      wx.showLoading({ title: '第二步' })
      await step2()
    }
  `
  const problems = wxLoadingPairing.checkLoadingPairing(mixed)
  assert.equal(problems.length, 1)
  assert.ok(problems[0].includes('第二步') || problems[0].includes('第 11 行'))
  assert.equal(wxLoadingPairing.countShowLoadingCalls(mixed), 2)
})

test('全仓库 miniprogram TS 的 showLoading 全部正确配对 hideLoading', () => {
  const problems: string[] = []
  let showCount = 0
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) {
        walk(full)
      } else if (entry.name.endsWith('.ts') && !entry.name.endsWith('.d.ts')) {
        const rel = path.relative(ROOT, full).replace(/\\/g, '/')
        const source = fs.readFileSync(full, 'utf8')
        showCount += wxLoadingPairing.countShowLoadingCalls(source)
        for (const problem of wxLoadingPairing.checkLoadingPairing(source)) {
          problems.push(`${rel}: ${problem}`)
        }
      }
    }
  }
  walk(MINI)
  assert.ok(showCount > 0, '仓库应有 wx.showLoading 调用被检查到')
  assert.deepEqual(problems, [])
})
