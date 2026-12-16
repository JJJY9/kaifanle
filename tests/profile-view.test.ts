import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  countMyCoupons,
  formatErrorLogs,
  formatSyncTime,
  normalizeStatsView
} from '../miniprogram/utils/profile-view'

test('formatSyncTime 今天/昨天/N 天前与非法值', () => {
  const now = new Date(2026, 11, 16, 18, 0).getTime()
  assert.equal(formatSyncTime(0, now), '')
  assert.equal(formatSyncTime(NaN, now), '')
  assert.equal(
    formatSyncTime(new Date(2026, 11, 16, 9, 5).getTime(), now),
    '今天 09:05'
  )
  assert.equal(
    formatSyncTime(new Date(2026, 11, 15, 21, 40).getTime(), now),
    '昨天 21:40'
  )
  assert.equal(
    formatSyncTime(new Date(2026, 11, 13, 8, 0).getTime(), now),
    '3 天前'
  )
  // 设备时钟回拨导致的「未来同步时间」仍按今天展示，不显示负数天
  assert.equal(
    formatSyncTime(new Date(2026, 11, 17, 10, 0).getTime(), now),
    '今天 10:00'
  )
  // 跨月：上月末算昨天
  assert.equal(
    formatSyncTime(
      new Date(2026, 10, 30, 23, 59).getTime(),
      new Date(2026, 11, 1, 8, 0).getTime()
    ),
    '昨天 23:59'
  )
})

test('countMyCoupons 只统计自己的未用未过期券且容错畸形数据', () => {
  const now = 1000000
  assert.equal(countMyCoupons(null, 'me', now), 0)
  assert.equal(countMyCoupons('bad', 'me', now), 0)
  assert.equal(countMyCoupons([{ owner: 'me', status: 'unused' }], '', now), 0)
  const coupons = [
    { owner: 'me', status: 'unused', expiresAt: 0 },
    { owner: 'me', status: 'unused', expiresAt: now + 1 },
    { owner: 'me', status: 'unused', expiresAt: String(now + 100) },
    { owner: 'me', status: 'unused', expiresAt: now - 1 },
    { owner: 'me', status: 'unused', expiresAt: 'abc' },
    { owner: 'me', status: 'used', expiresAt: 0 },
    { owner: 'other', status: 'unused', expiresAt: 0 },
    null,
    'oops'
  ]
  assert.equal(countMyCoupons(coupons, 'me', now), 3)
})

test('formatErrorLogs 容错非数组、null 条目与坏时间', () => {
  assert.equal(formatErrorLogs(null, 0), '')
  assert.equal(formatErrorLogs({ length: 1 }, 0), '')
  assert.equal(formatErrorLogs([null, 'x', {}], new Date(2026, 0, 1, 8, 7).getTime()), '08:07')
  const now = new Date(2026, 0, 1, 12, 0).getTime()
  const text = formatErrorLogs(
    [
      null,
      { time: new Date(2026, 0, 1, 9, 3).getTime(), msg: '  boom  ' },
      { time: 'abc', msg: '坏时间' },
      { msg: '  ' }
    ],
    now
  )
  assert.equal(text, '09:03 boom\n12:00 坏时间\n12:00')
})

test('normalizeStatsView 失败时保留上次统计，畸形字段归零', () => {
  const prev = { month: 3, total: 10, monthSpend: 88.5, favorite: '番茄牛腩饭' }
  assert.deepEqual(normalizeStatsView(null, prev), prev)
  assert.deepEqual(normalizeStatsView(undefined, prev), prev)
  assert.deepEqual(normalizeStatsView({}, null), {
    month: 0,
    total: 0,
    monthSpend: 0,
    favorite: '还没点过'
  })
  assert.deepEqual(
    normalizeStatsView(
      { month: '2', total: '7', monthSpend: '29.700000000000003', favorite: '' },
      prev
    ),
    { month: 2, total: 7, monthSpend: 29.7, favorite: '还没点过' }
  )
  assert.deepEqual(
    normalizeStatsView({ month: -1, total: 'abc', monthSpend: -5, favorite: 123 }, prev),
    { month: 0, total: 0, monthSpend: 0, favorite: '还没点过' }
  )
})
