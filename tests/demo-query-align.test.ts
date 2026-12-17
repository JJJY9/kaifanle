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

function resetStorage() {
  Object.keys(storage).forEach(key => delete storage[key])
}

function freshDemo(): any {
  delete require.cache[require.resolve('../miniprogram/services/demo')]
  return require('../miniprogram/services/demo')
}

async function seedOrders(orders: any[]) {
  const demo = freshDemo()
  // 触发种子数据初始化后替换成测试专用订单，避免示例订单干扰计数
  await demo.getAllOrders()
  storage['kfl_orders_v1'] = JSON.stringify(orders)
}

function makeOrder(id: string, extra: Record<string, any> = {}) {
  return {
    id,
    no: id,
    items: [],
    amount: 1,
    meal: 'lunch',
    status: 'pending',
    createdAt: 5000,
    timeline: [],
    ...extra
  }
}

async function expectError(fn: () => Promise<any>, pattern: RegExp) {
  let caught: any = null
  try {
    await fn()
  } catch (e) {
    caught = e
  }
  assert.equal(Boolean(caught), true, '应该抛错')
  assert.equal(pattern.test(String((caught && caught.message) || '')), true)
}

function chinaDayKey(ts: number) {
  const d = new Date(ts + 8 * 60 * 60 * 1000)
  const month = String(d.getUTCMonth() + 1).padStart(2, '0')
  const day = String(d.getUTCDate()).padStart(2, '0')
  return `${d.getUTCFullYear()}-${month}-${day}`
}

test('demo 今日类查询：跨零点按北京时间判今天（上次吃/今天这单/厨房状态/一键接单）', async () => {
  resetStorage()
  const realNow = Date.now
  // 固定在北京时间今天 02:30（UTC 仍是昨天 18:30），保证种子订单落在这之前
  const DAY = 24 * 60 * 60 * 1000
  const shifted = Date.now() + 8 * 60 * 60 * 1000
  const chinaDayStart = shifted - (shifted % DAY) - 8 * 60 * 60 * 1000
  const fixed = chinaDayStart + 2.5 * 60 * 60 * 1000
  const todayKey = chinaDayKey(fixed)
  const tomorrowKey = chinaDayKey(fixed + DAY)
  const at = (minutesBefore: number) => fixed - minutesBefore * 60 * 1000
  Date.now = () => fixed
  try {
    await seedOrders([
      makeOrder('q-today', {
        status: 'accepted',
        scheduledDate: todayKey,
        createdAt: at(5)
      }),
      makeOrder('q-future', {
        status: 'completed',
        scheduledDate: tomorrowKey,
        createdAt: at(4)
      }),
      makeOrder('q-kitchen-today', {
        status: 'cooking',
        scheduledDate: todayKey,
        createdAt: at(15)
      }),
      makeOrder('q-kitchen-ready', {
        status: 'ready',
        scheduledDate: todayKey,
        createdAt: at(14)
      }),
      makeOrder('q-kitchen-future', {
        status: 'cooking',
        scheduledDate: tomorrowKey,
        createdAt: at(13)
      }),
      makeOrder('q-accept-today', {
        status: 'pending',
        scheduledDate: todayKey,
        createdAt: at(12)
      }),
      makeOrder('q-accept-future', {
        status: 'pending',
        scheduledDate: tomorrowKey,
        createdAt: at(11)
      })
    ])
    const demo = freshDemo()

    const last = await demo.getLastOrder()
    // 明天的预订单不能顶掉今天的单，哪怕它下单更晚
    assert.equal(last.id, 'q-today')

    const active = await demo.getMyActiveOrder()
    assert.equal(active.id, 'q-today')

    const status = await demo.getKitchenStatus()
    // 今天的 cooking / accepted / pending 计入，今天的 ready 与明天的 cooking 不计入
    assert.equal(status.busy, true)
    assert.ok(status.active >= 3)

    await demo.acceptPendingOrders()
    const after = await demo.getAllOrders()
    const byId: Record<string, any> = {}
    after.forEach((order: any) => {
      byId[order.id] = order
    })
    assert.equal(byId['q-accept-today'].status, 'accepted')
    assert.equal(byId['q-accept-future'].status, 'pending')
  } finally {
    Date.now = realNow
  }
})

test('demo 今日类查询：仅北京时区当天未完成单计入厨房状态（UTC 时区也不漏）', async () => {
  resetStorage()
  const realNow = Date.now
  const fixed = Date.parse('2026-06-01T18:30:00Z')
  Date.now = () => fixed
  try {
    // 先加载带种子的基线
    const baseDemo = freshDemo()
    const baseline = await baseDemo.getKitchenStatus()
    const raw = JSON.parse(storage['kfl_orders_v1'] || '[]')
    raw.push(
      makeOrder('kj-today', {
        status: 'cooking',
        scheduledDate: '2026-06-02',
        createdAt: fixed - 60 * 1000
      }),
      makeOrder('kj-future', {
        status: 'cooking',
        scheduledDate: '2026-06-03',
        createdAt: fixed - 50 * 1000
      })
    )
    storage['kfl_orders_v1'] = JSON.stringify(raw)
    const demo = freshDemo()
    const status = await demo.getKitchenStatus()
    assert.equal(status.active, baseline.active + 1)
    assert.equal(status.busy, true)
  } finally {
    Date.now = realNow
  }
})

test('demo getOrdersInRange：按北京时间自然日归区间并倒序返回', async () => {
  resetStorage()
  const base = Date.now() + 24 * 60 * 60 * 1000
  await seedOrders([
    makeOrder('r-in-early', {
      status: 'completed',
      // 北京时间 6 月 2 日 01:00
      createdAt: Date.parse('2026-06-01T17:00:00Z')
    }),
    makeOrder('r-in-late', {
      status: 'completed',
      // 北京时间 6 月 2 日 23:59
      createdAt: Date.parse('2026-06-02T15:59:00Z')
    }),
    makeOrder('r-next-day', {
      status: 'completed',
      // 北京时间 6 月 3 日 00:00
      createdAt: Date.parse('2026-06-02T16:00:00Z')
    }),
    makeOrder('r-now', { status: 'completed', createdAt: base })
  ])
  const demo = freshDemo()
  const june2 = await demo.getOrdersInRange('2026-06-02', '2026-06-02')
  assert.deepEqual(
    june2.map((order: any) => order.id),
    ['r-in-late', 'r-in-early']
  )
  const june1 = await demo.getOrdersInRange('2026-06-01', '2026-06-01')
  assert.equal(june1.some((order: any) => order.id === 'r-in-early'), false)
})

test('demo getOrdersPage：负/非法游标按首页、小数 limit 至少 1 条、beforeId 截 64', async () => {
  resetStorage()
  const base = Date.now() + 60 * 60 * 1000
  const longId = 'q'.repeat(64)
  const shorterId = 'q'.repeat(63) + 'p'
  await seedOrders([
    makeOrder('p-a', { createdAt: base + 1000 }),
    makeOrder('p-b', { createdAt: base + 2000 }),
    makeOrder('p-c', { createdAt: base + 3000 }),
    makeOrder(longId, { createdAt: base + 500 }),
    makeOrder(shorterId, { createdAt: base + 500 })
  ])
  const demo = freshDemo()
  const first = await demo.getOrdersPage(undefined, 2)
  assert.deepEqual(
    first.orders.map((order: any) => order.id),
    ['p-c', 'p-b']
  )
  // 负数 / 非有限游标与不传游标同义（云函数把 before 夹到 0）
  const negative = await demo.getOrdersPage(-500, 2)
  assert.deepEqual(
    negative.orders.map((order: any) => order.id),
    ['p-c', 'p-b']
  )
  const infinite = await demo.getOrdersPage(Infinity, 2)
  assert.deepEqual(
    infinite.orders.map((order: any) => order.id),
    ['p-c', 'p-b']
  )
  // limit 0.5 → 云函数 floor 后夹到 1
  const tiny = await demo.getOrdersPage(undefined, 0.5)
  assert.equal(tiny.orders.length, 1)
  assert.equal(tiny.orders[0].id, 'p-c')
  // beforeId 超过 64 字按前 64 字比较：截断后等于 longId，所以 longId 本身落在上一页
  const sameMs = await demo.getOrdersPage(base + 500, 10, longId + 'zzzz')
  assert.equal(sameMs.orders[0].id, shorterId)
  assert.equal(
    sameMs.orders.some((order: any) => order.id === longId),
    false
  )
})

test('demo getOrders/getAllOrders：倒序、上限与畸形 createdAt 容错', async () => {
  resetStorage()
  const base = Date.now() + 60 * 60 * 1000
  const many: any[] = []
  for (let i = 0; i < 105; i++) {
    many.push(makeOrder('many-' + i, { createdAt: base + i * 1000, status: 'completed' }))
  }
  await seedOrders(many)
  const demo = freshDemo()
  const own = await demo.getOrders()
  assert.equal(own.length, 50)
  assert.equal(own[0].id, 'many-104')
  assert.equal(own[49].id, 'many-55')
  const all = await demo.getAllOrders()
  assert.equal(all.length, 100)
  assert.equal(all[0].id, 'many-104')
  assert.equal(all[99].id, 'many-5')

  // createdAt 缺失/非数值不产生 NaN 排序，排在末尾
  storage['kfl_orders_v1'] = JSON.stringify([
    makeOrder('bad-1', { createdAt: undefined, status: 'completed' }),
    makeOrder('bad-2', { createdAt: 'oops', status: 'completed' }),
    makeOrder('good-1', { createdAt: base + 99999, status: 'completed' })
  ])
  const demo2 = freshDemo()
  const listed = await demo2.getOrders()
  assert.equal(listed[0].id, 'good-1')
  assert.equal(listed[listed.length - 2].id, 'bad-1')
  assert.equal(listed[listed.length - 1].id, 'bad-2')
})

test('demo exportData：订单按 createdAt 倒序只备份最近 200 单', async () => {
  resetStorage()
  const base = Date.now() + 60 * 60 * 1000
  const many: any[] = []
  for (let i = 0; i < 205; i++) {
    many.push(makeOrder('exp-' + i, { createdAt: base + i * 1000, status: 'completed' }))
  }
  await seedOrders(many)
  const demo = freshDemo()
  const backup = await demo.exportData()
  assert.equal(backup.data.orders.length, 200)
  assert.equal(backup.counts.orders, 200)
  assert.equal(backup.data.orders[0].id, 'exp-204')
  assert.equal(backup.data.orders[199].id, 'exp-5')
})

test('demo getOrder：缺 ID / 缺单报错与云函数一致', async () => {
  resetStorage()
  await seedOrders([makeOrder('g-ok', { status: 'completed' })])
  const demo = freshDemo()
  await expectError(() => demo.getOrder(''), /缺少订单 ID/)
  await expectError(() => demo.getOrder('no-such-order'), /订单不存在/)
  const ok = await demo.getOrder('g-ok')
  assert.equal(ok.id, 'g-ok')
})

test('demo getMySpecialDays：窗口夹取与云函数一致（负数夹到 1、非法回落 4）', async () => {
  resetStorage()
  const todayKey = chinaDayKey(Date.now())
  storage['kfl_profile_v1'] = JSON.stringify({
    dislikes: [],
    tastes: [],
    address: '',
    birthday: todayKey,
    anniversary: ''
  })
  const demo = freshDemo()
  const negative = await demo.getMySpecialDays(-5)
  assert.equal(negative.windowDays, 1)
  assert.equal(negative.total, 1)
  const fallback = await demo.getMySpecialDays(undefined)
  assert.equal(fallback.windowDays, 4)
  const capped = await demo.getMySpecialDays(100)
  assert.equal(capped.windowDays, 30)
})

test('demo getStockLogs：负数/Infinity limit 回落 10 与云函数一致', async () => {
  resetStorage()
  await seedOrders([])
  const demo = freshDemo()
  const dish = (await demo.getDishes()).find((item: any) => item.id === 'd02')
  for (let i = 1; i <= 12; i++) {
    await demo.saveDish({ ...dish, stockBase: i, stock: 10 + i })
  }
  const negative = await demo.getStockLogs('', -5)
  assert.equal(negative.length, 10)
  const infinite = await demo.getStockLogs('', Infinity)
  assert.equal(infinite.length, 10)
  const three = await demo.getStockLogs('d02', 3)
  assert.equal(three.length, 3)
})
