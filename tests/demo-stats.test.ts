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

// 演示模式统计按北京时间（UTC+8）自然日归日，夹具日期也按北京时区生成，
// 不随测试进程本地时区（如 UTC CI）漂移
function chinaKey(ts: number = Date.now()): string {
  const d = new Date(ts + 8 * 60 * 60 * 1000)
  const month = String(d.getUTCMonth() + 1).padStart(2, '0')
  const day = String(d.getUTCDate()).padStart(2, '0')
  return `${d.getUTCFullYear()}-${month}-${day}`
}

test('demo getStats 按用餐日期统计今日，明天预订不计入今日营收', async () => {
  const stats = await getStats()
  // 种子数据：seed-1 待接单 16 元、seed-2 已完成 18 元、seed-4 已完成 18 元，
  // seed-3 是明天 32 元预订单，不应算进今天
  assert.equal(stats.orderCount, 3)
  assert.equal(stats.completed, 2)
  assert.equal(stats.revenue, 52)
})

test('demo getStats 今天到期的预订单（昨天下的单）计入今日', async () => {
  const today = chinaKey()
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

test('demo getMyStats 本周按用餐日期归周：周日晚订的周一单计入、未来预订单与已取消单不计', async () => {
  const nowMs = Date.now()
  const shifted = new Date(nowMs + 8 * 60 * 60 * 1000)
  const offset = (shifted.getUTCDay() + 6) % 7
  const todayKey = chinaKey(nowMs)
  const tomorrowKey = chinaKey(nowMs + 24 * 60 * 60 * 1000)
  const weekStartKey = chinaKey(nowMs - offset * 24 * 60 * 60 * 1000)
  const sundayNight =
    Date.parse(weekStartKey + 'T00:00:00+08:00') - 60 * 60 * 1000
  storage['kfl_orders_v1'] = JSON.stringify([
    // 保留符合当天特征的种子占位，避免 loadOrders 触发隔天重建把夹具冲掉；
    // 这些占位单都是待接单、排到明天的，不参与本周已完成统计
    {
      id: 'seed-1',
      no: '001',
      items: [],
      amount: 16,
      meal: 'lunch',
      status: 'pending',
      scheduledDate: tomorrowKey,
      adminUnread: 1,
      customerUnread: 2,
      urgedAt: 0,
      urgeCount: 0,
      messages: [{ id: 'm1', role: 'customer', content: '辛苦啦', at: nowMs }],
      timeline: [],
      createdAt: nowMs
    },
    {
      id: 'seed-3',
      no: '003',
      items: [],
      amount: 32,
      meal: 'dinner',
      status: 'pending',
      scheduledDate: tomorrowKey,
      timeline: [],
      createdAt: nowMs
    },
    {
      id: 'seed-4',
      no: '004',
      items: [],
      amount: 18,
      meal: 'lunch',
      status: 'pending',
      scheduledDate: tomorrowKey,
      timeline: [],
      createdAt: nowMs
    },
    {
      id: 'week-sun-preorder',
      no: '101',
      items: [{ dishId: 'd02', name: '照烧鸡腿饭', price: 16, qty: 2 }],
      amount: 32,
      meal: 'lunch',
      status: 'completed',
      scheduledDate: weekStartKey,
      timeline: [],
      createdAt: sundayNight
    },
    {
      id: 'week-today',
      no: '102',
      items: [{ dishId: 'd02', name: '照烧鸡腿饭', price: 16, qty: 1 }],
      amount: 16,
      meal: 'lunch',
      status: 'completed',
      scheduledDate: todayKey,
      timeline: [],
      createdAt: nowMs
    },
    {
      id: 'week-future',
      no: '103',
      items: [{ dishId: 'd01', name: '番茄牛腩饭', price: 18, qty: 1 }],
      amount: 18,
      meal: 'lunch',
      status: 'completed',
      scheduledDate: tomorrowKey,
      timeline: [],
      createdAt: nowMs
    },
    {
      id: 'week-cancelled',
      no: '104',
      items: [{ dishId: 'd01', name: '番茄牛腩饭', price: 18, qty: 1 }],
      amount: 18,
      meal: 'lunch',
      status: 'cancelled',
      scheduledDate: todayKey,
      timeline: [],
      createdAt: nowMs
    }
  ])
  delete require.cache[require.resolve('../miniprogram/services/demo')]
  const fresh = require('../miniprogram/services/demo')
  const stats = await fresh.getMyStats()
  assert.equal(stats.week, 2)
  assert.equal(stats.weekSpend, 48)
  assert.equal(stats.weekFavorite, '照烧鸡腿饭')
  assert.equal(stats.weekFavoriteQty, 3)
})
