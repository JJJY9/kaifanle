import { test } from 'node:test'
import assert from 'node:assert/strict'

declare const require: any
declare const __dirname: string

const fs = require('fs')
const path = require('path')
const ROOT = path.resolve(__dirname, '..', '..')
const wxmlDataset = require('../../scripts/wxml-dataset')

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

test('extractDatasetBindings 提取事件处理函数与驼峰化的 data-* 字段', () => {
  const wxml = `
    <!-- <view bindtap="ghost" data-ghost="1"></view> -->
    <view bindtap="onTapDish" data-dish-id="{{item.id}}" data-index="{{index}}"></view>
    <view catch:tap="onPick" data-filter="all" bindtap="{{dynamicHandler}}"></view>
    <text data-only-static="x">纯 data 无绑定</text>
    <view data-="空属性名跳过"></view>
  `
  assert.deepEqual(wxmlDataset.extractDatasetBindings(wxml), [
    { tag: 'view', handlers: ['onTapDish'], dataKeys: ['dishId', 'index'], dataAttrs: ['data-dish-id', 'data-index'] },
    { tag: 'view', handlers: ['onPick'], dataKeys: ['filter'], dataAttrs: ['data-filter'] },
    { tag: 'text', handlers: [], dataKeys: ['onlyStatic'], dataAttrs: ['data-only-static'] }
  ])
})

test('checkWxmlDataset 处理函数读取的 dataset 字段必须由绑定元素提供', () => {
  const wxml = `<view bindtap="onTapDish" data-key="{{item.key}}"></view>`
  const ts = `
    Page({
      onTapDish(e: any) {
        const id = e.currentTarget.dataset.id
        this.open(id)
      }
    })
  `
  const problems = wxmlDataset.checkWxmlDataset(wxml, ts)
  // dataset.id 在绑定元素上没有 data-id；data-key 则从未被读取
  assert.equal(problems.length, 2)
  assert.ok(problems.some((p: string) => p.indexOf('onTapDish') > -1 && p.indexOf('dataset.id') > -1 && p.indexOf('data-id') > -1))
  assert.ok(problems.some((p: string) => p.indexOf('data-key') > -1 && p.indexOf('从未被读取') > -1))

  // 同一处理函数绑定在多个元素上时取并集
  const multiWxml = `
    <view bindtap="onPick" data-id="1"></view>
    <view bindtap="onPick" data-index="{{index}}"></view>
  `
  const multiTs = `
    Page({
      onPick(e: any) {
        const { id, index } = e.currentTarget.dataset
        this.pick(id, index)
      }
    })
  `
  assert.deepEqual(wxmlDataset.checkWxmlDataset(multiWxml, multiTs), [])
})

test('extractDatasetReads 支持可选链、下标、解构与别名变量', () => {
  const ts = `
    function a(e: any) {
      return e.currentTarget.dataset?.id || e.currentTarget.dataset['sort']
    }
    function b(e: any) {
      const dataset = (e && e.currentTarget && e.currentTarget.dataset) || {}
      const day = dataset.date
      const meal = dataset.meal
      return [day, meal, dataset['index']]
    }
    function c(e: any) {
      const { filter: f, rating } = e.currentTarget.dataset
      return [f, rating]
    }
  `
  const keys = Array.from(wxmlDataset.extractDatasetReads(ts) as Set<string>).sort()
  assert.deepEqual(keys, ['date', 'filter', 'id', 'index', 'meal', 'rating', 'sort'])
})

test('checkWxmlDataset 未被任何 TS 读取的 data-* 死属性会被报告', () => {
  const wxml = `
    <view bindtap="onTap" data-id="1" data-stale="2"></view>
    <view data-phantom="3"></view>
  `
  const ts = `
    Page({
      onTap(e: any) {
        const dataset = (e.currentTarget.dataset) || {}
        this.open(dataset.id)
      }
    })
  `
  const problems = wxmlDataset.checkWxmlDataset(wxml, ts)
  assert.equal(problems.length, 2)
  assert.ok(problems.some((p: string) => p.indexOf('data-stale') > -1))
  assert.ok(problems.some((p: string) => p.indexOf('data-phantom') > -1))

  // dataset.foo 的调用点里有括号/字符串/注释时方法体边界不错位
  const trickyTs = `
    Page({
      async onTap(e: any) {
        const s = '}'
        // }
        /* { */
        if (e.currentTarget.dataset.id) {
          this.open(e.currentTarget.dataset.id, \`}\`)
        }
      }
    })
  `
  assert.deepEqual(wxmlDataset.checkWxmlDataset(`<view bindtap="onTap" data-id="1"></view>`, trickyTs), [])

  // 属性写法（function / 箭头）同样能取到方法体
  const propTs = `
    Page({
      onOpen: function (e: any) {
        this.open(e.currentTarget.dataset.id)
      },
      onClose: (e: any) => {
        this.close(e.currentTarget.dataset.id)
      }
    })
  `
  const propWxml = `
    <view bindtap="onOpen" data-id="1"></view>
    <view bindtap="onClose" data-id="2"></view>
  `
  assert.deepEqual(wxmlDataset.checkWxmlDataset(propWxml, propTs), [])
})

test('仓库内全部 WXML 的 data-* 属性与 TS dataset 读取校验通过', () => {
  const files = walk(path.join(ROOT, 'miniprogram')).filter((file: string) =>
    file.endsWith('.wxml')
  )
  let elementTotal = 0
  files.forEach((file: string) => {
    const dir = path.dirname(file)
    const tsSource = fs
      .readdirSync(dir)
      .filter((name: string) => name.endsWith('.ts') && !name.endsWith('.d.ts'))
      .map((name: string) => fs.readFileSync(path.join(dir, name), 'utf8'))
      .join('\n')
    if (!tsSource) {
      return
    }
    const wxml = fs.readFileSync(file, 'utf8')
    elementTotal += wxmlDataset.extractDatasetBindings(wxml).length
    const problems = wxmlDataset.checkWxmlDataset(wxml, tsSource)
    assert.deepEqual(
      problems,
      [],
      `${path.relative(ROOT, file)}: ${problems.join('; ')}`
    )
  })
  assert.ok(elementTotal > 100, `应扫描到大量带 data-* 或事件绑定的元素，实际 ${elementTotal}`)
})
