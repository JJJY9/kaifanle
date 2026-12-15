import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fitTextByWidth } from '../miniprogram/utils/canvas-text'

// 简易测宽：每个 UTF-16 码元 10px，便于构造溢出与边界
const measure10 = (text: string) => text.length * 10

test('fitTextByWidth: 空值与非法宽度返回空串', () => {
  assert.equal(fitTextByWidth('', 100, measure10), '')
  assert.equal(fitTextByWidth(null, 100, measure10), '')
  assert.equal(fitTextByWidth(undefined, 100, measure10), '')
  assert.equal(fitTextByWidth('番茄牛腩饭', 0, measure10), '')
  assert.equal(fitTextByWidth('番茄牛腩饭', -5, measure10), '')
  assert.equal(fitTextByWidth('番茄牛腩饭', NaN, measure10), '')
})

test('fitTextByWidth: 宽度内原样返回', () => {
  assert.equal(fitTextByWidth('番茄牛腩饭', 50, measure10), '番茄牛腩饭')
  // 恰好等于上限不截断
  assert.equal(fitTextByWidth('番茄牛腩饭', 50, measure10), '番茄牛腩饭')
})

test('fitTextByWidth: 超宽时按测量宽度截断并追加省略号', () => {
  const fitted = fitTextByWidth('一二三四五六七八九十', 50, measure10)
  // 结果含省略号且测量宽度不超过上限
  assert.ok(fitted.endsWith('…'))
  assert.ok(measure10(fitted) <= 50)
  // 应尽量填满：再多保留一个字就会超宽
  const prefix = fitted.slice(0, -1)
  assert.ok(measure10(prefix + '一…') > 50)
})

test('fitTextByWidth: 中英文混排按实际宽度（而非字数）截断', () => {
  // A=10px，中=30px；宽度 60 时 "AAA" 占 30，加「中」(30) 刚好 60，再加省略号会超
  const measure = (text: string) => {
    let width = 0
    for (const ch of text) {
      width += ch === '中' ? 30 : 10
    }
    return width
  }
  assert.equal(fitTextByWidth('AAA中', 60, measure), 'AAA中')
  const fitted = fitTextByWidth('AAA中文', 60, measure)
  assert.ok(fitted.endsWith('…'))
  assert.ok(measure(fitted) <= 60)
  assert.equal(fitted, 'AAA…')
})

test('fitTextByWidth: 连省略号都放不下时返回空串', () => {
  assert.equal(fitTextByWidth('番茄牛腩饭', 5, measure10), '')
})

test('fitTextByWidth: 截断位置不拆分 emoji 代理对', () => {
  // 每个 UTF-16 码元 10px，🍅 占两个码元
  const fitted = fitTextByWidth('AB🍅CD', 30, measure10)
  // 不能以孤立的高位代理结尾
  const prefix = fitted.slice(0, -1)
  assert.ok(!/[\uD800-\uDBFF]$/.test(prefix))
  assert.ok(measure10(fitted) <= 30)
})
