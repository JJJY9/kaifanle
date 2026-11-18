import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  dateInputString,
  dateLabel,
  formatDate,
  formatPrice,
  formatTime,
  itemSummary,
} from '../miniprogram/utils/format'

test('formatDate 输出中文日期与星期', () => {
  const ts = new Date(2026, 10, 18, 9, 5).getTime()
  assert.equal(formatDate(ts), '11月18日 · 周三')
})

test('formatTime 时分补零', () => {
  assert.equal(formatTime(new Date(2026, 10, 18, 9, 5).getTime()), '09:05')
  assert.equal(formatTime(new Date(2026, 10, 18, 18, 45).getTime()), '18:45')
})

test('formatPrice 整数不带小数、非整数保留一位', () => {
  assert.equal(formatPrice(12), '12')
  assert.equal(formatPrice(12.5), '12.5')
})

test('dateInputString 输出 YYYY-MM-DD', () => {
  assert.equal(dateInputString(new Date(2026, 0, 3)), '2026-01-03')
})

test('dateLabel 相对日期与回退', () => {
  assert.equal(dateLabel('', '2026-11-18'), '今天')
  assert.equal(dateLabel('2026-11-17', '2026-11-18'), '昨天')
  assert.equal(dateLabel('2026-11-18', '2026-11-18'), '今天')
  assert.equal(dateLabel('2026-11-19', '2026-11-18'), '明天')
  assert.equal(dateLabel('2026-11-20', '2026-11-18'), '后天')
  assert.equal(dateLabel('2026-12-01', '2026-11-18'), '12月1日')
  assert.equal(dateLabel('不是日期', '2026-11-18'), '不是日期')
})

test('itemSummary 汇总菜名', () => {
  assert.equal(itemSummary([]), '')
  assert.equal(itemSummary(['红烧肉']), '红烧肉')
  assert.equal(itemSummary(['红烧肉', '米饭']), '红烧肉 等 2 样')
})
