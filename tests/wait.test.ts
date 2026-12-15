import { test } from 'node:test'
import assert from 'node:assert/strict'
import { sameDayWaitText } from '../miniprogram/utils/wait'

const at = (y: number, m: number, d: number, h = 0, min = 0, s = 0) =>
  new Date(y, m - 1, d, h, min, s).getTime()

test('sameDayWaitText 无效时间返回空串', () => {
  const now = at(2026, 11, 18, 12, 0)
  assert.equal(sameDayWaitText(0, now), '')
  assert.equal(sameDayWaitText(NaN, now), '')
  assert.equal(sameDayWaitText(undefined as any, now), '')
  assert.equal(sameDayWaitText(null as any, now), '')
  assert.equal(sameDayWaitText(Infinity, now), '')
})

test('sameDayWaitText 跨天不显示已等分钟', () => {
  // 昨天深夜下单、今天凌晨查看
  assert.equal(
    sameDayWaitText(at(2026, 11, 17, 23, 50), at(2026, 11, 18, 0, 10)),
    ''
  )
  // 同一时刻但跨天
  assert.equal(
    sameDayWaitText(at(2026, 11, 17, 8, 0), at(2026, 11, 18, 8, 0)),
    ''
  )
  // 跨月同日不同天
  assert.equal(
    sameDayWaitText(at(2026, 11, 30, 8, 0), at(2026, 12, 1, 8, 0)),
    ''
  )
})

test('sameDayWaitText 不足 1 分钟不显示', () => {
  const now = at(2026, 11, 18, 12, 0, 0)
  assert.equal(sameDayWaitText(now, now), '')
  assert.equal(sameDayWaitText(now - 59 * 1000, now), '')
})

test('sameDayWaitText 满 1 分钟起按分钟向下取整', () => {
  const now = at(2026, 11, 18, 12, 0, 0)
  assert.equal(sameDayWaitText(now - 60 * 1000, now), '已等 1 分钟')
  assert.equal(sameDayWaitText(now - 5 * 60 * 1000 - 59 * 1000, now), '已等 5 分钟')
  assert.equal(sameDayWaitText(now - 59 * 60 * 1000, now), '已等 59 分钟')
  // 当天 00:05 下单到 23:55：全天有效，不因跨小时截断
  assert.equal(
    sameDayWaitText(at(2026, 11, 18, 0, 5), at(2026, 11, 18, 23, 55)),
    '已等 1430 分钟'
  )
})

test('sameDayWaitText 支持自定义 minMinutes 阈值', () => {
  const now = at(2026, 11, 18, 12, 0, 0)
  assert.equal(sameDayWaitText(now - 4 * 60 * 1000, now, 5), '')
  assert.equal(sameDayWaitText(now - 5 * 60 * 1000, now, 5), '已等 5 分钟')
  assert.equal(sameDayWaitText(now - 2 * 60 * 1000, now, 2), '已等 2 分钟')
})

test('sameDayWaitText 下单时间晚于当前时间不显示', () => {
  const now = at(2026, 11, 18, 12, 0, 0)
  assert.equal(sameDayWaitText(now + 10 * 60 * 1000, now), '')
  assert.equal(sameDayWaitText(now + 60 * 1000, now), '')
})
