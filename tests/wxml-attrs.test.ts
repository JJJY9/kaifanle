import { test } from 'node:test'
import assert from 'node:assert/strict'

declare const require: any
declare const __dirname: string

const fs = require('fs')
const path = require('path')
const ROOT = path.resolve(__dirname, '..', '..')
const wxmlAttrs = require('../../scripts/wxml-attrs')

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

test('parseWxmlTags 解析带引号属性、多行属性与注释，行号保持准确', () => {
  const wxml = [
    '<!-- <view bad-attr="1"></view> -->',
    '<view',
    '  class="a {{x > 1 ? \'b\' : \'\'}}"',
    '  data-id="{{item.id}}"',
    '  bindtap="onTap"',
    '>',
    '  <image mode="aspectFill" src="{{url}}" />',
    '</view>'
  ].join('\n')
  const tags = wxmlAttrs.parseWxmlTags(wxml)
  assert.equal(tags.length, 2)
  assert.equal(tags[0].name, 'view')
  assert.equal(tags[0].line, 2)
  assert.deepEqual(
    tags[0].attrs.map((a: any) => a.name),
    ['class', 'data-id', 'bindtap']
  )
  assert.equal(tags[0].attrs[0].line, 3)
  assert.equal(tags[0].attrs[0].value, "a {{x > 1 ? 'b' : ''}}")
  assert.equal(tags[1].name, 'image')
  assert.equal(tags[1].selfClosing, true)
  assert.equal(tags[1].line, 7)
})

test('合法常见写法全部通过', () => {
  const wxml = `
    <view class="card" id="top" style="color: red" hidden="{{hide}}" data-index="{{index}}" bindtap="onTap" catch:touchmove="noop" bind:longpress="onLong" capture-bind:tap="cap" mut-bind:tap="mut">
      <view wx:if="{{open}}" wx:else generic:custom-prop="x"></view>
      <view wx:for="{{list}}" wx:for-item="row" wx:for-index="idx" wx:key="id">{{row.name}}</view>
      <image src="{{a}}" mode="widthFix" lazy-load binderror="onErr" bind:load="onLoad" />
      <input value="{{v}}" type="digit" confirm-type="done" placeholder-class="ph" maxlength="20" bindinput="onInput" bindconfirm="onConfirm" adjust-position="{{false}}" />
      <picker mode="date" value="{{d}}" start="2026-01-01" end="2026-12-31" fields="day" bindchange="onDate" />
      <scroll-view scroll-y scroll-into-view="{{top}}" scroll-with-animation enhanced show-scrollbar="{{false}}" refresher-enabled bindrefresherrefresh="onRefresh" bindscrolltolower="onMore" />
      <switch checked="{{on}}" color="#FF6B35" bindchange="onToggle" />
      <button open-type="share" form-type="submit" size="mini" type="primary" hover-class="none" bindgetphonenumber="onPhone">OK</button>
      <textarea auto-height placeholder="说点什么" maxlength="200" show-confirm-bar="{{false}}" bindblur="onBlur" />
      <slot name="head"></slot>
    </view>
  `
  assert.deepEqual(wxmlAttrs.checkWxmlAttributes(wxml), [])
})

test('拼错的属性名与 wx 指令按行号报出', () => {
  const wxml = `<view
  classs="card"
  wx:iff="{{show}}"
  data-="x"
>
  <input max-length="20" />
</view>`
  const problems = wxmlAttrs.checkWxmlAttributes(wxml)
  assert.equal(problems.length, 4, problems.join('\n'))
  assert.ok(/第 2 行 <view> 的属性 "classs"/.test(problems[0]), problems[0])
  assert.ok(/第 3 行 <view> 的指令 "wx:iff"/.test(problems[1]), problems[1])
  assert.ok(/第 4 行 <view> 的 "data-"/.test(problems[2]), problems[2])
  assert.ok(/第 6 行 <input> 的属性 "max-length"/.test(problems[3]), problems[3])
})

test('事件名大小写错误与未知事件被报出，合法绑定写法通过', () => {
  const wxml = `<view bindTap="onTap" bind:tapp="onTapp" catchTap="onCatch" catch:tap="ok" bind:="bad"></view>`
  const problems = wxmlAttrs.checkWxmlAttributes(wxml)
  assert.equal(problems.length, 4, problems.join('\n'))
  assert.ok(/事件名 "Tap"/.test(problems[0]), problems[0])
  assert.ok(/内置事件 "tapp"/.test(problems[1]), problems[1])
  assert.ok(/事件名 "Tap"/.test(problems[2]), problems[2])
  assert.ok(/缺少事件名/.test(problems[3]), problems[3])
})

test('封闭枚举属性只校验静态取值，{{}} 取值跳过', () => {
  const wxml = `<view>
  <image mode="widthfix" />
  <image mode="aspectFill" />
  <image mode="{{mode}}" />
  <input type="tel" confirm-type="enter" />
  <picker mode="datetime" />
  <button open-type="getPhoneNumber" type="warn" size="big" />
</view>`
  const problems = wxmlAttrs.checkWxmlAttributes(wxml)
  assert.equal(problems.length, 5, problems.join('\n'))
  assert.ok(/<image> 的 mode 取值 "widthfix"/.test(problems[0]), problems[0])
  assert.ok(/<input> 的 type 取值 "tel"/.test(problems[1]), problems[1])
  assert.ok(/<input> 的 confirm-type 取值 "enter"/.test(problems[2]), problems[2])
  assert.ok(/<picker> 的 mode 取值 "datetime"/.test(problems[3]), problems[3])
  assert.ok(/<button> 的 size 取值 "big"/.test(problems[4]), problems[4])
})

test('枚举值多关键字或含 {{}} 时不误报', () => {
  const wxml = `<image mode="{{ big ? 'aspectFit' : 'aspectFill' }}" />
  <view bindtap="noop"></view>`
  assert.deepEqual(wxmlAttrs.checkWxmlAttributes(wxml), [])
})

test('自定义组件标签跳过属性校验，未列白名单的内置标签只查全局/事件', () => {
  const wxml = `<dish-card dish="{{dish}}" favorite="{{fav}}" bind:action="noop" />
  <map latitude="{{lat}}" longitude="{{lng}}" enable-3D="{{flag}}" bindmarkertap="onMark" />
  <map bind:tapp="typo" unknown-attr="x" />`
  const problems = wxmlAttrs.checkWxmlAttributes(wxml, ['dish-card'])
  assert.equal(problems.length, 1, problems.join('\n'))
  assert.ok(/内置事件 "tapp"/.test(problems[0]), problems[0])
})

test('真实仓库：全部 WXML 内置组件属性、事件与枚举取值通过校验', () => {
  const miniRoot = path.join(ROOT, 'miniprogram')
  const appJson = JSON.parse(
    fs.readFileSync(path.join(miniRoot, 'app.json'), 'utf8')
  )
  const globalComponents = appJson.usingComponents || {}
  let checked = 0
  let tagCount = 0
  for (const file of walk(miniRoot)) {
    if (!file.endsWith('.wxml')) {
      continue
    }
    const rel = path.relative(miniRoot, file).replace(/\\/g, '/')
    const jsonPath = file.replace(/\.wxml$/, '.json')
    let own = {}
    if (fs.existsSync(jsonPath)) {
      own = JSON.parse(fs.readFileSync(jsonPath, 'utf8')).usingComponents || {}
    }
    const declared = Object.assign({}, globalComponents, own)
    const source = fs.readFileSync(file, 'utf8')
    tagCount += wxmlAttrs.parseWxmlTags(source).length
    checked += wxmlAttrs.countCheckedAttributes(source, declared)
    assert.deepEqual(
      wxmlAttrs.checkWxmlAttributes(source, declared),
      [],
      `${rel}: 存在非法 WXML 属性`
    )
  }
  assert.ok(tagCount > 1000, `WXML 标签解析总数异常: ${tagCount}`)
  assert.ok(checked > 2000, `受检属性总数异常: ${checked}`)
})
