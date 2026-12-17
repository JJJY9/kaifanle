import { test } from 'node:test'
import assert from 'node:assert/strict'

declare const require: any
declare const __dirname: string

const fs = require('fs')
const path = require('path')
const ROOT = path.resolve(__dirname, '..', '..')
const wxssDecls = require('../../scripts/wxss-decls')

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

test('extractDeclarations 解析规则块内声明并跳过选择器、注释与 @ 规则头', () => {
  const wxss = `
    /* .fake { bad-prop: 1; } */
    .a, .b:hover { color: red; font-size: 24rpx }
    @keyframes pulse {
      from { opacity: 0; }
      to { opacity: 1; }
    }
    page {
      --bg: #fff;
      content: 'a;b:c';
      background: url(http://x/y.png) no-repeat;
    }
  `
  const decls = wxssDecls.extractDeclarations(wxss)
  assert.deepEqual(
    decls.map((d: any) => d.prop),
    [
      'color',
      'font-size',
      'opacity',
      'opacity',
      '--bg',
      'content',
      'background'
    ]
  )
  const color = decls.find((d: any) => d.prop === 'color')
  assert.equal(color.value, 'red')
  assert.equal(color.line, 3)
  const content = decls.find((d: any) => d.prop === 'content')
  assert.equal(content.value, "'a;b:c'")
})

test('checkWxssDeclarations 合法属性名全部放行（含前缀、自定义属性与枚举取值）', () => {
  const wxss = `
    page {
      --ink: #222;
      display: flex;
      display: -webkit-box;
      -webkit-box-orient: vertical;
      -webkit-line-clamp: 2;
      -webkit-font-smoothing: antialiased;
      position: absolute;
      flex-direction: column;
      justify-content: space-between;
      align-items: center;
      border-top-left-radius: 8rpx;
      background: var(--bg, #fff);
      color: inherit !important;
      font-weight: 700;
      font-weight: bold;
      transition: opacity 0.2s ease;
    }
  `
  assert.deepEqual(wxssDecls.checkWxssDeclarations(wxss), [])
})

test('checkWxssDeclarations 报出拼错的属性名并带行号', () => {
  const wxss = `
    .card {
      backgroud-color: #fff;
      flex-directionn: row;
    }
  `
  const problems = wxssDecls.checkWxssDeclarations(wxss)
  assert.equal(problems.length, 2)
  assert.ok(/第 3 行.*backgroud-color/.test(problems[0]), problems[0])
  assert.ok(/第 4 行.*flex-directionn/.test(problems[1]), problems[1])
})

test('checkWxssDeclarations 报出封闭枚举属性的非法单关键字取值', () => {
  const wxss = `
    .a {
      display: flx;
      position: relatve;
      flex-direction: colum;
      text-align: centre;
      font-weight: heavry;
      overflow: visibel;
    }
  `
  const problems = wxssDecls.checkWxssDeclarations(wxss)
  assert.equal(problems.length, 6)
  assert.ok(/display 的取值 "flx"/.test(problems[0]), problems[0])
  assert.ok(/position 的取值 "relatve"/.test(problems[1]), problems[1])
  assert.ok(/flex-direction 的取值 "colum"/.test(problems[2]), problems[2])
  assert.ok(/text-align 的取值 "centre"/.test(problems[3]), problems[3])
  assert.ok(/font-weight 的取值 "heavry"/.test(problems[4]), problems[4])
  assert.ok(/overflow 的取值 "visibel"/.test(problems[5]), problems[5])
})

test('checkWxssDeclarations 跳过动态与复合取值', () => {
  const wxss = `
    .a {
      display: inline-flex;
      align-items: safe center;
      font-weight: 600;
      text-align: var(--ta);
      width: calc(100% - 20rpx);
      color: initial;
      animation: fade 0.3s ease;
    }
  `
  assert.deepEqual(wxssDecls.checkWxssDeclarations(wxss), [])
})

test('extractInlineStyleDeclarations 提取 WXML 内联 style 的静态声明', () => {
  const wxml = `
    <!-- <view style="bad-prop: 1;"></view> -->
    <view class="page" style="padding-top: {{navPad}}px; height: 50%;"></view>
    <view style="{{kbHeight ? 'padding-bottom:' + kbHeight + 'px;' : ''}}"></view>
    <view style='background: {{dish.color}};'></view>
  `
  const decls = wxssDecls.extractInlineStyleDeclarations(wxml)
  assert.deepEqual(
    decls.map((d: any) => d.prop),
    ['padding-top', 'height', 'background']
  )
})

test('checkInlineStyleDeclarations 报出内联 style 拼错的属性名与取值', () => {
  const wxml = `
    <view style="width: 100%; heigth: 20rpx;"></view>
    <view style="display: flx;"></view>
    <view style="width: {{w}}px; background: {{color}};"></view>
  `
  const problems = wxssDecls.checkInlineStyleDeclarations(wxml)
  assert.equal(problems.length, 2)
  assert.ok(/第 2 行属性名 "heigth"/.test(problems[0]), problems[0])
  assert.ok(/display 的取值 "flx"/.test(problems[1]), problems[1])
})

test('真实仓库：全部 WXSS 与 WXML 内联 style 声明通过校验', () => {
  const miniRoot = path.join(ROOT, 'miniprogram')
  const files = walk(miniRoot)
  let wxssDeclTotal = 0
  let inlineDeclTotal = 0
  for (const file of files) {
    const rel = path.relative(miniRoot, file).replace(/\\/g, '/')
    if (file.endsWith('.wxss')) {
      const source = fs.readFileSync(file, 'utf8')
      wxssDeclTotal += wxssDecls.extractDeclarations(source).length
      assert.deepEqual(
        wxssDecls.checkWxssDeclarations(source),
        [],
        `${rel}: 存在非法 WXSS 声明`
      )
    }
    if (file.endsWith('.wxml')) {
      const source = fs.readFileSync(file, 'utf8')
      inlineDeclTotal += wxssDecls.extractInlineStyleDeclarations(
        source
      ).length
      assert.deepEqual(
        wxssDecls.checkInlineStyleDeclarations(source),
        [],
        `${rel}: 存在非法内联 style 声明`
      )
    }
  }
  assert.ok(wxssDeclTotal > 1000, `WXSS 声明解析总数异常: ${wxssDeclTotal}`)
  assert.ok(inlineDeclTotal > 0, `内联 style 解析总数异常: ${inlineDeclTotal}`)
})
