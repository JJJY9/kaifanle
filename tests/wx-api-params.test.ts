import { test } from 'node:test'
import assert from 'node:assert/strict'

declare const require: any
declare const __dirname: string

const fs = require('fs')
const path = require('path')
const ROOT = path.resolve(__dirname, '..', '..')
const MINI = path.join(ROOT, 'miniprogram')
const wxApiParams = require('../../scripts/wx-api-params')

test('extractWxOptionCalls 只收对象字面量实参的 wx.* / wx.cloud.* 调用', () => {
  const source = `
    // wx.showToast({ titles: '注释里的假调用' })
    /* wx.navigateTo({ uri: '/pages/home/index?x=1' }) */
    const text = "wx.showModal({ confirmtext: '字符串里的假调用' })"
    const tpl = \`模板 wx.showLoading({ titel: '假调用' }) \${1}\`
    Page({
      go(opts: any) {
        const re = /"/g
        wx.showToast({ title: '已保存', icon: 'none' })
        wx.cloud.uploadFile({ cloudPath: 'a.png', filePath: 'tmp' })
        wx.showToast(opts)
        wx.navigateTo({ url: '/pages/home/index?x=1' })
      }
    })
  `
  const calls = wxApiParams.extractWxOptionCalls(source)
  assert.equal(calls.length, 3)
  assert.deepEqual(
    calls.map((c: any) => c.api),
    ['showToast', 'cloud.uploadFile', 'navigateTo']
  )
  assert.equal(wxApiParams.countWxOptionCalls(source), 3)
})

test('拼错的参数名会被报出（含行号与可用参数提示）', () => {
  const source = `Page({
  go() {
    wx.showToast({ titles: '已保存', icon: 'none' })
    wx.navigateTo({ uri: '/pages/home/index?x=1' })
    wx.showModal({ confirmtext: '确定', content: '内容' })
  }
})`
  const problems = wxApiParams.checkWxApiParams(source)
  assert.equal(problems.length, 3)
  assert.ok(problems[0].includes('showToast'))
  assert.ok(problems[0].includes('titles'))
  assert.ok(problems[0].includes('title'))
  assert.ok(problems[0].includes('第 3 行'))
  assert.ok(problems[1].includes('uri'))
  assert.ok(problems[2].includes('confirmtext'))
})

test('合法参数、通用回调与简写属性不误报', () => {
  const source = `
    Page({
      go(icon: string, list: string[]) {
        wx.showToast({
          title: '已保存',
          icon: 'none',
          duration: 1500,
          mask: false,
          success: () => {},
          fail: () => {},
          complete: () => {}
        })
        wx.showActionSheet({ alertText: '选一个', itemList: list, itemColor: '#333' })
        wx.chooseMedia({ count: 3, mediaType: ['image'], sourceType: ['album'], sizeType: ['compressed'] })
        wx.canvasToTempFilePath({ canvas: null, fileType: 'png', quality: 1, destWidth: 600, destHeight: 800 })
        wx.previewImage({ urls: list, current: list[0], showmenu: true })
        wx.navigateTo({ url: '/pages/home/index?x=1', events: {}, routeType: 'navigateTo' })
        wx.showToast({ title: 'ok', icon })
        const cloudPath = 'a.png'
        wx.cloud.uploadFile({ cloudPath, filePath: 'tmp' })
        wx.cloud.callFunction({ name: 'api', data: { route: 'x', payload: {} } })
      }
    })
  `
  assert.deepEqual(wxApiParams.checkWxApiParams(source), [])
})

test('展开属性、计算属性名与未收录接口跳过，不误报', () => {
  const source = `
    Page({
      go(rest: any) {
        wx.showToast({ title: '已保存', icon: 'none', ...rest })
        wx.showModal({ content: '确认吗？', success(res) { if (res.confirm) { wx.showToast({ title: '好的', icon: 'none' }) } } })
        wx.makePhoneCall({ phoneNumber: '123' })
        wx.someVendorApi({ anything: 1, other: 2 })
      }
    })
  `
  assert.deepEqual(wxApiParams.checkWxApiParams(source), [])
})

test('字符串值里的冒号逗号与正则不会干扰参数解析', () => {
  const source = `
    Page({
      go() {
        const re = /[,:{}]/g
        wx.showToast({ title: 'a, b: {c}', icon: 'none' })
        wx.showToast({ titles: 'x, y: z', icon: 'none' })
      }
    })
  `
  const problems = wxApiParams.checkWxApiParams(source)
  assert.equal(problems.length, 1)
  assert.ok(problems[0].includes('titles'))
  assert.ok(problems[0].includes('第 6 行'))
})

test('showToast 的 icon 静态取值须为 success/error/loading/none', () => {
  const ok = `
    const OK_ICON = 'success'
    Page({
      go() {
        wx.showToast({ title: 'a', icon: 'success' })
        wx.showToast({ title: 'a', icon: 'error' })
        wx.showToast({ title: 'a', icon: 'loading' })
        wx.showToast({ title: 'a', icon: 'none' })
        wx.showToast({ title: 'a', icon: OK_ICON })
      }
    })
  `
  assert.deepEqual(wxApiParams.checkWxApiParams(ok), [])

  const bad = `
    const BAD_ICON = 'sucess'
    Page({
      go(icon: string) {
        wx.showToast({ title: 'a', icon: 'sucess' })
        wx.showToast({ title: 'a', icon: BAD_ICON })
        wx.showToast({ title: 'a', icon })
      }
    })
  `
  const problems = wxApiParams.checkWxApiParams(bad)
  assert.equal(problems.length, 2)
  assert.ok(problems[0].includes('sucess'))
  assert.ok(problems[0].includes('第 5 行'))
  assert.ok(problems[1].includes('sucess'))
  assert.ok(problems[1].includes('第 6 行'))

  // 同文件出现多份同名 const 时无法确定绑定的是哪一份，跳过不误报
  const shadowed = `
    const MODE = 'none'
    function a() { const MODE = 'weird'; return MODE }
    Page({ go() { wx.showToast({ title: 'a', icon: MODE }) } })
  `
  assert.deepEqual(wxApiParams.checkWxApiParams(shadowed), [])
})

test('全仓库集成：miniprogram 下所有 wx.* 对象参数调用的键名与 icon 取值合法', () => {
  const walk = (dir: string, out: string[] = []): string[] => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) {
        walk(full, out)
      } else {
        out.push(full)
      }
    }
    return out
  }
  const allFiles = walk(MINI)
  let callCount = 0
  for (const file of allFiles.filter(f => f.endsWith('.ts') && !f.endsWith('.d.ts'))) {
    const source = fs.readFileSync(file, 'utf8')
    callCount += wxApiParams.countWxOptionCalls(source)
    assert.deepEqual(
      wxApiParams.checkWxApiParams(source),
      [],
      path.relative(ROOT, file)
    )
  }
  assert.ok(callCount > 400, `期望扫描到大量 wx.* 调用，实际 ${callCount}`)
})
