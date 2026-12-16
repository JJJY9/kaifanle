import { test } from 'node:test'
import assert from 'node:assert/strict'

declare const require: any
declare const __dirname: string

const fs = require('fs')
const path = require('path')
const ROOT = path.resolve(__dirname, '..', '..')
const wxmlRefs = require('../../scripts/wxml-refs')

function walk(dir: string, out: string[] = []): string[] {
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

test('extractEventHandlers 识别常见绑定写法并跳过动态/注释内容', () => {
  const source = `
    <!-- <view bindtap="commented"></view> -->
    <view bindtap="onTap" data-id="1"></view>
    <input bind:input="onInput" catch:tap='onCatch' />
    <view bindlongpress="onLong"></view>
    <view bindtap="{{dynamicHandler}}"></view>
    <view bindtap="onConfirm" catchtap="onDismiss"></view>
  `
  const list = wxmlRefs.extractEventHandlers(source)
  const names = list.map((item: any) => item.type + '=' + item.handler)
  assert.deepEqual(names, [
    'bindtap=onTap',
    'bind:input=onInput',
    'catch:tap=onCatch',
    'bindlongpress=onLong',
    'bindtap=onConfirm',
    'catchtap=onDismiss'
  ])
})

test('checkWxmlRefs 事件处理函数必须在对应 TS 中定义为方法或属性', () => {
  const wxml = `<view bindtap="onTap" catchtap="onClose"></view>`
  const defined = `
    Page({
      onTap(e: any) {},
      onClose: function (e: any) {}
    })
  `
  assert.deepEqual(wxmlRefs.checkWxmlRefs(wxml, defined), [])

  // 前缀相同的其它方法不能顶替缺失的处理函数定义
  const similar = `
    Page({
      onTap(e: any) {},
      onTapAfter() {}
    })
  `
  const problems = wxmlRefs.checkWxmlRefs(wxml, similar)
  assert.equal(problems.length, 1)
  assert.ok(problems[0].indexOf('onClose') > -1)

  // this.onClose(...) 只是调用，不能当成定义
  const callOnly = `
    Page({
      onTap(e: any) { this.onClose() }
    })
  `
  assert.equal(
    wxmlRefs.checkWxmlRefs(`<view catchtap="onClose"></view>`, callOnly).length,
    1
  )
})

test('findLoopsWithoutKey 要求 wx:for 带 wx:key', () => {
  assert.deepEqual(
    wxmlRefs.findLoopsWithoutKey(
      `<view wx:for="{{list}}" wx:key="id">{{item.name}}</view>`
    ),
    []
  )
  const missing = wxmlRefs.findLoopsWithoutKey(
    `<view wx:for="{{list}}" wx:for-item="row">{{row.name}}</view>`
  )
  assert.equal(missing.length, 1)
  assert.ok(missing[0].indexOf('wx:for') > -1)
  const selfClosing = wxmlRefs.findLoopsWithoutKey(
    `<my-item wx:for="{{list}}" wx:for-index="i" />`
  )
  assert.equal(selfClosing.length, 1)
  assert.deepEqual(
    wxmlRefs.findLoopsWithoutKey(
      `<!-- <view wx:for="{{x}}"></view> --><view>普通</view>`
    ),
    []
  )
})

test('仓库内全部 WXML 事件处理函数与 wx:for 键校验通过', () => {
  const files = walk(path.join(ROOT, 'miniprogram')).filter((file: string) =>
    file.endsWith('.wxml')
  )
  let handlerTotal = 0
  files.forEach((file: string) => {
    const tsPath = file.replace(/\.wxml$/, '.ts')
    if (!fs.existsSync(tsPath)) {
      return
    }
    const wxml = fs.readFileSync(file, 'utf8')
    handlerTotal += wxmlRefs.extractEventHandlers(wxml).length
    const problems = wxmlRefs.checkWxmlRefs(wxml, fs.readFileSync(tsPath, 'utf8'))
    assert.deepEqual(
      problems,
      [],
      `${path.relative(ROOT, file)}: ${problems.join('; ')}`
    )
  })
  assert.ok(handlerTotal > 100, `事件绑定总数异常: ${handlerTotal}`)
})
