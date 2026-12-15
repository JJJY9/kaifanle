import { test } from 'node:test'
import assert from 'node:assert/strict'

declare const require: any

const storage: Record<string, any> = {}
;(globalThis as any).wx = {
  getStorageSync(key: string) {
    return Object.prototype.hasOwnProperty.call(storage, key)
      ? storage[key]
      : ''
  },
  setStorageSync(key: string, value: any) {
    storage[key] = value
  },
  removeStorageSync(key: string) {
    delete storage[key]
  }
}

import { getStats } from '../miniprogram/services/demo'
import { dateInputString } from '../miniprogram/utils/format'

test('demo getStats 按用餐日期统计今日，明天预订不计入今日营收', async () => {
  const stats = await getStats()
  // 种子数据：seed-1 待接单 16 元、seed-2 已完成 18 元、seed-4 已完成 18 元，
  // seed-3 是明天 32 元预订单，不应算进今天
  assert.equal(stats.orderCount, 3)
  assert.equal(stats.completed, 2)
  assert.equal(stats.revenue, 52)
})

test('demo getStats 今天到期的预订单（昨天下的单）计入今日', async () => {
  const today = dateInputString()
  const raw = JSON.parse(storage['kfl_orders_v1'])
  const now = Date.now()
  raw.push({
    id: 'preorder-due-today',
    no: '099',
    items: [{ dishId: 'd01', name: '番茄牛腩饭', price: 12, qty: 1 }],
    amount: 12.5,
    meal: 'lunch',
    expectedTime: '12:00',
    mode: '在家吃',
    note: '',
    scheduledDate: today,
    status: 'accepted',
    timeline: [{ status: 'accepted', title: '已接单', time: now }],
    createdAt: now - 24 * 60 * 60 * 1000
  })
  storage['kfl_orders_v1'] = JSON.stringify(raw)
  // 重新走一遍模块初始化，避免订单缓存沿用上一次结果
  delete require.cache[require.resolve('../miniprogram/services/demo')]
  const fresh = require('../miniprogram/services/demo')
  const stats = await fresh.getStats()
  assert.equal(stats.orderCount, 4)
  assert.equal(stats.revenue, 64.5)
})
