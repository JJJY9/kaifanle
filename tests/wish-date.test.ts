import { test } from 'node:test'
import assert from 'node:assert/strict'
import { normalizePlanDate } from '../miniprogram/utils/wish-date'

test('normalizePlanDate 今天/明天/后天 与 2026-12-20 格式', () => {
  const now = new Date(2026, 11, 15, 10, 0, 0)
  assert.equal(normalizePlanDate('今天', now), '2026-12-15')
  assert.equal(normalizePlanDate('明天晚餐', now), '2026-12-16')
  assert.equal(normalizePlanDate('后天', now), '2026-12-17')
  assert.equal(normalizePlanDate('2026-12-20', now), '2026-12-20')
  assert.equal(normalizePlanDate('  2026-12-20  ', now), '2026-12-20')
  assert.equal(normalizePlanDate('12月20日', now), '2026-12-20')
  assert.equal(normalizePlanDate('12-20', now), '2026-12-20')
})

test('normalizePlanDate 已过的月日顺延到明年', () => {
  const now = new Date(2026, 11, 15, 10, 0, 0)
  assert.equal(normalizePlanDate('1月5日', now), '2027-01-05')
  assert.equal(normalizePlanDate('12/15', now), '2026-12-15')
  assert.equal(normalizePlanDate('12-14', now), '2027-12-14')
})

test('normalizePlanDate 非法日历日期不翻滚，返回空串', () => {
  const now = new Date(2026, 11, 15, 10, 0, 0)
  assert.equal(normalizePlanDate('2月31日', now), '')
  assert.equal(normalizePlanDate('2-30', now), '')
  assert.equal(normalizePlanDate('4月31日', now), '')
  assert.equal(normalizePlanDate('2月29日', now), '')
  assert.equal(normalizePlanDate('2026-02-31', now), '')
  assert.equal(normalizePlanDate('2026-13-01', now), '')
  assert.equal(normalizePlanDate('13月1日', now), '')
  assert.equal(normalizePlanDate('0月10日', now), '')
  assert.equal(normalizePlanDate('', now), '')
  assert.equal(normalizePlanDate('随便写点', now), '')
})

test('normalizePlanDate 闰年 2 月 29 日合法', () => {
  const leap = new Date(2028, 0, 5, 10, 0, 0)
  assert.equal(normalizePlanDate('2月29日', leap), '2028-02-29')
  assert.equal(normalizePlanDate('2028-02-29', leap), '2028-02-29')
})
