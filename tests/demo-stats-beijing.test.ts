import { test } from 'node:test'
import assert from 'node:assert/strict'

declare const require: any
declare const process: any

// 本文件强制进程时区为 UTC，验证演示模式与云函数同口径：
// 统计/报表/种子日期都按北京时间（UTC+8）自然日计算，不能依赖设备本地时区。
process.env.TZ = 'UTC'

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

function chinaDateKey(ts: number): string {
  const d = new Date(ts + 8 * 60 * 60 * 1000)
  const month = String(d.getUTCMonth() + 1).padStart(2, '0')
  const day = String(d.getUTCDate()).padStart(2, '0')
  return `${d.getUTCFullYear()}-${month}-${day}`
}

function order(id: string, extra: Record<string, any> = {}) {
  const base: any = {
    id,
    no: id,
    items: [{ dishId: 'd01', name: '番茄牛腩饭', price: 12, qty: 1 }],
    amount: 12,
    meal: 'lunch',
    expectedTime: '12:00',
    mode: '在家吃',
    note: '',
    status: 'completed',
    timeline: [],
    createdAt: 0
  }
  return Object.assign(base, extra)
}

// 保留「当天特征」的种子占位单：避免 loadOrders 触发隔天重建冲掉夹具；
// 排到明天且金额 0，不参与今日/本周统计。
function seedPlaceholders(now: number, tomorrowKey: string) {
  return [
    order('seed-1', {
      no: '002',
      amount: 0,
      status: 'pending',
      scheduledDate: tomorrowKey,
      adminUnread: 1,
      customerUnread: 2,
      urgedAt: 0,
      urgeCount: 0,
      messages: [
        { id: 'm1', role: 'customer', content: '辛苦啦', at: now }
      ],
      createdAt: now
    }),
    order('seed-3', {
      no: '003',
      amount: 0,
      status: 'pending',
      scheduledDate: tomorrowKey,
      createdAt: now
    }),
    order('seed-4', {
      no: '004',
      amount: 0,
      status: 'pending',
      scheduledDate: tomorrowKey,
      createdAt: now
    })
  ]
}

async function withNow(fixed: number, fn: () => Promise<void>) {
  const realNow = Date.now
  Date.now = () => fixed
  try {
    await fn()
  } finally {
    Date.now = realNow
  }
}

test('demo getStats 按北京时间判今天：UTC 设备凌晨也不漏单', async () => {
  await withNow(Date.parse('2026-03-15T18:30:00Z'), async () => {
    // 北京时间 2026-03-16 02:30（UTC 仍是 03-15）
    resetStorage()
    storage['kfl_orders_v1'] = JSON.stringify([
      ...seedPlaceholders(Date.parse('2026-03-15T18:30:00Z'), '2026-03-17'),
      // 北京 03-16 01:00 下的单，无 scheduledDate → 计入今天
      order('bj-early', {
        amount: 12,
        createdAt: Date.parse('2026-03-15T17:00:00Z')
      }),
      // 北京今天到期的预订单（前天下的）→ 计入今天
      order('bj-preorder', {
        amount: 8,
        scheduledDate: '2026-03-16',
        createdAt: Date.parse('2026-03-13T04:00:00Z')
      }),
      // 北京 03-17 的预订单 → 不计入
      order('bj-tomorrow', {
        amount: 20,
        scheduledDate: '2026-03-17',
        createdAt: Date.parse('2026-03-15T18:30:00Z')
      }),
      // 北京 03-15 23:00 下的单（UTC 本地是 03-15 15:00）→ 属于北京昨天
      order('bj-yesterday', {
        amount: 30,
        createdAt: Date.parse('2026-03-15T15:00:00Z')
      })
    ])
    const stats = await freshDemo().getStats()
    assert.equal(stats.orderCount, 2)
    assert.equal(stats.completed, 2)
    assert.equal(stats.revenue, 20)
  })
})

test('demo getMyStats 按北京时间归月归周：UTC 设备上月/上周的单不串月串周', async () => {
  await withNow(Date.parse('2026-03-18T18:30:00Z'), async () => {
    // 北京时间 2026-03-19（周四）02:30，本周一为 03-16
    resetStorage()
    storage['kfl_orders_v1'] = JSON.stringify([
      ...seedPlaceholders(Date.parse('2026-03-18T18:30:00Z'), '2026-03-20'),
      // UTC 02-28 18:00 = 北京 03-01 02:00 → 计入 3 月、不计入本周
      order('m-early', {
        amount: 10,
        createdAt: Date.parse('2026-02-28T18:00:00Z')
      }),
      // 北京本周一 03-16 的单 → 计入本周与本月
      order('m-monday', {
        amount: 20,
        scheduledDate: '2026-03-16',
        createdAt: Date.parse('2026-03-14T04:00:00Z')
      }),
      // 北京上周日 03-15 的单 → 计入本月、不计入本周
      order('m-last-sunday', {
        amount: 30,
        scheduledDate: '2026-03-15',
        createdAt: Date.parse('2026-03-13T04:00:00Z')
      }),
      // 北京明天 03-20 的单 → 本月本周均不计入
      order('m-future', {
        amount: 40,
        scheduledDate: '2026-03-20',
        createdAt: Date.parse('2026-03-17T04:00:00Z')
      }),
      // UTC 03-15 18:00 = 北京 03-16 02:00（周一）→ 计入本周与本月
      order('m-week-created', {
        amount: 50,
        createdAt: Date.parse('2026-03-15T18:00:00Z')
      })
    ])
    const stats = await freshDemo().getMyStats()
    assert.equal(stats.month, 4)
    assert.equal(stats.monthSpend, 110)
    assert.equal(stats.week, 2)
    assert.equal(stats.weekSpend, 70)
  })
})

test('demo getKitchenReport 按北京自然日划区间与上月同期（UTC 设备不偏移）', async () => {
  await withNow(Date.parse('2026-03-02T18:30:00Z'), async () => {
    // 北京时间 2026-03-03 02:30；7 天区间从北京 02-25 00:00 起；
    // 上月同期为北京 02-01 00:00 ~ 02-04 00:00（今天 3 日对应上月 3 日）
    resetStorage()
    storage['kfl_orders_v1'] = JSON.stringify([
      ...seedPlaceholders(Date.parse('2026-03-02T18:30:00Z'), '2026-03-04'),
      // 北京 02-25 01:00 → 7 天窗口内
      order('w1', {
        amount: 11,
        createdAt: Date.parse('2026-02-24T17:00:00Z')
      }),
      // 北京 02-24 23:00 → 7 天窗口外（UTC 本地 02-24 15:00 会被旧逻辑误算进来）
      order('w2', {
        amount: 13,
        createdAt: Date.parse('2026-02-24T15:00:00Z')
      }),
      // 北京 03-03 01:00 → 计入今日（UTC 本地仍是 03-02）
      order('w3', {
        amount: 17,
        createdAt: Date.parse('2026-03-02T17:00:00Z')
      }),
      // 北京 02-03 23:30 → 上月同期内
      order('p1', {
        amount: 21,
        createdAt: Date.parse('2026-02-03T15:30:00Z')
      }),
      // 北京 02-04 00:30 → 上月同期外（UTC 本地 02-03 16:30 会被旧逻辑误算进来）
      order('p2', {
        amount: 23,
        createdAt: Date.parse('2026-02-03T16:30:00Z')
      }),
      // 北京 02-01 00:30 → 上月同期内（UTC 本地 01-31 16:30 会被旧逻辑漏掉）
      order('p4', {
        amount: 27,
        createdAt: Date.parse('2026-01-31T16:30:00Z')
      })
    ])
    const report = await freshDemo().getKitchenReport(7)
    assert.equal(report.startDate, '2026-02-25')
    assert.equal(report.endDate, '2026-03-03')
    assert.deepEqual(
      report.daily.map((d: any) => d.date),
      [
        '2026-02-25',
        '2026-02-26',
        '2026-02-27',
        '2026-02-28',
        '2026-03-01',
        '2026-03-02',
        '2026-03-03'
      ]
    )
    // 窗口内：种子占位单（0 元）+ w1(11) + w3(17)；w2 不计
    assert.equal(report.totalOrders, 5)
    assert.equal(
      report.daily.reduce((sum: number, d: any) => sum + d.amount, 0),
      28
    )
    assert.equal(report.previousMonth.startDate, '2026-02-01')
    assert.equal(report.previousMonth.endDate, '2026-02-03')
    assert.equal(report.previousMonth.orders, 2)
    assert.equal(report.previousMonth.revenue, 48)
  })
})

test('demo 种子订单与许愿的「今天/明天」按北京时间刷新（UTC 设备跨零点不错判）', async () => {
  const fixed = Date.parse('2026-03-15T18:30:00Z') // 北京 2026-03-16 02:30
  await withNow(fixed, async () => {
    resetStorage()
    // 昨天（北京 03-15 23:00）生成的旧种子订单：按北京时间已是隔天，应重建
    const staleCreated = Date.parse('2026-03-15T15:00:00Z')
    storage['kfl_orders_v1'] = JSON.stringify(
      seedPlaceholders(staleCreated, '2026-03-16')
    )
    // 种子许愿昨天写下的「明天」03-16，北京今天已是 03-16，应顺延到 03-17
    storage['kfl_wishes_v1'] = JSON.stringify([
      {
        id: 'wish-seed-2',
        content: '想喝奶茶',
        status: 'planned',
        plannedDate: '2026-03-16',
        reply: '安排上了',
        createdAt: fixed - 30 * 60 * 1000,
        updatedAt: fixed - 30 * 60 * 1000
      }
    ])
    const demo = freshDemo()
    const orders = await demo.getAllOrders()
    const seeds = orders.filter((o: any) => /^seed-/.test(o.id))
    assert.equal(seeds.length, 4)
    seeds.forEach((seed: any) => {
      assert.equal(chinaDateKey(Number(seed.createdAt)), '2026-03-16')
    })
    const seed3 = seeds.find((o: any) => o.id === 'seed-3')
    assert.equal(seed3.scheduledDate, '2026-03-17')

    const wishes = await demo.getWishes()
    const seedWish = wishes.find((w: any) => w.id === 'wish-seed-2')
    assert.equal(seedWish.plannedDate, '2026-03-17')
  })
})
