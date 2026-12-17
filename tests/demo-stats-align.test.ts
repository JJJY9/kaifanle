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

// 演示模式统计按北京时间（UTC+8）自然日归日，夹具日期也按北京时区生成
function chinaKey(ts: number = Date.now()): string {
  const d = new Date(ts + 8 * 60 * 60 * 1000)
  const month = String(d.getUTCMonth() + 1).padStart(2, '0')
  const day = String(d.getUTCDate()).padStart(2, '0')
  return `${d.getUTCFullYear()}-${month}-${day}`
}

function freshDemo(): any {
  // 重新走一遍模块初始化，避免订单缓存沿用上一次结果
  delete require.cache[require.resolve('../miniprogram/services/demo')]
  return require('../miniprogram/services/demo')
}

async function seedStorage(): Promise<void> {
  delete storage['kfl_orders_v1']
  const demo = freshDemo()
  // 触发种子订单初始化并落盘
  await demo.getAllOrders()
}

function pushOrders(orders: any[]): void {
  const raw = JSON.parse(storage['kfl_orders_v1'] || '[]')
  raw.push(...orders)
  storage['kfl_orders_v1'] = JSON.stringify(raw)
}

function round(n: number): number {
  return Math.round(n * 100) / 100
}

test('demo getKitchenReport 容错畸形订单（items 含 null/非数组/坏数量、rating 字符串、ratingTags 非数组）', async () => {
  await seedStorage()
  const base = await freshDemo().getKitchenReport(30)
  assert.ok(base.totalOrders >= 3)
  const baseTomato = base.topDishes.find((d: any) => d.name === '番茄牛腩饭')
  const baseChicken = base.topDishes.find((d: any) => d.name === '照烧鸡腿饭')
  assert.ok(baseTomato && baseChicken)

  pushOrders([
    {
      id: 'bad-report-1',
      no: '801',
      items: [
        null,
        { dishId: 'd01', name: '番茄牛腩饭', price: '18', qty: '2' },
        { dishId: 'd02', name: '照烧鸡腿饭', price: 16, qty: 'oops' }
      ],
      amount: '20',
      meal: 'lunch',
      status: 'completed',
      rating: '3',
      ratingTags: '好吃',
      timeline: [],
      createdAt: Date.now()
    }
  ])
  const report = await freshDemo().getKitchenReport(30)
  assert.equal(report.totalOrders, base.totalOrders + 1)
  assert.equal(report.completed, base.completed + 1)
  assert.equal(report.revenue, round(base.revenue + 20))
  // 字符串评分与云函数口径一致不计入评分统计
  assert.equal(report.ratedCount, base.ratedCount)
  assert.deepEqual(report.topRatedDishes, base.topRatedDishes)
  // 非数组 ratingTags 不参与标签统计、也不抛错
  assert.deepEqual(report.topTags, base.topTags)
  const tomato = report.topDishes.find((d: any) => d.name === '番茄牛腩饭')
  const chicken = report.topDishes.find((d: any) => d.name === '照烧鸡腿饭')
  assert.equal(tomato.qty, baseTomato.qty + 2)
  assert.equal(chicken.qty, baseChicken.qty)
  // 行明细同样容错：番茄牛腩饭份数 +2
  const row = report.dishRows.find((r: any) => r.name === '番茄牛腩饭')
  assert.equal(row.qty, baseTomato.qty + 2)
  assert.ok(Number.isFinite(row.revenue))
})

test('demo getStats 容错畸形订单条目且只统计数字评分', async () => {
  await seedStorage()
  const base = await freshDemo().getStats()
  assert.equal(base.orderCount, 3)
  assert.equal(base.completed, 2)
  assert.equal(base.revenue, 52)
  assert.equal(base.ratedCount, 1)
  pushOrders([
    {
      id: 'bad-stats-1',
      no: '802',
      items: [
        null,
        { dishId: 'd09', name: '测试菜', price: 10, qty: '3' },
        { dishId: 'd10', name: '坏数量菜', price: 10, qty: 'x' }
      ],
      amount: '12.5',
      meal: 'lunch',
      status: 'completed',
      rating: '3',
      scheduledDate: chinaKey(),
      timeline: [],
      createdAt: Date.now()
    }
  ])
  const stats = await freshDemo().getStats()
  assert.equal(stats.orderCount, base.orderCount + 1)
  assert.equal(stats.completed, base.completed + 1)
  assert.equal(stats.revenue, round(base.revenue + 12.5))
  assert.equal(stats.topDish, '测试菜')
  assert.equal(stats.topQty, 3)
  assert.equal(stats.ratedCount, base.ratedCount)
  assert.equal(stats.goodRatings, base.goodRatings)
  assert.equal(stats.avgRating, base.avgRating)
})

test('demo getMyStats 容错畸形订单条目与非字符串 scheduledDate', async () => {
  await seedStorage()
  const base = await freshDemo().getMyStats()
  assert.equal(base.week, 2)
  pushOrders([
    {
      id: 'bad-mystats-1',
      no: '803',
      items: [null, { dishId: 'd09', name: '测试菜', qty: '2' }],
      amount: '10',
      meal: 'lunch',
      status: 'completed',
      scheduledDate: chinaKey(),
      timeline: [],
      createdAt: Date.now()
    },
    {
      id: 'bad-mystats-2',
      no: '804',
      items: 'not-an-array',
      amount: 5,
      meal: 'lunch',
      status: 'completed',
      scheduledDate: 12345,
      timeline: [],
      createdAt: Date.now()
    }
  ])
  const stats = await freshDemo().getMyStats()
  assert.equal(stats.month, base.month + 2)
  assert.equal(stats.monthSpend, round(base.monthSpend + 15))
  assert.equal(stats.week, base.week + 2)
  assert.equal(stats.weekSpend, round(base.weekSpend + 15))
  assert.ok(Number.isFinite(stats.weekFavoriteQty))
})

test('demo getDishSales 校验菜名、按字符串份数累计并覆盖近 30 个自然日', async () => {
  await seedStorage()
  let rejected: any = null
  try {
    await freshDemo().getDishSales('   ')
  } catch (e) {
    rejected = e
  }
  assert.ok(rejected && /缺少菜品名称/.test(String(rejected.message)))

  const DAY = 24 * 60 * 60 * 1000
  const shifted = Date.now() + 8 * 60 * 60 * 1000
  const chinaDayStart = shifted - (shifted % DAY) - 8 * 60 * 60 * 1000
  const earlyTs = chinaDayStart - 29 * DAY + 60 * 60 * 1000
  const longName = '一二三四五六七八九十'.repeat(3) + 'ABCDE'
  pushOrders([
    {
      id: 'sales-early-1',
      no: '805',
      items: [
        null,
        { dishId: 'd09', name: '测试销量菜', price: 12, qty: '2' },
        { dishId: 'd09', name: '测试销量菜', price: 12, qty: 'x' }
      ],
      amount: 24,
      meal: 'lunch',
      status: 'completed',
      scheduledDate: chinaKey(),
      timeline: [],
      createdAt: earlyTs
    },
    {
      id: 'sales-long-1',
      no: '806',
      items: [{ dishId: 'd10', name: longName, price: 9, qty: 1 }],
      amount: 9,
      meal: 'lunch',
      status: 'completed',
      scheduledDate: chinaKey(),
      timeline: [],
      createdAt: Date.now()
    }
  ])
  const demo = freshDemo()
  const sales = await demo.getDishSales(' 测试销量菜 ')
  assert.equal(sales.name, '测试销量菜')
  assert.equal(sales.qty, 2)
  assert.equal(sales.orders, 1)
  const longSales = await demo.getDishSales(longName)
  assert.equal(longSales.name, longName.slice(0, 30))
})

test('demo getDishStats 跳过 null 条目并按坏数量安全计份', async () => {
  await seedStorage()
  pushOrders([
    {
      id: 'dishstats-1',
      no: '807',
      items: [null, { dishId: 'd01', qty: '2' }, { dishId: 'd01', qty: 'x' }],
      amount: 36,
      meal: 'lunch',
      status: 'completed',
      rating: 3,
      scheduledDate: chinaKey(),
      timeline: [],
      createdAt: Date.now()
    }
  ])
  // 种子：d01 两道（seed-2 未评价、seed-4 评 2 分），加本单 2 份评 3 分
  const stats = await freshDemo().getDishStats('d01')
  assert.equal(stats.orders, 3)
  assert.equal(stats.qty, 4)
  assert.equal(stats.ratedCount, 2)
  assert.equal(stats.avgRating, 2.5)
  assert.equal(stats.goodRate, 50)
})

test('demo getOrdersInRange 真实日历校验与最多一年限制对齐云函数', async () => {
  await seedStorage()
  let bad: any = null
  try {
    await freshDemo().getOrdersInRange('2026-02-31', '2026-03-02')
  } catch (e) {
    bad = e
  }
  assert.ok(bad && /日期范围不正确/.test(String(bad.message)))
  let tooLong: any = null
  try {
    await freshDemo().getOrdersInRange('2025-01-01', '2026-12-01')
  } catch (e) {
    tooLong = e
  }
  assert.ok(tooLong && /最多一年/.test(String(tooLong.message)))
  const today = chinaKey()
  const list = await freshDemo().getOrdersInRange(today, today)
  assert.ok(Array.isArray(list))
})
