import { test } from 'node:test'
import assert from 'node:assert/strict'

declare const require: any
declare const __dirname: string

const fs = require('fs')
const path = require('path')
const ROOT = path.resolve(__dirname, '..', '..')
const wxmlCondition = require('../../scripts/wxml-condition')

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

test('parseWxmlTree 解析元素树并保留非空白文本、注释替换为空白', () => {
  const tree = wxmlCondition.parseWxmlTree(`
    <!-- <view wx:if="{{x}}"></view> -->
    <view wx:if="{{a}}" class="x">
      <text>hello</text>
    </view>
    <image wx:else src="/a.png" />
  `)
  const children = tree.children
  assert.equal(children.length, 2)
  assert.equal(children[0].name, 'view')
  assert.equal(children[0].attrs['wx:if'], '{{a}}')
  assert.equal(children[0].children.length, 1)
  assert.equal(children[0].children[0].name, 'text')
  assert.equal(children[1].name, 'image')
  assert.equal('wx:else' in children[1].attrs, true)
  assert.equal(children[1].attrs.src, '/a.png')
  assert.equal(tree.attrs && Object.keys(tree.attrs).length, 0)
})

test('正常条件链（空白/注释分隔、嵌套链、自闭合分支）不报问题', () => {
  const source = `
    <view wx:if="{{error}}">A</view>
    <!-- 注释可以夹在链中间 -->
    <view wx:elif="{{forbidden}}">B</view>
    <block wx:else>
      <view wx:if="{{a}}">a</view>
      <view wx:elif="{{b}}">b</view>
      <view wx:elif="{{c}}">c</view>
      <view wx:else>d</view>
    </block>
    <image wx:if="{{img}}" src="/x.png" />
    <view wx:else>无图</view>
  `
  assert.deepEqual(wxmlCondition.checkWxmlCondition(source), [])
})

test('checkWxmlCondition 捕获孤立的 wx:elif / wx:else 与断开的条件链', () => {
  // 孤儿 else：前面没有任何兄弟元素
  const orphan = wxmlCondition.checkWxmlCondition(`<view wx:else>空</view>`)
  assert.equal(orphan.length, 1)
  assert.ok(orphan[0].indexOf('wx:else') > -1)

  // 前一个兄弟不是条件元素
  const broken = wxmlCondition.checkWxmlCondition(
    `<view class="a">普通</view>\n<view wx:else>空</view>`
  )
  assert.equal(broken.length, 1)
  assert.ok(broken[0].indexOf('条件链断开') > -1)

  // 中间夹了另一个元素
  const middle = wxmlCondition.checkWxmlCondition(
    `<view wx:if="{{a}}">A</view><view class="gap">插入</view><view wx:else>B</view>`
  )
  assert.equal(middle.length, 1)
  assert.ok(middle[0].indexOf('wx:else') > -1)

  // 中间夹了非空白文本
  const text = wxmlCondition.checkWxmlCondition(
    `<view wx:if="{{a}}">A</view>文字<view wx:else>B</view>`
  )
  assert.equal(text.length, 1)
  assert.ok(text[0].indexOf('文本') > -1)

  // wx:else 之后又来一个 wx:elif
  const afterElse = wxmlCondition.checkWxmlCondition(
    `<view wx:if="{{a}}">A</view><view wx:else>B</view><view wx:elif="{{c}}">C</view>`
  )
  assert.equal(afterElse.length, 1)
  assert.ok(afterElse[0].indexOf('wx:elif') > -1)
})

test('同一元素不能同时带多个条件指令', () => {
  const source = `
    <view wx:if="{{a}}" wx:else>A</view>
    <view wx:if="{{a}}">B</view>
    <view wx:elif="{{c}}" wx:else>C</view>
  `
  const problems = wxmlCondition.checkWxmlCondition(source)
  assert.equal(problems.length, 2)
  assert.ok(problems[0].indexOf('同时使用') > -1)
  assert.ok(problems[1].indexOf('同时使用') > -1)
})

test('wx:key 只能是字段名或 *this，且必须配合 wx:for', () => {
  assert.deepEqual(
    wxmlCondition.checkWxmlCondition(
      `<view wx:for="{{list}}" wx:key="id">{{item.name}}</view>
       <view wx:for="{{list}}" wx:key="*this">{{item}}</view>`
    ),
    []
  )
  const interpolated = wxmlCondition.checkWxmlCondition(
    `<view wx:for="{{list}}" wx:key="{{item.id}}"></view>`
  )
  assert.equal(interpolated.length, 1)
  assert.ok(interpolated[0].indexOf('{{}}') > -1)

  const empty = wxmlCondition.checkWxmlCondition(
    `<view wx:for="{{list}}" wx:key=""></view>`
  )
  assert.equal(empty.length, 1)
  assert.ok(empty[0].indexOf('不能为空') > -1)

  const noLoop = wxmlCondition.checkWxmlCondition(
    `<view wx:key="id"></view>`
  )
  assert.equal(noLoop.length, 1)
  assert.ok(noLoop[0].indexOf('wx:for') > -1)

  // 注释里的写法不参与校验
  assert.deepEqual(
    wxmlCondition.checkWxmlCondition(
      `<!-- <view wx:key="{{x}}"></view> --><view wx:for="{{l}}" wx:key="id"></view>`
    ),
    []
  )
})

test('仓库内全部 WXML 条件指令与 wx:key 校验通过', () => {
  const files = walk(path.join(ROOT, 'miniprogram')).filter((file: string) =>
    file.endsWith('.wxml')
  )
  let chainTotal = 0
  files.forEach((file: string) => {
    const source = fs.readFileSync(file, 'utf8')
    const tree = wxmlCondition.parseWxmlTree(source)
    const countIf = (node: any) => {
      let count = 0
      node.children.forEach((child: any) => {
        if (child.name !== '#text') {
          if ('wx:if' in child.attrs) {
            count += 1
          }
          count += countIf(child)
        }
      })
      return count
    }
    chainTotal += countIf(tree)
    const problems = wxmlCondition.checkWxmlCondition(source)
    assert.deepEqual(
      problems,
      [],
      `${path.relative(ROOT, file)}: ${problems.join('; ')}`
    )
  })
  assert.ok(chainTotal > 200, `wx:if 链总数异常: ${chainTotal}`)
})
