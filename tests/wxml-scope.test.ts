import { test } from 'node:test'
import assert from 'node:assert/strict'

declare const require: any
declare const __dirname: string

const fs = require('fs')
const path = require('path')
const ROOT = path.resolve(__dirname, '..', '..')
const wxmlScope = require('../../scripts/wxml-scope')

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

test('checkWxmlScope 默认循环变量在自身元素属性、子节点与嵌套外层都可用', () => {
  const ts = `Page({ data: { list: [], groups: [] } })`
  const ok = `
    <view wx:for="{{list}}" wx:key="id" class="row-{{index}}" data-id="{{item.id}}">
      <text>{{item.name}} · {{index}}</text>
    </view>
    <view wx:for="{{groups}}" wx:key="id">
      <view wx:for="{{item.children}}" wx:key="id">{{item.title}} / {{index}}</view>
      <text>{{index}}</text>
    </view>
  `
  assert.deepEqual(wxmlScope.checkWxmlScope(ok, ts), [])
})

test('checkWxmlScope 报出改名循环里残留的旧变量 item / index', () => {
  const ts = `Page({ data: { dishes: [] } })`
  const bad = `
    <view wx:for="{{dishes}}" wx:for-item="dish" wx:for-index="idx" wx:key="id" class="card-{{item.on}}">
      <text>{{dish.name}}</text>
      <text>{{item.price}} {{index}}</text>
    </view>
  `
  const problems = wxmlScope.checkWxmlScope(bad, ts)
  assert.equal(problems.length, 3)
  assert.ok(problems[0].indexOf('属性 class') > -1 && problems[0].indexOf('{{item}}') > -1)
  assert.ok(problems[1].indexOf('文本') > -1 && problems[1].indexOf('{{item}}') > -1)
  assert.ok(problems[2].indexOf('{{index}}') > -1)
  assert.ok(problems[0].indexOf('wx:for 默认的 item/index 只在循环内有效') > -1)
  // 改名循环里引用的另一个自定义别名 dish 缺少作用域时提示别名只在循环内有效
  const stray = `<view wx:for="{{dishes}}" wx:for-item="dish">{{dish.name}}</view><view>{{dish.name}}</view>`
  const strayProblems = wxmlScope.checkWxmlScope(stray, ts)
  assert.equal(strayProblems.length, 1)
  assert.ok(strayProblems[0].indexOf('dish 是 wx:for-item/wx:for-index 别名') > -1)
})

test('checkWxmlScope 循环外引用 item / index 报错，但 TS data 里确有同名字段时放行', () => {
  const ts = `Page({ data: { list: [] } })`
  assert.equal(
    wxmlScope.checkWxmlScope(`<view wx:if="{{index > 0}}">{{item}}</view>`, ts).length,
    2
  )
  assert.deepEqual(
    wxmlScope.checkWxmlScope(
      `<view wx:if="{{index > 0}}">{{item}}</view>`,
      `Page({ data: { list: [], index: 0, item: '' } })`
    ),
    []
  )
})

test('checkWxmlScope wx:for 表达式在外层作用域求值，子节点继承外层别名', () => {
  const ts = `Page({ data: { groups: [] } })`
  const ok = `
    <view wx:for="{{groups}}" wx:for-item="group" wx:key="id">
      <view wx:for="{{group.items}}" wx:for-item="dish" wx:key="id">
        {{group.title}} - {{dish.name}} - {{index}}
      </view>
    </view>
  `
  assert.deepEqual(wxmlScope.checkWxmlScope(ok, ts), [])
  // wx:for 表达式不能引用本元素才绑定的别名
  const bad = `<view wx:for="{{group.items}}" wx:for-item="group">{{group.name}}</view>`
  const problems = wxmlScope.checkWxmlScope(bad, ts)
  assert.equal(problems.length, 1)
  assert.ok(problems[0].indexOf('属性 wx:for') > -1 && problems[0].indexOf('{{group}}') > -1)
})

test('checkWxmlScope wxs module 可读，未声明的 module 报错', () => {
  const ts = `Page({ data: { rows: [] } })`
  const ok = `<wxs src="../../wxs/fmt.wxs" module="fmt"></wxs>
    <view wx:for="{{rows}}" wx:key="id">{{fmt.money(item.price)}}</view>`
  assert.deepEqual(wxmlScope.checkWxmlScope(ok, ts), [])
  const bad = `<view wx:for="{{rows}}" wx:key="id">{{format.money(item.price)}}</view>`
  const problems = wxmlScope.checkWxmlScope(bad, ts)
  assert.equal(problems.length, 1)
  assert.ok(problems[0].indexOf('{{format}}') > -1)
})

test('checkWxmlScope 校验 wx:for-item / wx:for-index 别名：空值、插值、非法名与同名', () => {
  const ts = `Page({ data: { rows: [] } })`
  const base = `<view wx:for="{{rows}}" wx:key="id"`
  const empty = wxmlScope.checkWxmlScope(`${base} wx:for-item=" ">x</view>`, ts)
  assert.equal(empty.length, 1)
  assert.ok(empty[0].indexOf('wx:for-item 不能为空') > -1)

  const interp = wxmlScope.checkWxmlScope(`${base} wx:for-item="{{alias}}">x</view>`, ts)
  assert.equal(interp.length, 1)
  assert.ok(interp[0].indexOf('不能使用 {{}} 插值') > -1)

  const illegal = wxmlScope.checkWxmlScope(`${base} wx:for-index="row.idx">x</view>`, ts)
  assert.equal(illegal.length, 1)
  assert.ok(illegal[0].indexOf('不是合法的变量名') > -1)

  const collide = wxmlScope.checkWxmlScope(`${base} wx:for-item="index">x</view>`, ts)
  assert.equal(collide.length, 1)
  assert.ok(collide[0].indexOf('循环变量 item 与 index 同名（"index"）') > -1)

  const both = wxmlScope.checkWxmlScope(
    `${base} wx:for-item="row" wx:for-index="row">x</view>`,
    ts
  )
  assert.equal(both.length, 1)
  assert.ok(both[0].indexOf('循环变量 item 与 index 同名（"row"）') > -1)
})

test('仓库内全部 WXML 的模板表达式都满足逐层 wx:for / wxs 作用域', () => {
  const files = walk(path.join(ROOT, 'miniprogram')).filter((file: string) =>
    file.endsWith('.wxml')
  )
  let refTotal = 0
  files.forEach((file: string) => {
    const tsFile = file.replace(/\.wxml$/, '.ts')
    assert.equal(
      fs.existsSync(tsFile),
      true,
      `${path.relative(ROOT, file)} 缺少同目录 TS`
    )
    const wxml = fs.readFileSync(file, 'utf8')
    const ts = fs.readFileSync(tsFile, 'utf8')
    const dataModule = require('../../scripts/wxml-data')
    dataModule
      .extractExpressions(wxml)
      .forEach((expr: string) => {
        refTotal += dataModule.extractIdentifiers(expr).length
      })
    const problems = wxmlScope.checkWxmlScope(wxml, ts)
    assert.deepEqual(
      problems,
      [],
      `${path.relative(ROOT, file)}: ${problems.join('; ')}`
    )
  })
  assert.ok(refTotal > 1500, `模板标识符引用总数异常: ${refTotal}`)
})
