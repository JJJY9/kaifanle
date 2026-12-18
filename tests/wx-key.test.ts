import { test } from 'node:test'
import assert from 'node:assert/strict'

declare const require: any
declare const __dirname: string

const fs = require('fs')
const path = require('path')
const ROOT = path.resolve(__dirname, '..', '..')
const wxKey = require('../../scripts/wx-key')

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      walk(full, out)
    } else if (full.endsWith('.wxml')) {
      out.push(full)
    }
  }
  return out
}

test('findKeyProblems 拒绝 wx:key="index" 与自定义的下标/项变量名', () => {
  const bad = wxKey.findKeyProblems(
    `<view wx:for="{{list}}" wx:key="index">{{item}}</view>`
  )
  assert.equal(bad.length, 1)
  assert.ok(bad[0].indexOf('wx:key="index"') > -1)

  const badAlias = wxKey.findKeyProblems(
    `<view wx:for="{{list}}" wx:for-index="i" wx:key="i">{{item}}</view>`
  )
  assert.equal(badAlias.length, 1)

  const badItem = wxKey.findKeyProblems(
    `<view wx:for="{{list}}" wx:key="item">{{item.name}}</view>`
  )
  assert.equal(badItem.length, 1)
  assert.ok(badItem[0].indexOf('item.item') > -1)

  const badCustomItem = wxKey.findKeyProblems(
    `<view wx:for="{{list}}" wx:for-item="row" wx:key="row">{{row.name}}</view>`
  )
  assert.equal(badCustomItem.length, 1)
})

test('findKeyProblems 拒绝动态表达式、空值与非法属性名', () => {
  const dynamic = wxKey.findKeyProblems(
    `<view wx:for="{{list}}" wx:key="{{item.id}}"></view>`
  )
  assert.equal(dynamic.length, 1)
  assert.ok(dynamic[0].indexOf('动态表达式') > -1)

  const empty = wxKey.findKeyProblems(`<view wx:for="{{list}}" wx:key=""></view>`)
  assert.equal(empty.length, 1)

  const invalid = wxKey.findKeyProblems(
    `<view wx:for="{{list}}" wx:key="a.b"></view>`
  )
  assert.equal(invalid.length, 1)
  assert.ok(invalid[0].indexOf('合法属性名') > -1)
})

test('findKeyProblems 放行 *this、唯一字段名与嵌套循环各自独立判断', () => {
  const ok = wxKey.findKeyProblems(
    `
    <view wx:for="{{lines}}" wx:key="*this">{{item}}</view>
    <view wx:for="{{dishes}}" wx:key="id">{{item.name}}</view>
    <view wx:for="{{rows}}" wx:for-index="i" wx:key="index">{{item.name}}</view>
    <view wx:for="{{rows}}" wx:for-item="row" wx:key="item">{{row.name}}</view>
  `
  )
  assert.deepEqual(ok, [])

  // 外层合法、内层误用下标变量仍能被发现
  const nested = wxKey.findKeyProblems(
    `
    <view wx:for="{{groups}}" wx:key="id">
      <view wx:for="{{item.items}}" wx:key="index">{{item}}</view>
    </view>
  `
  )
  assert.equal(nested.length, 1)
})

test('findKeyProblems 跳过注释与缺少 wx:key 的标签（缺失由 5.5 节负责）', () => {
  const source = `
    <!-- <view wx:for="{{list}}" wx:key="index"></view> -->
    <view wx:for="{{list}}">{{item}}</view>
    <view wx:key="index"></view>
  `
  assert.deepEqual(wxKey.findKeyProblems(source), [])
  assert.equal(wxKey.countWxForTags(source), 1)
})

test('全仓库 WXML 的 wx:key 取值均合法', () => {
  const problems: string[] = []
  let tags = 0
  for (const file of walk(path.join(ROOT, 'miniprogram'))) {
    const source = fs.readFileSync(file, 'utf8')
    tags += wxKey.countWxForTags(source)
    for (const problem of wxKey.findKeyProblems(source)) {
      problems.push(path.relative(ROOT, file) + ': ' + problem)
    }
  }
  assert.ok(tags > 0, '应扫描到 wx:for 标签')
  assert.deepEqual(problems, [])
})
