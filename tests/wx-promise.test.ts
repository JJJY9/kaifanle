import { test } from 'node:test'
import assert from 'node:assert/strict'

declare const require: any
declare const __dirname: string

const fs = require('fs')
const path = require('path')
const ROOT = path.resolve(__dirname, '..', '..')
const MINI = path.join(ROOT, 'miniprogram')
const wxPromise = require('../../scripts/wx-promise')

test('回调式 showModal / 带 fail 的调用不按 Promise 处理', () => {
  const callbackStyle = `
    wx.showModal({
      title: 't',
      success: (res) => { handle(res) }
    })
    wx.showModal({
      title: 't',
      fail: () => {}
    })
    wx.showActionSheet({
      itemList: ['a'],
      complete: () => {}
    })
  `
  assert.deepEqual(wxPromise.checkWxPromiseHandling(callbackStyle), [])
  const calls = wxPromise.extractPromiseCalls(callbackStyle)
  assert.equal(calls.length, 3)
  assert.ok(calls.every((c: any) => c.callbackStyle))
})

test('try/catch 包裹与 .catch() / 变量 catch 视为已处理', () => {
  const handled = `
    async function a() {
      try {
        const res = await wx.showModal({ title: 't' })
        return res
      } catch (e) {
        return null
      }
    }
    function b() {
      wx.showModal({ title: 't' }).catch(() => {})
    }
    function c() {
      const modal: any = wx.showModal({ title: 't', showCancel: false })
      if (modal && typeof modal.catch === 'function') {
        modal.catch(() => {})
      }
    }
    function d() {
      return wx.showActionSheet({ itemList: ['a'] })
    }
  `
  const calls = wxPromise.extractPromiseCalls(handled)
  assert.equal(calls.length, 4)
  assert.ok(calls.every((c: any) => wxPromise.isHandled(c)))
  assert.deepEqual(wxPromise.checkWxPromiseHandling(handled), [])
})

test('裸 await、.then 无 catch、try/finally 无 catch 都报错', () => {
  const bad = `
    async function a() {
      const res: any = await wx.showModal({
        title: '清空？',
        content: '共 3 份）',
        confirmText: '清空'
      })
      return res
    }
    function b() {
      wx.showActionSheet({ itemList: ['a'] }).then(res => res)
    }
    async function c() {
      try {
        const res: any = await wx.showModal({ title: '改备注' })
        return res
      } finally {
        unlock()
      }
    }
  `
  const problems = wxPromise.checkWxPromiseHandling(bad)
  assert.equal(problems.length, 3)
  assert.ok(problems[0].includes('第 3 行'))
  assert.ok(problems[0].includes('await wx.showModal'))
  assert.ok(problems[1].includes('wx.showActionSheet'))
  assert.ok(problems[2].includes('第 15 行'))
  // 字符串内容里的右括号不影响参数配对
  const calls = wxPromise.extractPromiseCalls(bad)
  assert.equal(calls.length, 3)
  assert.equal(wxPromise.isHandled(calls[0]), false)
  assert.equal(wxPromise.isHandled(calls[2]), false)
})

test('注释、字符串与未收录接口不误报', () => {
  const source = `
    // wx.showModal({ title: '注释里的调用' })
    /* wx.showActionSheet({ itemList: ['x'] }) */
    const text = "wx.showModal({ title: '字符串里的调用' })"
    function a() {
      wx.showToast({ title: '提示', icon: 'none' })
    }
  `
  assert.deepEqual(wxPromise.checkWxPromiseHandling(source), [])
  assert.deepEqual(wxPromise.extractPromiseCalls(source), [])
})

test('写剪贴板未传回调时报错，带 success/fail 回调视为已处理', () => {
  const bad = `
    function a() {
      wx.setClipboardData({ data: 'x' })
    }
  `
  const badProblems = wxPromise.checkWxPromiseHandling(bad)
  assert.equal(badProblems.length, 1)
  assert.ok(badProblems[0].includes('wx.setClipboardData'))
  const good = `
    function a() {
      wx.setClipboardData({
        data: 'x',
        success: () => { wx.showToast({ title: '已复制', icon: 'none' }) },
        fail: () => { wx.showToast({ title: '复制失败', icon: 'none' }) }
      })
    }
    function b() {
      wx.setClipboardData({ data: 'x' }).catch(() => {})
    }
  `
  assert.deepEqual(wxPromise.checkWxPromiseHandling(good), [])
  assert.equal(wxPromise.extractPromiseCalls(good).length, 2)
  assert.ok(wxPromise.PROMISE_APIS.includes('setClipboardData'))
})

test('用户取消 / 授权 / 云存储接口裸调用同样报错，回调式与 catch 写法放行', () => {
  const bad = `
    async function pick() {
      const res: any = await wx.chooseMedia({ count: 1 })
      return res
    }
    function settings() {
      wx.openSetting({})
    }
    async function upload() {
      const res: any = await wx.cloud.uploadFile({ cloudPath: 'a.png', filePath: 'x' })
      return res
    }
  `
  const problems = wxPromise.checkWxPromiseHandling(bad)
  assert.equal(problems.length, 3)
  assert.ok(problems[0].includes('await wx.chooseMedia'))
  assert.ok(problems[1].includes('wx.openSetting'))
  assert.ok(problems[2].includes('await wx.cloud.uploadFile'))
  for (const api of [
    'chooseMedia',
    'chooseImage',
    'chooseMessageFile',
    'saveImageToPhotosAlbum',
    'makePhoneCall',
    'authorize',
    'openSetting',
    'cloud.uploadFile'
  ]) {
    assert.ok(wxPromise.PROMISE_APIS.includes(api), api)
  }
  const good = `
    async function a() {
      try {
        const res: any = await wx.chooseMedia({ count: 1 })
        return res
      } catch (e) {
        return null
      }
    }
    function b() {
      wx.chooseImage({ success: () => {}, fail: () => {} })
      wx.openSetting({ fail: () => {} })
      wx.cloud.uploadFile({ cloudPath: 'a.png', filePath: 'x' }).catch(() => {})
    }
  `
  assert.deepEqual(wxPromise.checkWxPromiseHandling(good), [])
  assert.equal(wxPromise.extractPromiseCalls(good).length, 4)
})

test('全仓库集成：miniprogram 下弹层 Promise 拒绝都已处理', () => {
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
  let callCount = 0
  for (const file of walk(MINI).filter(
    f => f.endsWith('.ts') && !f.endsWith('.d.ts')
  )) {
    const source = fs.readFileSync(file, 'utf8')
    callCount += wxPromise.extractPromiseCalls(source).length
    assert.deepEqual(
      wxPromise.checkWxPromiseHandling(source),
      [],
      path.relative(ROOT, file)
    )
  }
  assert.ok(callCount >= 40, `弹层调用数 ${callCount}`)

  // 探针：给真实页面注入未捕获的 await showModal，应立即报错
  const checkout = fs.readFileSync(
    path.join(MINI, 'pages', 'checkout', 'index.ts'),
    'utf8'
  )
  const probe = `Page({ async _probe() { const r: any = await wx.showModal({ title: 'x' }); return r } })\n`
  const probeProblems = wxPromise.checkWxPromiseHandling(probe + checkout)
  assert.equal(probeProblems.length, 1)
  assert.ok(probeProblems[0].includes('await wx.showModal'))
})
