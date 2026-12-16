import { test } from 'node:test'
import assert from 'node:assert/strict'

declare const require: any
declare const __dirname: string

const fs = require('fs')
const path = require('path')
const ROOT = path.resolve(__dirname, '..', '..')
const wxmlData = require('../../scripts/wxml-data')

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

test('extractExpressions 提取 {{}} 表达式：跳过注释、支持对象字面量与字符串', () => {
  const source = `
    <!-- {{ignored}} -->
    <view wx:if="{{a && b}}">{{'x}}y' + c}}</view>
    <view data-x="{{ { k: 1 }.k }}"></view>
    <view>{{d}}</view>
  `
  const exprs = wxmlData.extractExpressions(source)
  assert.equal(exprs.length, 4)
  assert.equal(exprs[0], 'a && b')
  assert.equal(exprs[1], "'x}}y' + c")
  assert.ok(exprs[2].indexOf('k: 1') > -1)
  assert.equal(exprs[3], 'd')
})

test('extractIdentifiers 只取顶层标识符：跳过属性、键名、字符串与关键字', () => {
  const ids = wxmlData.extractIdentifiers(
    "a.b + fn(c, { k: d, 'e': f }) + (g ? h : i) + 'j' + true + this.x"
  )
  assert.deepEqual(ids, ['a', 'fn', 'c', 'd', 'f', 'g', 'h', 'i'])
})

test('collectTsDefined 收集 data / properties / setData / 对象字面量 / 赋值写入的字段', () => {
  const ts = `
    // data: { fake: 1 }
    Page({
      data: {
        // 注释里的字段不算
        list: [] as any[],
        count: 0
      },
      methods: {
        load() {
          const patch: any = { loading: false, 'sub.title': '' }
          this.setData({ list: [], 'form.name': patch })
          this.data.extra = 1
          patch.other = 2
          this.setData(patch)
        }
      }
    })
    Component({ properties: { visible: { type: Boolean, value: false } } })
  `
  const keys = wxmlData.collectTsDefined(ts)
  for (const key of ['list', 'count', 'loading', 'sub', 'form', 'extra', 'other', 'visible']) {
    assert.equal(keys.has(key), true, `应收集到 ${key}`)
  }
  assert.equal(keys.has('fake'), false)
})

test('checkWxmlData 报出模板引用但 TS 未定义的字段', () => {
  const ts = `
    Page({
      data: { list: [], title: '' },
      tap() { this.setData({ loading: false }) }
    })
  `
  assert.deepEqual(
    wxmlData.checkWxmlData(
      `<view wx:if="{{title}}">{{loading}}</view><view wx:for="{{list}}" wx:key="id">{{item.name}} {{index}}</view>`,
      ts
    ),
    []
  )
  const problems = wxmlData.checkWxmlData(
    `<view>{{titel}}</view><view>{{titel}}</view><view>{{item}}</view>`,
    ts
  )
  // 同名字段只报一次；item 只在 wx:for 作用域内有效，但作用域变量按全文件放行
  assert.equal(problems.length, 1)
  assert.ok(problems[0].indexOf('titel') > -1)
})

test('checkWxmlData 识别自定义 wx:for-item 与 wxs module 作用域', () => {
  const ts = `Page({ data: { rows: [] } })`
  const ok = `<wxs module="fmt"></wxs>
    <view wx:for="{{rows}}" wx:for-item="row" wx:for-index="idx" wx:key="id">
      {{fmt.show(row.name, idx)}}
    </view>`
  assert.deepEqual(wxmlData.checkWxmlData(ok, ts), [])
  // 作用域变量按全文件并集放行（自定义 for-item 名与默认 item/index 都接受），
  // 但该并集之外的字段仍会被报出
  const bad = `<view wx:for="{{rows}}" wx:for-item="row">{{row.name}} {{roww}}</view>`
  const problems = wxmlData.checkWxmlData(bad, ts)
  assert.equal(problems.length, 1)
  assert.ok(problems[0].indexOf('roww') > -1)
})

test('仓库内全部 WXML 表达式的顶层标识符都在同目录 TS 中定义', () => {
  const files = walk(path.join(ROOT, 'miniprogram')).filter((file: string) =>
    file.endsWith('.wxml')
  )
  let exprTotal = 0
  let idTotal = 0
  files.forEach((file: string) => {
    const tsFile = file.replace(/\.wxml$/, '.ts')
    assert.equal(
      fs.existsSync(tsFile),
      true,
      `${path.relative(ROOT, file)} 缺少同目录 TS`
    )
    const wxml = fs.readFileSync(file, 'utf8')
    const ts = fs.readFileSync(tsFile, 'utf8')
    exprTotal += wxmlData.extractExpressions(wxml).length
    wxmlData.extractExpressions(wxml).forEach((expr: string) => {
      idTotal += wxmlData.extractIdentifiers(expr).length
    })
    const problems = wxmlData.checkWxmlData(wxml, ts)
    assert.deepEqual(
      problems,
      [],
      `${path.relative(ROOT, file)}: ${problems.join('; ')}`
    )
  })
  assert.ok(exprTotal > 1000, `表达式总数异常: ${exprTotal}`)
  assert.ok(idTotal > 1500, `标识符引用总数异常: ${idTotal}`)
})
