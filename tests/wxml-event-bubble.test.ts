import { test } from 'node:test'
import assert from 'node:assert/strict'

declare const require: any
declare const __dirname: string

const fs = require('fs')
const path = require('path')
const ROOT = path.resolve(__dirname, '..', '..')
const eventBubble = require('../../scripts/wxml-event-bubble')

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

test('嵌套同事件 bindtap 报错：内层必须用 catchtap 截断冒泡', () => {
  const bad = eventBubble.findEventBubbleProblems(
    `<view class="card" bindtap="onOpen">
      <view class="name">{{dish.name}}</view>
      <view class="fav" bindtap="onFavorite">收藏</view>
    </view>`
  )
  assert.equal(bad.length, 1)
  assert.ok(bad[0].indexOf('bindtap="onFavorite"') > -1)
  assert.ok(bad[0].indexOf('bindtap="onOpen"') > -1)

  const okCatch = eventBubble.findEventBubbleProblems(
    `<view class="card" bindtap="onOpen">
      <view class="fav" catchtap="onFavorite">收藏</view>
    </view>`
  )
  assert.deepEqual(okCatch, [])

  const okColon = eventBubble.findEventBubbleProblems(
    `<view class="card" bind:tap="onOpen">
      <view class="fav" catch:tap="onFavorite">收藏</view>
    </view>`
  )
  assert.deepEqual(okColon, [])
})

test('bindtap 与 bind:tap 归一化为同一事件；中间有 catch 边界则放行', () => {
  const mixed = eventBubble.findEventBubbleProblems(
    `<view bindtap="onOpen">
      <view bind:tap="onInner">内部</view>
    </view>`
  )
  assert.equal(mixed.length, 1)

  // 弹层遮罩 bindtap 关闭 + sheet 容器 catchtap 盾牌：内部按钮的冒泡被盾牌挡住
  const shield = eventBubble.findEventBubbleProblems(
    `<view class="mask" bindtap="onClose">
      <view class="sheet" catchtap="noop">
        <view class="plus" bindtap="onPlus">+</view>
        <view class="confirm" bindtap="onConfirm">加购</view>
      </view>
    </view>`
  )
  assert.deepEqual(shield, [])

  // 盾牌只挡更外层，盾牌内部再嵌套 bindtap 仍要报
  const underShield = eventBubble.findEventBubbleProblems(
    `<view class="mask" bindtap="onClose">
      <view class="sheet" catchtap="noop">
        <view class="row" bindtap="onRow">
          <view class="btn" bindtap="onBtn">点我</view>
        </view>
      </view>
    </view>`
  )
  assert.equal(underShield.length, 1)
})

test('长按事件同样检查冒泡；不同事件互不干扰', () => {
  const badLong = eventBubble.findEventBubbleProblems(
    `<view bindlongpress="onCopyOrder">
      <view bindlongpress="onCopyDish">菜</view>
    </view>`
  )
  assert.equal(badLong.length, 1)
  assert.ok(badLong[0].indexOf('longpress') > -1)

  const okDifferent = eventBubble.findEventBubbleProblems(
    `<view class="active-order" bindtap="onTap" bindlongpress="onCopyActiveOrder">
      <view class="msg" bindlongpress="onCopyMessage">留言</view>
    </view>`
  )
  assert.equal(okDifferent.length, 1)
  assert.ok(okDifferent[0].indexOf('onCopyMessage') > -1)
  assert.ok(okDifferent[0].indexOf('bindlongpress="onCopyActiveOrder"') > -1)

  // 外层 bindtap + 内层 bindlongpress 是不同事件，不报
  const okMixed = eventBubble.findEventBubbleProblems(
    `<view class="card" bindtap="onOpen">
      <view class="msg" bindlongpress="onCopyMessage">留言</view>
    </view>`
  )
  assert.deepEqual(okMixed, [])

  // 外层 catchlongpress 截断后，内层 bindlongpress 不会传出去
  const okCatchLong = eventBubble.findEventBubbleProblems(
    `<view bindlongpress="onCopyWish">
      <view class="actions" catchlongpress="onActions">
        <view bindlongpress="onActionA">A</view>
      </view>
    </view>`
  )
  assert.deepEqual(okCatchLong, [])
})

test('同一元素同时 bind 与 catch、重复 bind 一并报错', () => {
  const both = eventBubble.findEventBubbleProblems(
    `<view bindtap="onA" catchtap="onB">x</view>`
  )
  assert.equal(both.length, 1)
  assert.ok(both[0].indexOf('同时写了') > -1)

  const dup = eventBubble.findEventBubbleProblems(
    `<view bindtap="onA" bind:tap="onB">x</view>`
  )
  assert.equal(dup.length, 1)
  assert.ok(dup[0].indexOf('重复绑定') > -1)
})

test('capture-bind 属捕获阶段监听不误报；capture-catch 按 catch 边界重置', () => {
  const capture = eventBubble.findEventBubbleProblems(
    `<view capture-bind:tap="onTrack">
      <view bindtap="onBtn">按钮</view>
    </view>`
  )
  assert.deepEqual(capture, [])

  const captureCatch = eventBubble.findEventBubbleProblems(
    `<view bindtap="onOuter">
      <view capture-catch:tap="onShield">
        <view bindtap="onInner">内部</view>
      </view>
    </view>`
  )
  assert.deepEqual(captureCatch, [])

  // mut-bind 也会冒泡，同样参与检查
  const mut = eventBubble.findEventBubbleProblems(
    `<view bindtap="onOuter">
      <view mut-bind:tap="onInner">内部</view>
    </view>`
  )
  assert.equal(mut.length, 1)
})

test('注释中的绑定不参与；动态绑定按已绑定处理；计数只统计冒泡事件', () => {
  const commented = eventBubble.findEventBubbleProblems(
    `<!-- <view bindtap="onOuter"><view bindtap="onInner"></view></view> -->
     <view bindtap="onOuter"><view catchtap="onInner"></view></view>`
  )
  assert.deepEqual(commented, [])

  const dynamic = eventBubble.findEventBubbleProblems(
    `<view bindtap="onOuter"><view bindtap="{{innerFn}}">内部</view></view>`
  )
  assert.equal(dynamic.length, 1)

  const source = `
    <view bindtap="a" catchtap="b"></view>
    <view bindlongpress="c"></view>
    <input bindinput="d" bindconfirm="e" />
    <view bind:tap="f"></view>
  `
  assert.equal(eventBubble.countEventBindings(source), 4)
})

test('全仓库 WXML 无嵌套同事件冒泡绑定冲突', () => {
  const problems: string[] = []
  let bindings = 0
  for (const file of walk(path.join(ROOT, 'miniprogram'))) {
    const source = fs.readFileSync(file, 'utf8')
    bindings += eventBubble.countEventBindings(source)
    for (const problem of eventBubble.findEventBubbleProblems(source)) {
      problems.push(path.relative(ROOT, file) + ': ' + problem)
    }
  }
  assert.ok(bindings > 0, '应扫描到冒泡事件绑定')
  assert.deepEqual(problems, [])
})
