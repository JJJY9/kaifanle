import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  effectiveOrderDate,
  summarizeFootprint
} from '../miniprogram/utils/footprint'

const NOW = new Date(2026, 11, 15, 10, 0, 0)

const ORDERS = [
  {
    id: 'a',
    status: 'completed',
    scheduledDate: '2026-12-14',
    amount: 30,
    rating: 3,
    items: [{ name: '红烧肉', qty: 2, price: 15 }]
  },
  {
    id: 'b',
    status: 'completed',
    scheduledDate: '2026-12-15',
    amount: 20,
    rating: 2,
    items: [{ name: '番茄炒蛋', qty: 1, price: 20 }]
  },
  {
    id: 'future',
    status: 'pending',
    scheduledDate: '2026-12-16',
    amount: 99,
    items: [{ name: '红烧肉', qty: 5, price: 10 }]
  },
  {
    id: 'cancelled',
    status: 'cancelled',
    scheduledDate: '2026-12-10',
    amount: 100,
    items: [{ name: '红烧肉', qty: 9, price: 10 }]
  },
  {
    id: 'last',
    status: 'completed',
    scheduledDate: '2026-11-20',
    amount: 40,
    rating: 2,
    items: [
      { name: '红烧肉', qty: 1, price: 40 },
      { name: '清蒸鱼', qty: 3, price: 12 }
    ]
  }
]

test('effectiveOrderDate 优先用餐日期，缺失时回退下单日期', () => {
  assert.equal(effectiveOrderDate({ scheduledDate: '2026-12-01' }), '2026-12-01')
  const ts = new Date(2026, 10, 30, 23, 30).getTime()
  assert.equal(effectiveOrderDate({ createdAt: ts }), '2026-11-30')
  assert.equal(effectiveOrderDate({}), '')
  assert.equal(effectiveOrderDate(null), '')
  assert.equal(effectiveOrderDate({ createdAt: 'bad' }), '')
})

test('summarizeFootprint 本月口径：排除未来预订与取消单', () => {
  const sum = summarizeFootprint(ORDERS, NOW, 0)
  assert.equal(sum.monthOffset, 0)
  assert.equal(sum.monthLabel, '本月')
  assert.equal(sum.monthText, '2026 年 12 月')
  assert.equal(sum.monthOrders, 2)
  assert.equal(sum.monthSpend, 50)
  assert.equal(sum.favorite, '红烧肉')
  assert.equal(sum.topDishes.length, 2)
  assert.equal(sum.topDishes[0].name, '红烧肉')
  assert.equal(sum.topDishes[0].qty, 2)
  assert.equal(sum.topDishes[0].amount, 30)
  assert.equal(sum.topDishes[1].name, '番茄炒蛋')
  assert.equal(sum.ratedCount, 2)
  assert.equal(sum.avgRating, 2.5)
  assert.equal(sum.streakDays, 2)
  assert.equal(sum.currentOrders, 2)
  assert.equal(sum.currentRatedCount, 2)
  assert.equal(sum.currentStreakDays, 2)
})

test('summarizeFootprint 上月口径：最常点按查看月份统计，成就仍按当前月', () => {
  const sum = summarizeFootprint(ORDERS, NOW, 1)
  assert.equal(sum.monthOffset, 1)
  assert.equal(sum.monthLabel, '上月')
  assert.equal(sum.monthText, '2026 年 11 月')
  assert.equal(sum.monthOrders, 1)
  assert.equal(sum.monthSpend, 40)
  assert.equal(sum.favorite, '清蒸鱼')
  assert.equal(sum.topDishes[0].name, '清蒸鱼')
  assert.equal(sum.topDishes[0].qty, 3)
  assert.equal(sum.topDishes[0].amount, 36)
  assert.equal(sum.ratedCount, 1)
  assert.equal(sum.avgRating, 2)
  assert.equal(sum.streakDays, 1)
  // 成就进度不随查看月份跳动
  assert.equal(sum.currentOrders, 2)
  assert.equal(sum.currentRatedCount, 2)
  assert.equal(sum.currentStreakDays, 2)
})

test('跨年时上月为去年 12 月', () => {
  const jan = new Date(2027, 0, 3, 9, 0, 0)
  const sum = summarizeFootprint(
    [
      {
        status: 'completed',
        scheduledDate: '2026-12-31',
        amount: 10,
        items: [{ name: '饺子', qty: 1, price: 10 }]
      }
    ],
    jan,
    1
  )
  assert.equal(sum.monthText, '2026 年 12 月')
  assert.equal(sum.monthOrders, 1)
  assert.equal(sum.favorite, '饺子')
  assert.equal(sum.currentOrders, 0)
})

test('连吃天数取最长连续，同一天多单不叠加，取消单不计', () => {
  const orders = [
    { status: 'completed', scheduledDate: '2026-12-01' },
    { status: 'completed', scheduledDate: '2026-12-01' },
    { status: 'completed', scheduledDate: '2026-12-02' },
    { status: 'completed', scheduledDate: '2026-12-03' },
    { status: 'cancelled', scheduledDate: '2026-12-04' },
    { status: 'completed', scheduledDate: '2026-12-05' },
    { status: 'completed', scheduledDate: '2026-12-06' }
  ]
  const sum = summarizeFootprint(orders, NOW, 0)
  assert.equal(sum.streakDays, 3)
  assert.equal(sum.monthOrders, 6)
})

test('异常数据容错：非数组条目/坏金额/坏条目字段', () => {
  const orders = [
    null,
    { status: 'completed', scheduledDate: '2026-12-02', amount: 'abc', items: 'bad' },
    {
      status: 'completed',
      scheduledDate: '2026-12-02',
      amount: 0.1,
      items: [{ name: '神秘菜', qty: 2, price: 'x' }, { name: '坏数量', qty: 'y', price: 5 }, null]
    },
    { status: 'completed', scheduledDate: '2026-12-03', amount: 0.2, items: [] }
  ]
  const sum = summarizeFootprint(orders, NOW, 0)
  assert.equal(sum.monthOrders, 3)
  assert.equal(sum.monthSpend, 0.3)
  assert.equal(sum.favorite, '神秘菜')
  assert.equal(sum.topDishes[0].name, '神秘菜')
  assert.equal(sum.topDishes[0].qty, 2)
  assert.equal(sum.topDishes[0].amount, 0)
  assert.equal(sum.topDishes[1].name, '坏数量')
  assert.equal(sum.topDishes[1].qty, 0)
  assert.equal(sum.ratedCount, 0)
  assert.equal(sum.avgRating, 0)
  assert.equal(summarizeFootprint(null as any, NOW, 0).monthOrders, 0)
})

test('无 scheduledDate 的老订单按下单时间归月', () => {
  const ts = new Date(2026, 11, 15, 8, 0).getTime()
  const sum = summarizeFootprint(
    [{ status: 'completed', createdAt: ts, amount: 12, items: [{ name: '豆浆', qty: 1, price: 12 }] }],
    NOW,
    0
  )
  assert.equal(sum.monthOrders, 1)
  assert.equal(sum.favorite, '豆浆')
  assert.equal(sum.monthSpend, 12)
})
