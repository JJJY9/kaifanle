import { test } from 'node:test'
import assert from 'node:assert/strict'

declare const require: any
declare const __dirname: string

const fs = require('fs')
const path = require('path')
const ROOT = path.resolve(__dirname, '..', '..')
const literalBool = require('../../scripts/wxml-literal-bool')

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

test('布尔属性静态写 "false" 报错：字符串按 true 处理', () => {
  const bad = literalBool.checkWxmlLiteralBool(
    `<switch checked="false" />`
  )
  assert.equal(bad.length, 1)
  assert.ok(bad[0].indexOf('checked="false"') > -1)
  assert.ok(bad[0].indexOf('{{false}}') > -1)

  const multi = literalBool.checkWxmlLiteralBool(
    [
      '<button disabled="false">点我</button>',
      '<view hidden="false">内容</view>',
      '<scroll-view scroll-y="false" show-scrollbar="FALSE"></scroll-view>'
    ].join('\n')
  )
  assert.equal(multi.length, 4)
  assert.ok(multi[0].indexOf('第 1 行') > -1)
  assert.ok(multi[1].indexOf('<view>') > -1)
  assert.ok(multi[1].indexOf('hidden') > -1)
  // 大小写不同的 FALSE 同样按真值处理
  assert.ok(multi[3].indexOf('show-scrollbar') > -1)
})

test('布尔属性绑定值、简写与静态 "true" 均放行', () => {
  const ok = literalBool.checkWxmlLiteralBool(
    `
    <switch checked="{{false}}" disabled="{{form.disabled}}" />
    <scroll-view scroll-y show-scrollbar="{{false}}" enhanced></scroll-view>
    <view hidden>隐藏</view>
    <button plain="true" loading>按钮</button>
    <view data-open="false" class="x">插槽</view>
    <input password="{{false}}" />
  `
  )
  assert.deepEqual(ok, [])
})

test('wx:if / wx:elif / wx:for 未包 {{ }} 报错并带行号', () => {
  const bad = literalBool.checkWxmlLiteralBool(
    [
      '<view wx:if="false">A</view>',
      '<view wx:if="showList">B</view>',
      '<view wx:elif="count &gt; 1">C</view>',
      '<view wx:for="list">{{item}}</view>',
      '<view wx:if="">D</view>'
    ].join('\n')
  )
  assert.equal(bad.length, 5)
  assert.ok(bad[0].indexOf('第 1 行') > -1)
  assert.ok(bad[0].indexOf('恒为真') > -1)
  assert.ok(bad[2].indexOf('第 3 行') > -1)
  assert.ok(bad[2].indexOf('恒为真') > -1)
  assert.ok(bad[3].indexOf('逐字符') > -1)
  assert.ok(bad[4].indexOf('恒为假') > -1)

  const ok = literalBool.checkWxmlLiteralBool(
    `
    <view wx:if="{{show}}" wx:elif='{{x === "false"}}'>{{label}}</view>
    <view wx:for="{{list}}" wx:key="id">{{item}}</view>
  `
  )
  assert.deepEqual(ok, [])
})

test('自定义组件标签跳过布尔属性规则，但全局条件指令仍校验', () => {
  const custom = { 'dish-card': '/components/dish-card/index' }
  const ok = literalBool.checkWxmlLiteralBool(
    `<dish-card show="false" disabled="false" />`,
    custom
  )
  assert.deepEqual(ok, [])

  const bad = literalBool.checkWxmlLiteralBool(
    `<dish-card show="false" wx:if="ready" />`,
    custom
  )
  assert.equal(bad.length, 1)
  assert.ok(bad[0].indexOf('wx:if') > -1)
})

test('多行属性行号准确，注释内容不参与匹配', () => {
  const source = [
    '<!-- <switch checked="false" /> -->',
    '<view',
    '  class="row"',
    '  wx:if="visible"',
    '>',
    '  <switch',
    '    checked="false"',
    '    bindchange="onToggle"',
    '  />',
    '</view>'
  ].join('\n')
  const problems = literalBool.checkWxmlLiteralBool(source)
  assert.equal(problems.length, 2)
  assert.ok(problems[0].indexOf('第 4 行') > -1)
  assert.ok(problems[1].indexOf('第 7 行') > -1)
})

test('全仓库 WXML 集成扫描：0 问题且解析到受检属性', () => {
  const miniprogram = path.join(ROOT, 'miniprogram')
  const files = walk(miniprogram)
  assert.ok(files.length > 0)
  let checked = 0
  for (const file of files) {
    const jsonPath = file.replace(/\.wxml$/, '.json')
    let ownComponents = {}
    if (fs.existsSync(jsonPath)) {
      try {
        ownComponents =
          JSON.parse(fs.readFileSync(jsonPath, 'utf8')).usingComponents || {}
      } catch (e) {
        ownComponents = {}
      }
    }
    const source = fs.readFileSync(file, 'utf8')
    checked += literalBool.countCheckedLiteralBoolAttrs(source, ownComponents)
    const problems = literalBool.checkWxmlLiteralBool(source, ownComponents)
    assert.deepEqual(
      problems,
      [],
      `${path.relative(ROOT, file)}: ${problems.join('; ')}`
    )
  }
  assert.ok(checked > 50, `受检属性过少: ${checked}`)
})
