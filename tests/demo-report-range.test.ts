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

import { dateInputString } from '../miniprogram/utils/format'

function freshDemo(): any {
  // 重新走一遍模块初始化，避免订单缓存沿用上一次结果
  delete require.cache[require.resolve('../miniprogram/services/demo')]
  return require('../miniprogram/services/demo')
}

function dayTs(offsetDays: number): number {
  const now = new Date()
  return new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate() + offsetDays,
    12,
    0,
    0
  ).getTime()
}

test('demo getOrdersInRange 按日期区间过滤、倒序返回并排除非法 createdAt', async () => {
  const demo = freshDemo()
  // 触发种子数据初始化，再追加区间内外与非法时间戳的订单
  await demo.getAllOrders()
  const raw = JSON.parse(storage['kfl_orders_v1'] || '[]')
  const inA = dayTs(-3)
  const inB = dayTs(-2)
  const outBefore = dayTs(-5)
  const outAfter = dayTs(0)
  raw.push(
    {
      id: 'range-in-a',
      no: '901',
      items: [],
      amount: 10,
      meal: 'lunch',
      status: 'completed',
      createdAt: inA,
      timeline: []
    },
    {
      id: 'range-in-b',
      no: '902',
      items: [],
      amount: 20,
      meal: 'dinner',
      status: 'cancelled',
      createdAt: inB,
      timeline: []
    },
    {
      id: 'range-out-before',
      no: '903',
      items: [],
      amount: 30,
      meal: 'lunch',
      status: 'completed',
      createdAt: outBefore,
      timeline: []
    },
    {
      id: 'range-out-after',
      no: '904',
      items: [],
      amount: 40,
      meal: 'lunch',
      status: 'completed',
      createdAt: outAfter,
      timeline: []
    },
    {
      id: 'range-invalid-ts',
      no: '905',
      items: [],
      amount: 50,
      meal: 'lunch',
      status: 'completed',
      createdAt: 0,
      timeline: []
    }
  )
  storage['kfl_orders_v1'] = JSON.stringify(raw)
  const demo2 = freshDemo()
  const startDate = dateInputString(new Date(inA))
  const endDate = dateInputString(new Date(inB))
  const list = await demo2.getOrdersInRange(startDate, endDate)
  const ids = list.map((order: any) => order.id)
  assert.ok(ids.indexOf('range-in-a') > -1)
  assert.ok(ids.indexOf('range-in-b') > -1)
  assert.equal(ids.indexOf('range-out-before'), -1)
  assert.equal(ids.indexOf('range-out-after'), -1)
  assert.equal(ids.indexOf('range-invalid-ts'), -1)
  // 按 createdAt 倒序：较晚的 range-in-b 排在 range-in-a 前面
  assert.ok(ids.indexOf('range-in-b') < ids.indexOf('range-in-a'))
})

async function expectReject(promise: Promise<any>) {
  let failed = false
  try {
    await promise
  } catch (e) {
    failed = true
  }
  assert.equal(failed, true)
}

test('demo getOrdersInRange 非法日期或起止倒置时报错', async () => {
  const demo = freshDemo()
  await expectReject(demo.getOrdersInRange('2026/12/01', '2026-12-02'))
  await expectReject(demo.getOrdersInRange('2026-12-02', '2026-12-01'))
})
