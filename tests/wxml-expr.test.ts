import { test } from 'node:test'
import assert from 'node:assert/strict'

declare const require: any
declare const __dirname: string

const fs = require('fs')
const path = require('path')
const ROOT = path.resolve(__dirname, '..', '..')
const wxmlExpr = require('../../scripts/wxml-expr')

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

test('extractWxmlExpressions 正确配对嵌套花括号、跳过字符串内括号并保留行号', () => {
  const wxml = [
    '<!-- {{ commentCall() }} -->',
    '<view a="{{ {k: 1}.k }}">',
    "  <text>{{ x ? '}}' : 'a' }}</text>",
    '</view>'
  ].join('\n')
  const items = wxmlExpr.extractWxmlExpressions(wxml)
  assert.equal(items.length, 2)
  assert.equal(items[0].expression, ' {k: 1}.k ')
  assert.equal(items[0].line, 2)
  assert.equal(items[0].terminated, true)
  assert.equal(items[1].line, 3)
  assert.ok(items[1].expression.includes("'}}'"))

  const unclosed = wxmlExpr.extractWxmlExpressions('<view>{{ a + b </view>')
  assert.equal(unclosed.length, 1)
  assert.equal(unclosed[0].terminated, false)
  assert.equal(unclosed[0].line, 1)
})

test('合法的常见 WXML 表达式全部通过（三元/逻辑/算术/字面量/字符串内容）', () => {
  const wxml = `
    <view class="{{active ? 'on' : 'off'}} {{a && (b || !c)}}">
      <text>{{ 'x;y=z=>(' + (item.price * item.qty).toFixed }}</text>
      <text>{{ list.length > 0 ? list[0].name : '暂无' }}</text>
      <text>{{ { a: 1 }.a }}</text>
      <text>{{ a === b || c !== d || e >= f || g <= h }}</text>
      <text>{{ typeof x === 'string' }}</text>
      <text>{{ 'a = b; c(1)' }}</text>
      <view style="padding-bottom:{{ kb }}px" hidden="{{ !show }}"></view>
    </view>`
  assert.deepEqual(wxmlExpr.checkWxmlExpressions(wxml), [])
})

test('WXS 模块函数调用放行，普通函数调用、链式调用与调用表达式结果报错', () => {
  const allowed = `<wxs module="fmt" src="./fmt.wxs" />
    <view>{{ fmt.price(v) }} {{ fmt.a.b(v) }}</view>`
  assert.deepEqual(wxmlExpr.checkWxmlExpressions(allowed), [])

  const call = wxmlExpr.checkWxmlExpressions(
    '<view>{{ name.trim() }}</view>'
  )
  assert.equal(call.length, 1, call.join('\n'))
  assert.ok(/第 1 行/.test(call[0]), call[0])
  assert.ok(/调用函数（name\.trim\(\.\.\.\)）/.test(call[0]), call[0])

  const chained = wxmlExpr.checkWxmlExpressions(
    '<view>{{ list.map(fn) }}</view>'
  )
  assert.equal(chained.length, 1, chained.join('\n'))
  assert.ok(/list\.map/.test(chained[0]), chained[0])

  const callResult = wxmlExpr.checkWxmlExpressions(
    '<view>{{ items[0]() }}</view>'
  )
  assert.equal(callResult.length, 1, callResult.join('\n'))
  assert.ok(/调用函数/.test(callResult[0]), callResult[0])

  // WXS 模块名本身直接调用仍是非法调用
  const directMod = wxmlExpr.checkWxmlExpressions(
    '<wxs module="fmt" src="./fmt.wxs" /><view>{{ fmt(v) }}</view>'
  )
  assert.equal(directMod.length, 1, directMod.join('\n'))
})

test('new / function / 箭头函数 / 模板字符串 / 赋值 / 分号逐个报错', () => {
  const cases: Array<[string, RegExp]> = [
    ['<view>{{ new Date() }}</view>', /new 表达式/],
    ['<view>{{ function () {} }}</view>', /function 表达式/],
    ['<view>{{ list.filter(x => x.ok) }}</view>', /箭头函数/],
    ['<view>{{ `a${b}` }}</view>', /模板字符串/],
    ['<view>{{ a = b }}</view>', /赋值运算/],
    ['<view>{{ a; b }}</view>', /分号/]
  ]
  for (const [wxml, pattern] of cases) {
    const problems = wxmlExpr.checkWxmlExpressions(wxml)
    assert.ok(
      problems.some((p: string) => pattern.test(p)),
      `${wxml} 未报出 ${pattern}: ${JSON.stringify(problems)}`
    )
  }
  // 字符串里的 = / ; / => 不算
  assert.deepEqual(
    wxmlExpr.checkWxmlExpressions(`<view>{{ cond ? 'a=b;c=>d' : '' }}</view>`),
    []
  )
})

test('括号不匹配、字符串未闭合、{{ 未闭合均报错并带行号', () => {
  const extra = wxmlExpr.checkWxmlExpressions(
    '<view>\n  <text>{{ (a + b }}</text>\n</view>'
  )
  assert.equal(extra.length, 1, extra.join('\n'))
  assert.ok(/第 2 行/.test(extra[0]) && /缺少 "\)"/.test(extra[0]), extra[0])

  const missing = wxmlExpr.checkWxmlExpressions('<view>{{ a + b) }}</view>')
  assert.ok(
    missing.some((p: string) => /多余的 "\)"/.test(p)),
    JSON.stringify(missing)
  )

  const quote = wxmlExpr.checkExpression("a ? 'x : y")
  assert.ok(
    quote.some((p: string) => /字符串字面量未闭合/.test(p)),
    JSON.stringify(quote)
  )

  const unclosed = wxmlExpr.checkWxmlExpressions(
    '<view>\n  <text>{{ a + b</text>\n</view>'
  )
  assert.equal(unclosed.length, 1, unclosed.join('\n'))
  assert.ok(/第 2 行/.test(unclosed[0]) && /未闭合/.test(unclosed[0]), unclosed[0])
})

test('多个问题同处一个表达式全部报出，问题描述截断超长表达式', () => {
  const problems = wxmlExpr.checkWxmlExpressions(
    '<view>{{ a = list.map(x => x.trim()) + new Foo() }}</view>'
  )
  const joined = problems.join('\n')
  assert.ok(/赋值运算/.test(joined), joined)
  assert.ok(/箭头函数/.test(joined), joined)
  assert.ok(/new 表达式/.test(joined), joined)
  assert.ok(/调用函数/.test(joined), joined)
  const long = 'x'.repeat(100)
  const brief = wxmlExpr.checkWxmlExpressions(`<view>{{ ${long}() }}</view>`)
  assert.ok(brief[0].length < 200, `描述过长: ${brief[0]}`)
  assert.ok(/…/.test(brief[0]), brief[0])
})

test('真实仓库：全部 WXML 模板表达式通过语法与禁止构造校验', () => {
  const miniRoot = path.join(ROOT, 'miniprogram')
  let count = 0
  for (const file of walk(miniRoot)) {
    if (!file.endsWith('.wxml')) {
      continue
    }
    const rel = path.relative(miniRoot, file).replace(/\\/g, '/')
    const source = fs.readFileSync(file, 'utf8')
    count += wxmlExpr.countCheckedExpressions(source)
    assert.deepEqual(
      wxmlExpr.checkWxmlExpressions(source),
      [],
      `${rel}: 存在非法 WXML 表达式`
    )
  }
  assert.ok(count > 1000, `受检表达式总数异常: ${count}`)
})
