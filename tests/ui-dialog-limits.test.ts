import { test } from 'node:test'
import assert from 'node:assert/strict'

declare const require: any
declare const __dirname: string

const fs = require('fs')
const path = require('path')
const ROOT = path.resolve(__dirname, '..', '..')
const MINI = path.join(ROOT, 'miniprogram')
const uiDialogLimits = require('../../scripts/ui-dialog-limits')

test('displayWidth 与非插值字符串字面量解析', () => {
  assert.equal(uiDialogLimits.displayWidth('已添加'), 3)
  assert.equal(uiDialogLimits.displayWidth('OK'), 1)
  assert.equal(uiDialogLimits.displayWidth('好OK'), 2)
  assert.equal(uiDialogLimits.displayWidth(''), 0)

  assert.equal(uiDialogLimits.parseStringLiteral("'继续下单'"), '继续下单')
  assert.equal(uiDialogLimits.parseStringLiteral('"a\\"b"'), 'a"b')
  assert.equal(uiDialogLimits.parseStringLiteral('`纯模板`'), '纯模板')
  assert.equal(uiDialogLimits.parseStringLiteral("'上架' as const"), '上架')
  assert.equal(uiDialogLimits.parseStringLiteral('(`括号`)'), '括号')
  // 插值、拼接、标识符都无法静态确定
  assert.equal(uiDialogLimits.parseStringLiteral('`共 ${n} 单`'), null)
  assert.equal(uiDialogLimits.parseStringLiteral("'a' + 'b'"), null)
  assert.equal(uiDialogLimits.parseStringLiteral('action'), null)
})

test('wx.showActionSheet itemList 最多 6 项且不能为空', () => {
  const ok6 = `
    Page({
      go() {
        wx.showActionSheet({ itemList: ['a', 'b', 'c', 'd', 'e', 'f'] })
      }
    })
  `
  assert.deepEqual(uiDialogLimits.checkDialogLimits(ok6), [])

  const bad7 = `
    Page({
      go() {
        wx.showActionSheet({
          itemList: ['a', 'b', 'c', 'd', 'e', 'f', 'g']
        })
      }
    })
  `
  const problems = uiDialogLimits.checkDialogLimits(bad7)
  assert.equal(problems.length, 1)
  assert.ok(problems[0].includes('7 项'))
  assert.ok(problems[0].includes('6'))

  const empty = `wx.showActionSheet({ itemList: [] })`
  const emptyProblems = uiDialogLimits.checkDialogLimits(empty)
  assert.equal(emptyProblems.length, 1)
  assert.ok(emptyProblems[0].includes('为空数组'))

  // 尾随逗号不计成额外元素
  const trailing = `wx.showActionSheet({ itemList: ['a', 'b', 'c', 'd', 'e', 'f',] })`
  assert.deepEqual(uiDialogLimits.checkDialogLimits(trailing), [])
})

test('showActionSheet 支持同文件 const 常量、concat 拼接与条件分支，动态值跳过', () => {
  const constSeven = `
    const ITEMS = ['a', 'b', 'c', 'd', 'e', 'f', 'g']
    Page({ go() { wx.showActionSheet({ itemList: ITEMS }) } })
  `
  assert.equal(uiDialogLimits.checkDialogLimits(constSeven).length, 1)

  const replyOk = `
    const REPLY_PHRASES = ['收到', '安排上', '再等等']
    Page({
      go() {
        wx.showActionSheet({ itemList: REPLY_PHRASES.concat('自己写') })
      }
    })
  `
  assert.deepEqual(uiDialogLimits.checkDialogLimits(replyOk), [])

  const concatOver = `
    const BASE = ['1', '2', '3', '4', '5']
    Page({
      go() {
        wx.showActionSheet({ itemList: BASE.concat('6', '7') })
      }
    })
  `
  const concatProblems = uiDialogLimits.checkDialogLimits(concatOver)
  assert.equal(concatProblems.length, 1)
  assert.ok(concatProblems[0].includes('7 项'))

  const ternary = `
    Page({
      go(flag: boolean) {
        wx.showActionSheet({
          itemList: flag ? ['1', '2', '3', '4', '5', '6', '7'] : ['1']
        })
      }
    })
  `
  const ternaryProblems = uiDialogLimits.checkDialogLimits(ternary)
  assert.equal(ternaryProblems.length, 1)
  assert.ok(ternaryProblems[0].includes('7 项'))

  // 动态值（成员访问 / 展开 / 函数调用）无法静态确定，跳过不误报
  const dynamic = `
    Page({
      go(page: any, extra: string[]) {
        wx.showActionSheet({ itemList: page.items })
        wx.showActionSheet({ itemList: [...extra, 'a'] })
        const list = extra.map(x => x)
        list.push('more')
        wx.showActionSheet({ itemList: list })
      }
    })
  `
  assert.deepEqual(uiDialogLimits.checkDialogLimits(dynamic), [])
})

test('wx.showModal 的 confirmText / cancelText 最多 4 个字符', () => {
  const ok = `
    Page({
      async go(next: boolean) {
        await wx.showModal({
          title: '确认',
          content: '内容',
          confirmText: '继续下单',
          cancelText: '再想想'
        })
        await wx.showModal({ confirmText: next ? '休息' : '营业', cancelText: '算了' })
        await wx.showModal({ confirmText: 'Continue', cancelText: 'OK' })
      }
    })
  `
  assert.deepEqual(uiDialogLimits.checkDialogLimits(ok), [])

  const bad = `
    Page({
      async go() {
        await wx.showModal({ confirmText: '继续下单吧', cancelText: '再看看哦哦' })
      }
    })
  `
  const problems = uiDialogLimits.checkDialogLimits(bad)
  assert.equal(problems.length, 2)
  assert.ok(problems.some((p: string) => p.includes('confirmText')))
  assert.ok(problems.some((p: string) => p.includes('cancelText')))

  const constBad = `
    const ACTION = '立即提交订单'
    Page({ async go() { await wx.showModal({ confirmText: ACTION, cancelText: '算了' }) } })
  `
  const constProblems = uiDialogLimits.checkDialogLimits(constBad)
  assert.equal(constProblems.length, 1)
  assert.ok(constProblems[0].includes('confirmText'))

  // 变量按钮文字无法静态确定时跳过
  const dynamic = `
    Page({ async go(action: string) { await wx.showModal({ confirmText: action }) } })
  `
  assert.deepEqual(uiDialogLimits.checkDialogLimits(dynamic), [])
})

test('wx.showToast 带图标时 title 最多 7 个汉字，duration 上限 10000ms', () => {
  const ok = `
    Page({
      go() {
        wx.showToast({ title: '已收藏' })
        wx.showToast({ title: '这是一条很长的无图标提示文字', icon: 'none' })
        wx.showToast({ title: '已保存', icon: 'success', duration: 10000 })
        wx.showToast({ title: String('x').slice(0, 40), icon: 'none' })
      }
    })
  `
  assert.deepEqual(uiDialogLimits.checkDialogLimits(ok), [])

  const bad = `
    const ICON = 'success'
    Page({
      go() {
        wx.showToast({ title: '这是一条没有指定图标的超长提示' })
        wx.showToast({ title: '这是一条指定了成功图标的超长提示', icon: 'error' })
        wx.showToast({ title: '这是一条常量图标的超长提示文字', icon: ICON })
        wx.showToast({ title: '已保存', icon: 'none', duration: 12000 })
      }
    })
  `
  const problems = uiDialogLimits.checkDialogLimits(bad)
  assert.equal(problems.length, 4)
  assert.equal(problems.filter((p: string) => p.includes('title')).length, 3)
  assert.ok(problems.some((p: string) => p.includes('duration')))

  // icon 是动态变量时无法确定是否带图标，跳过 title 上限检查
  const dynamicIcon = `
    Page({
      go(icon: string) {
        wx.showToast({ title: '这是一条很长很长的提示文字', icon })
      }
    })
  `
  assert.deepEqual(uiDialogLimits.checkDialogLimits(dynamicIcon), [])
})

test('wx.showLoading 的 title 最多 7 个汉字', () => {
  assert.deepEqual(
    uiDialogLimits.checkDialogLimits(`wx.showLoading({ title: '正在加载中' })`),
    []
  )
  const problems = uiDialogLimits.checkDialogLimits(
    `wx.showLoading({ title: '正在加载很多很多的内容', mask: true })`
  )
  assert.equal(problems.length, 1)
  assert.ok(problems[0].includes('showLoading'))
})

test('注释、字符串、模板与正则里的假调用不参与检查，引号正则不破坏后续解析', () => {
  const source = `
    // wx.showActionSheet({ itemList: ['1', '2', '3', '4', '5', '6', '7'] })
    /* wx.showModal({ confirmText: '这是一个超过四个字的按钮' }) */
    const tip = "wx.showToast({ title: '这是一条字符串里的假调用提示' })"
    const tpl = \`文字 wx.showLoading({ title: '模板里的假调用文字内容' }) \${1}\`
    Page({
      go() {
        const re = /"/g
        wx.showToast({ title: '已保存', icon: 'none' })
        wx.showToast({ title: '这是一条真正的超长提示文字' })
      }
    })
  `
  const calls = uiDialogLimits.extractDialogCalls(source)
  assert.equal(calls.length, 2)
  const problems = uiDialogLimits.checkDialogLimits(source)
  assert.equal(problems.length, 1)
  assert.ok(problems[0].includes('真正的超长提示'))
  assert.ok(problems[0].includes('第 10 行'))
})

test('全仓库集成：miniprogram 下所有弹层调用都在微信参数上限内', () => {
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
    callCount += uiDialogLimits.countDialogCalls(source)
    assert.deepEqual(
      uiDialogLimits.checkDialogLimits(source),
      [],
      path.relative(ROOT, file)
    )
  }
  assert.ok(callCount >= 300, `弹层调用数 ${callCount}`)

  // 探针：给真实页面注入一个 7 项 itemList 和一个过长 confirmText，应立即报错
  const checkout = fs.readFileSync(
    path.join(MINI, 'pages', 'checkout', 'index.ts'),
    'utf8'
  )
  const probe =
    "Page({ _probe() { wx.showActionSheet({ itemList: ['1','2','3','4','5','6','7'] }) } })\n" +
    "Page({ _probe2() { wx.showModal({ confirmText: '这是一个太长的按钮' }) } })\n"
  const probeProblems = uiDialogLimits.checkDialogLimits(probe + checkout)
  assert.equal(probeProblems.length, 2)
  assert.ok(probeProblems.some((p: string) => p.includes('7 项')))
  assert.ok(probeProblems.some((p: string) => p.includes('confirmText')))
})
