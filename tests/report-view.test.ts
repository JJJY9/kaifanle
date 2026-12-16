import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  buildCategoryStats,
  buildDailyBars,
  buildMonthCompare,
  buildMonthGoal,
  buildReportCompare,
  buildReportHealth,
  normalizeLowStockThreshold,
  normalizeReportCategories,
  normalizeReportPayload,
  parseReportHealthFilter
} from '../miniprogram/utils/report-view'

function expectThrow(fn: () => void) {
  let error: any = null
  try {
    fn()
  } catch (e) {
    error = e
  }
  assert.ok(error, '应当抛出异常')
  assert.ok(String((error && error.message) || '').indexOf('月报数据异常') > -1)
}

test('normalizeReportPayload 拒绝非对象月报', () => {
  expectThrow(() => normalizeReportPayload(null))
  expectThrow(() => normalizeReportPayload(undefined))
  expectThrow(() => normalizeReportPayload('bad'))
  expectThrow(() => normalizeReportPayload([]))
})

test('normalizeReportPayload 畸形字段清洗', () => {
  const payload = normalizeReportPayload(
    {
      days: 'abc',
      revenue: '100.5',
      totalOrders: 3,
      cancelled: -1,
      monthRevenue: 'oops',
      daily: [
        null,
        { date: '12-01', label: '12/1', amount: '12.5', count: 2 },
        { amount: 'abc' },
        { amount: -5 }
      ],
      dishRows: [
        null,
        'x',
        {
          id: 'd1',
          name: '红烧肉',
          categoryId: 'c1',
          status: 'on',
          qty: 2,
          revenue: 30,
          cost: 'abc',
          profit: 10,
          margin: '33'
        },
        {
          name: '坏成本',
          qty: 1,
          revenue: 5,
          cost: '',
          profit: null,
          margin: null
        }
      ],
      topDishes: [null, { name: '红烧肉', qty: '2', revenue: 30 }],
      slowDishes: [
        { id: 'd2', name: '卖不动', status: 'on', stock: 'x', qty: -1, revenue: null },
        null
      ],
      mealStats: [
        null,
        { meal: 'supper', count: 1, revenue: 2 },
        { meal: 'lunch', count: '2', revenue: '18' },
        { meal: 'lunch', count: 5, revenue: 99 },
        { meal: 'dinner', count: 1, revenue: 'oops' }
      ],
      topTags: [null, { name: '  ', count: 2 }, { name: '好吃', count: '3' }],
      topRatedDishes: [
        null,
        { name: '番茄牛腩饭', avgRating: '2.5', ratedCount: 2, extra: 'x' }
      ],
      costStats: null,
      minRatedOrders: 0,
      previousMonth: 'bad'
    },
    7
  )
  assert.equal(payload.days, 7)
  assert.equal(payload.startDate, '')
  assert.equal(payload.endDate, '')
  assert.equal(payload.revenue, 100.5)
  assert.equal(payload.totalOrders, 3)
  assert.equal(payload.cancelled, 0)
  assert.equal(payload.monthRevenue, 0)
  assert.equal(payload.monthOrders, 0)
  assert.equal(payload.previousMonth, null)
  assert.equal(payload.minRatedOrders, 2)
  assert.deepEqual(payload.daily, [
    { date: '12-01', label: '12/1', amount: 12.5, count: 2 },
    { date: '', label: '', amount: 0, count: 0 },
    { date: '', label: '', amount: 0, count: 0 }
  ])
  assert.equal(payload.dishRows.length, 2)
  assert.equal(payload.dishRows[0].revenue, 30)
  assert.equal(payload.dishRows[0].cost, null)
  assert.equal(payload.dishRows[0].margin, 33)
  assert.equal(payload.dishRows[1].cost, null)
  assert.deepEqual(payload.topDishes, [
    { id: '', name: '红烧肉', qty: 2, revenue: 30 }
  ])
  assert.deepEqual(payload.slowDishes, [
    { id: 'd2', name: '卖不动', status: 'on', stock: null, qty: 0, revenue: 0 }
  ])
  assert.deepEqual(payload.mealStats, [
    { meal: 'lunch', count: 2, revenue: 18 },
    { meal: 'dinner', count: 1, revenue: 0 }
  ])
  assert.deepEqual(payload.topTags, [{ name: '好吃', count: 3 }])
  assert.equal(payload.topRatedDishes.length, 1)
  assert.equal(
    Object.keys(payload.topRatedDishes[0]).sort().join(','),
    'avgRating,name,ratedCount'
  )
  assert.equal(payload.topRatedDishes[0].avgRating, 2.5)
  assert.equal(payload.topRatedDishes[0].ratedCount, 2)
  assert.deepEqual(payload.costStats, {
    qty: 0,
    revenue: 0,
    cost: 0,
    profit: 0,
    margin: 0
  })
})

test('normalizeReportPayload 保留正常月报字段与兜底天数', () => {
  const payload = normalizeReportPayload(
    {
      days: 30,
      startDate: '2026-11-17',
      endDate: '2026-12-16',
      totalOrders: 4,
      completed: 3,
      cancelled: 1,
      revenue: 88.8,
      avgOrder: 22.2,
      monthRevenue: 50.5,
      monthOrders: 2,
      previousMonth: {
        revenue: '12',
        orders: '1',
        startDate: '2026-10-01',
        endDate: '2026-10-16'
      },
      costStats: { qty: 2, revenue: 36, cost: 12, profit: 24, margin: 67 },
      ratedCount: 2,
      avgRating: 2.5,
      goodRate: 50,
      repliedRatings: 2,
      replyRate: 100,
      minRatedOrders: 3
    },
    7
  )
  assert.equal(payload.days, 30)
  assert.equal(payload.startDate, '2026-11-17')
  assert.equal(payload.endDate, '2026-12-16')
  assert.equal(payload.completed, 3)
  assert.equal(payload.avgOrder, 22.2)
  assert.equal(payload.monthOrders, 2)
  assert.deepEqual(payload.previousMonth, {
    revenue: 12,
    orders: 1,
    startDate: '2026-10-01',
    endDate: '2026-10-16'
  })
  assert.equal(payload.costStats.margin, 67)
  assert.equal(payload.minRatedOrders, 3)
  assert.deepEqual(payload.daily, [])
  assert.deepEqual(payload.topDishes, [])
  assert.deepEqual(payload.topRatedDishes, [])

  const fallback = normalizeReportPayload({ totalOrders: 1 }, 30)
  assert.equal(fallback.days, 30)
  const fallback7 = normalizeReportPayload({}, 7)
  assert.equal(fallback7.days, 7)
})

test('buildReportHealth 与库存阈值容错', () => {
  assert.equal(normalizeLowStockThreshold(null), 3)
  assert.equal(normalizeLowStockThreshold('bad'), 3)
  assert.equal(normalizeLowStockThreshold({ lowStockThreshold: 5.9 }), 5)
  assert.equal(normalizeLowStockThreshold({ lowStockThreshold: 0 }), 0)
  assert.equal(normalizeLowStockThreshold({ lowStockThreshold: -1 }), 3)
  assert.equal(normalizeLowStockThreshold({ lowStockThreshold: 100 }), 3)
  assert.equal(normalizeLowStockThreshold({ lowStockThreshold: 'abc' }), 3)

  const empty = buildReportHealth('bad', null)
  assert.deepEqual(empty, {
    total: 0,
    lowStockThreshold: 3,
    noRecipe: 0,
    soldout: 0,
    off: 0,
    lowStock: 0,
    noCost: 0
  })

  const health = buildReportHealth(
    [
      null,
      'x',
      { status: 'on', stock: 2, cost: 1, recipe: '步骤' },
      { status: 'on', stock: 5, cost: 0, recipe: '' },
      { status: 'soldout', stock: 3, cost: '2' },
      { status: 'on', stock: 0 },
      { status: 'off', stock: 10 },
      { status: 'on', stock: NaN }
    ],
    { lowStockThreshold: 3 }
  )
  assert.deepEqual(health, {
    total: 6,
    lowStockThreshold: 3,
    noRecipe: 5,
    soldout: 2,
    off: 1,
    lowStock: 2,
    noCost: 4
  })
})

test('normalizeReportCategories 与 buildCategoryStats 畸形数据容错', () => {
  assert.deepEqual(normalizeReportCategories(null), {})
  assert.deepEqual(normalizeReportCategories('bad'), {})
  assert.deepEqual(
    normalizeReportCategories([
      'bad',
      { id: '', name: '空id' },
      { id: 'c1' },
      { id: 'c1', name: ' 主菜 ' }
    ]),
    { c1: '主菜' }
  )

  const rows = [
    null,
    { categoryId: 'c1', qty: 2, revenue: 40, cost: 10, profit: 30 },
    { categoryId: 'c1', qty: 1, revenue: 20, cost: null, profit: null },
    { categoryId: 'c2', qty: 0, revenue: 0, cost: null },
    { categoryId: 'c3', qty: 1, revenue: 'bad', cost: 5, profit: 5 },
    { categoryId: 'c4', qty: 1, revenue: 10, cost: 'abc', profit: null },
    { categoryId: 'c9', qty: 1, revenue: 10, cost: 1, profit: 9 }
  ]
  const categories = [
    { id: 'c1', name: '主菜' },
    { id: 'c3', name: '零营收' },
    { id: 'c4', name: '坏成本' }
  ]
  const byRevenue = buildCategoryStats(rows, categories, 'revenue')
  assert.deepEqual(
    byRevenue.map(item => item.name),
    ['主菜', '坏成本', '零营收']
  )
  assert.equal(byRevenue[0].qty, 3)
  assert.equal(byRevenue[0].revenue, 60)
  assert.equal(byRevenue[0].cost, null)
  assert.equal(byRevenue[0].profit, null)
  assert.equal(byRevenue[0].margin, null)
  // 有成本但营收为 0：保留成本与毛利，毛利率为 null
  assert.equal(byRevenue[2].revenue, 0)
  assert.equal(byRevenue[2].cost, 5)
  assert.equal(byRevenue[2].profit, 5)
  assert.equal(byRevenue[2].margin, null)
  // 成本字段非数值按缺失处理
  assert.equal(byRevenue[1].cost, null)

  const byQty = buildCategoryStats(rows, categories, 'qty')
  assert.deepEqual(
    byQty.map(item => item.name),
    ['主菜', '坏成本', '零营收']
  )
  assert.deepEqual(buildCategoryStats('bad', categories, 'revenue'), [])
})

test('buildDailyBars 金额与柱高容错', () => {
  assert.deepEqual(buildDailyBars(null), { bars: [], maxAmount: 0 })
  const { bars, maxAmount } = buildDailyBars([
    null,
    { date: 'a', label: 'A', amount: 0 },
    { date: 'b', label: 'B', amount: 'x' },
    { date: 'c', label: 'C', amount: 10 },
    { date: 'd', label: 'D', amount: 5 }
  ])
  assert.equal(maxAmount, 10)
  assert.deepEqual(
    bars.map(bar => bar.amount),
    [0, 0, 10, 5]
  )
  assert.deepEqual(
    bars.map(bar => bar.height),
    [3, 3, 100, 50]
  )
  assert.deepEqual(
    bars.map(bar => bar.showLabel),
    [true, false, false, true]
  )
  assert.deepEqual(bars[2], {
    date: 'c',
    label: 'C',
    amount: 10,
    height: 100,
    showLabel: false
  })
})

test('buildReportCompare 周对比口径与文案', () => {
  assert.equal(buildReportCompare([], 7), null)
  const prevWeek = Array.from({ length: 7 }, (_, i) => ({
    amount: 10,
    count: 1,
    date: 'p' + i
  }))
  const thisWeek = Array.from({ length: 7 }, (_, i) => ({
    amount: 20,
    count: 2,
    date: 't' + i
  }))
  const up = buildReportCompare([null, ...prevWeek, ...thisWeek], 30)
  assert.ok(up)
  assert.equal(up!.thisRevenue, 140)
  assert.equal(up!.prevRevenue, 70)
  assert.equal(up!.thisCount, 14)
  assert.equal(up!.prevCount, 7)
  assert.equal(up!.revenueDelta, 100)
  assert.equal(up!.countDelta, 100)
  assert.equal(up!.revenueText, '比上周 +100%')
  assert.equal(up!.countText, '比上周 +100%')
  assert.equal(up!.trend, 'up')

  const zero = buildReportCompare(
    [
      ...Array.from({ length: 7 }, () => ({ amount: 0, count: 0 })),
      ...Array.from({ length: 7 }, (_, i) => ({ amount: i ? 0 : 10, count: i ? 0 : 1 }))
    ],
    30
  )
  assert.ok(zero)
  assert.equal(zero!.revenueDelta, null)
  assert.equal(zero!.revenueText, '上周还没有营收')
  assert.equal(zero!.countText, '上周还没有订单')
  assert.equal(zero!.trend, 'flat')

  const flat = buildReportCompare(
    [...thisWeek, ...thisWeek].map(day => ({ amount: 10, count: 1 })),
    30
  )
  assert.ok(flat)
  assert.equal(flat!.revenueDelta, 0)
  assert.equal(flat!.revenueText, '比上周 0%')
  assert.equal(flat!.trend, 'flat')

  const none = buildReportCompare([], 30)
  assert.ok(none)
  assert.equal(none!.revenueText, '持平')
  assert.equal(none!.countText, '持平')

  const down = buildReportCompare(
    [
      ...Array.from({ length: 7 }, () => ({ amount: 20, count: 2 })),
      ...Array.from({ length: 7 }, () => ({ amount: 10, count: 1 }))
    ],
    30
  )
  assert.ok(down)
  assert.equal(down!.revenueDelta, -50)
  assert.equal(down!.revenueText, '比上周 -50%')
  assert.equal(down!.trend, 'down')
})

test('buildMonthGoal 月度目标计算', () => {
  assert.deepEqual(buildMonthGoal(null, 100), {
    monthlyGoal: 0,
    monthGoalPercent: 0,
    monthGoalText: ''
  })
  assert.deepEqual(buildMonthGoal({ monthlyGoal: 5000 }, 2000), {
    monthlyGoal: 5000,
    monthGoalPercent: 40,
    monthGoalText: '还差 ¥3000'
  })
  assert.deepEqual(buildMonthGoal({ monthlyGoal: 5000 }, 6000), {
    monthlyGoal: 5000,
    monthGoalPercent: 100,
    monthGoalText: '本月达标啦 🎉'
  })
  assert.deepEqual(buildMonthGoal({ monthlyGoal: 3.9 }, 1), {
    monthlyGoal: 3,
    monthGoalPercent: 33,
    monthGoalText: '还差 ¥2'
  })
  assert.equal(buildMonthGoal({ monthlyGoal: -1 }, 100).monthlyGoal, 0)
  assert.equal(buildMonthGoal({ monthlyGoal: 1000000 }, 100).monthlyGoal, 0)
  assert.equal(buildMonthGoal({ monthlyGoal: 'abc' }, 100).monthlyGoal, 0)
  assert.equal(buildMonthGoal({ monthlyGoal: 5000 }, 'abc').monthGoalPercent, 0)
})

test('buildMonthCompare 上月同期容错', () => {
  assert.equal(buildMonthCompare(null, 100), null)
  assert.equal(buildMonthCompare('bad', 100), null)
  assert.deepEqual(
    buildMonthCompare(
      {
        revenue: '100',
        orders: '2',
        startDate: '2026-11-01',
        endDate: '2026-11-16'
      },
      150
    ),
    {
      revenue: 100,
      orders: 2,
      rangeText: '11-01 - 11-16',
      text: '较上月同期 +50%',
      trend: 'up'
    }
  )
  const zero = buildMonthCompare(
    { revenue: 0, orders: 0, startDate: '2026-11-01', endDate: '2026-11-16' },
    0
  )
  assert.equal(zero!.text, '持平')
  assert.equal(zero!.trend, 'flat')
  const noPrev = buildMonthCompare({ revenue: 0, orders: 0 }, 50)
  assert.equal(noPrev!.text, '上月同期还没有营收')
  assert.equal(noPrev!.trend, 'flat')
  const down = buildMonthCompare({ revenue: 100, orders: 1 }, 50)
  assert.equal(down!.text, '较上月同期 -50%')
  assert.equal(down!.trend, 'down')
  const bad = buildMonthCompare({ revenue: 'x', orders: null }, 0)
  assert.equal(bad!.revenue, 0)
  assert.equal(bad!.orders, 0)
  assert.equal(bad!.rangeText, ' - ')
})

test('parseReportHealthFilter 白名单', () => {
  assert.equal(parseReportHealthFilter('missing'), 'missing')
  assert.equal(parseReportHealthFilter('low'), 'low')
  assert.equal(parseReportHealthFilter('soldout'), 'soldout')
  assert.equal(parseReportHealthFilter('off'), 'off')
  assert.equal(parseReportHealthFilter('cost'), 'cost')
  assert.equal(parseReportHealthFilter('all'), null)
  assert.equal(parseReportHealthFilter('../x'), null)
  assert.equal(parseReportHealthFilter(undefined), null)
  assert.equal(parseReportHealthFilter(null), null)
})
