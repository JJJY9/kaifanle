import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  clipText,
  dateInputString,
  dateLabel,
  formatDate,
  formatElapsed,
  formatPrice,
  formatTime,
  itemSummary,
  roundMoney,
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

test('roundMoney 按分四舍五入并消除浮点尾数', () => {
  assert.equal(roundMoney(9.9 * 3), 29.7)
  assert.equal(roundMoney(0.1 + 0.2), 0.3)
  assert.equal(roundMoney(12), 12)
  assert.equal(roundMoney(12.345), 12.35)
  assert.equal(roundMoney(NaN), 0)
  assert.equal(roundMoney(Infinity), 0)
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

test('dateLabel 跨月、跨年与闰年边界', () => {
  // 跨月
  assert.equal(dateLabel('2026-10-31', '2026-11-01'), '昨天')
  assert.equal(dateLabel('2026-11-01', '2026-10-31'), '明天')
  assert.equal(dateLabel('2026-12-02', '2026-11-30'), '后天')
  // 跨年
  assert.equal(dateLabel('2026-12-31', '2027-01-01'), '昨天')
  assert.equal(dateLabel('2027-01-01', '2026-12-31'), '明天')
  assert.equal(dateLabel('2027-01-02', '2026-12-31'), '后天')
  assert.equal(dateLabel('2027-01-01', '2026-11-18'), '1月1日')
  // 闰年 2 月 29 日
  assert.equal(dateLabel('2028-02-29', '2028-02-28'), '明天')
  assert.equal(dateLabel('2028-03-01', '2028-02-28'), '后天')
  assert.equal(dateLabel('2027-03-01', '2027-02-28'), '明天')
  // 昨天之前显示具体日期
  assert.equal(dateLabel('2026-11-16', '2026-11-18'), '11月16日')
  assert.equal(dateLabel('2025-12-30', '2026-01-01'), '12月30日')
  // 无法解析的日期原样返回
  assert.equal(dateLabel('2026-13-01', '2026-11-18'), '2026-13-01')
  assert.equal(dateLabel('2026-2-5', '2026-11-18'), '2026-2-5')
})

test('formatDate 跨月、跨年与闰日', () => {
  assert.equal(formatDate(new Date(2026, 0, 1, 0, 0).getTime()), '1月1日 · 周四')
  assert.equal(
    formatDate(new Date(2026, 11, 31, 23, 59).getTime()),
    '12月31日 · 周四'
  )
  assert.equal(
    formatDate(new Date(2027, 0, 1, 0, 0).getTime()),
    '1月1日 · 周五'
  )
  assert.equal(
    formatDate(new Date(2028, 1, 29, 12, 0).getTime()),
    '2月29日 · 周二'
  )
})

test('formatTime 午夜与跨日边界', () => {
  assert.equal(formatTime(new Date(2026, 11, 31, 0, 0).getTime()), '00:00')
  assert.equal(formatTime(new Date(2026, 11, 31, 23, 59, 59).getTime()), '23:59')
})

test('dateInputString 年末、月初与闰日', () => {
  assert.equal(dateInputString(new Date(2026, 11, 31, 23, 59)), '2026-12-31')
  assert.equal(dateInputString(new Date(2027, 0, 1, 0, 0)), '2027-01-01')
  assert.equal(dateInputString(new Date(2028, 1, 29)), '2028-02-29')
})

test('itemSummary 汇总菜名', () => {
  assert.equal(itemSummary([]), '')
  assert.equal(itemSummary(['红烧肉']), '红烧肉')
  assert.equal(itemSummary(['红烧肉', '米饭']), '红烧肉 等 2 样')
})

test('formatElapsed 秒数转 mm:ss', () => {
  assert.equal(formatElapsed(0), '00:00')
  assert.equal(formatElapsed(9), '00:09')
  assert.equal(formatElapsed(60), '01:00')
  assert.equal(formatElapsed(125), '02:05')
  assert.equal(formatElapsed(5999), '99:59')
  // 超过 99 分钟分钟位继续增长
  assert.equal(formatElapsed(6000), '100:00')
  // 异常输入兜底
  assert.equal(formatElapsed(-5), '00:00')
  assert.equal(formatElapsed(NaN), '00:00')
  assert.equal(formatElapsed(undefined as any), '00:00')
})

test('clipText 按码点截断补省略号，emoji 不被切成半个', () => {
  assert.equal(clipText('一二三', 5), '一二三')
  assert.equal(clipText('一二三四五六', 4), '一二三四…')
  assert.equal(clipText('😀😀😀', 2), '😀😀…')
  // 16 个 emoji 是 32 个 UTF-16 单元，按码点算未超过 30 应原样保留
  assert.equal(clipText('😀'.repeat(16), 30), '😀'.repeat(16))
  const clipped = clipText('😀'.repeat(40), 30)
  assert.equal(Array.from(clipped).length, 31)
  assert.equal(
    /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(
      clipped
    ),
    false,
    '不能留下孤立代理项'
  )
  assert.equal(clipText(null, 5), '')
  assert.equal(clipText(undefined, 5), '')
  assert.equal(clipText('abc', 0), '…')
})
