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

async function setStock(demo: any, dishId: string, stock: number) {
  const dishes = await demo.getDishes()
  const dish = dishes.find((item: any) => item.id === dishId)
  assert.ok(dish, `找不到演示菜品 ${dishId}`)
  const before = typeof dish.stock === 'number' ? dish.stock : -1
  return demo.saveDish({ ...dish, stockBase: before, stock })
}

test('demo cancelOrder：时间线缺失/条目畸形容错，库存回补按数值累加', async () => {
  resetStorage()
  await seedOrders([
    makeOrder('c-bad', {
      timeline: undefined,
      items: [
        { dishId: 'd02', name: '照烧鸡腿饭', qty: '2', stockDeducted: true },
        null,
        { dishId: 'd02', name: '照烧鸡腿饭', qty: 1 }
      ]
    })
  ])
  const demo = freshDemo()
  await setStock(demo, 'd02', 5)
  const cancelled = await demo.cancelOrder('c-bad', '不想要了')
  assert.equal(cancelled.status, 'cancelled')
  assert.equal(cancelled.cancelledBy, 'customer')
  assert.equal(cancelled.cancelReason, '不想要了')
  assert.equal(cancelled.timeline.length, 1)
  assert.equal(cancelled.timeline[0].status, 'cancelled')
  const dish = (await demo.getDishes()).find((item: any) => item.id === 'd02')
  assert.equal(typeof dish.stock, 'number')
  assert.equal(dish.stock, 7)
})

test('demo updateOrderStatus：拒单库存回补按数值累加并跳过畸形条目', async () => {
  resetStorage()
  await seedOrders([
    makeOrder('s-bad', {
      items: [
        { dishId: 'd02', name: '照烧鸡腿饭', qty: '3', stockDeducted: true },
        null
      ]
    })
  ])
  const demo = freshDemo()
  await setStock(demo, 'd02', 5)
  const cancelled = await demo.updateOrderStatus('s-bad', 'cancelled', '没食材了')
  assert.equal(cancelled.status, 'cancelled')
  assert.equal(cancelled.cancelReason, '没食材了')
  const dish = (await demo.getDishes()).find((item: any) => item.id === 'd02')
  assert.equal(typeof dish.stock, 'number')
  assert.equal(dish.stock, 8)
})

test('demo sendOrderMessage：损坏的 messages 非数组不再被拼成字符串', async () => {
  resetStorage()
  await seedOrders([makeOrder('m-bad', { messages: 'oops' })])
  const demo = freshDemo()
  const first = await demo.sendOrderMessage('m-bad', '在吗')
  const second = await demo.sendOrderMessage('m-bad', '快点呀')
  assert.equal(first.content, '在吗')
  assert.equal(second.content, '快点呀')
  const listed = await demo.getAllOrders()
  assert.equal(
    listed.find((order: any) => order.id === 'm-bad').adminUnread,
    2
  )
  const stored = await demo.getOrder('m-bad')
  assert.equal(Array.isArray(stored.messages), true)
  assert.deepEqual(
    stored.messages.map((message: any) => message.content),
    ['在吗', '快点呀']
  )
})

test('demo urgeOrder：损坏的 urgedAt/urgeCount 不阻塞催单', async () => {
  resetStorage()
  await seedOrders([
    makeOrder('u-bad', { status: 'accepted', urgedAt: 'oops', urgeCount: 'x' })
  ])
  const demo = freshDemo()
  const urged = await demo.urgeOrder('u-bad')
  assert.equal(typeof urged.urgedAt, 'number')
  assert.ok(urged.urgedAt > 0)
  assert.equal(urged.urgeCount, 1)
  await expectError(() => demo.urgeOrder('u-bad'), /刚催过啦/)
})

test('demo updateOrderSlot：跨零点按北京时间判今天/截单/期望时间，固定休息文案区分', async () => {
  resetStorage()
  const items = [{ dishId: 'd02', name: '照烧鸡腿饭', qty: 1 }]
  await seedOrders([
    makeOrder('t-slot', {
      meal: 'dinner',
      scheduledDate: '2026-06-01',
      expectedTime: '01:00',
      items
    }),
    makeOrder('t-slot2', {
      meal: 'dinner',
      scheduledDate: '2026-06-01',
      expectedTime: '18:00',
      items
    }),
    makeOrder('t-slot3', { meal: 'lunch', expectedTime: '12:00', items })
  ])
  const realNow = Date.now
  // 北京时间 2026-06-02（周二）02:30，UTC 仍是 6 月 1 日 18:30
  const fixed = Date.parse('2026-06-01T18:30:00Z')
  Date.now = () => fixed
  try {
    const demo = freshDemo()
    // 北京已经是 6 月 2 日，6 月 1 日不再是「今天」
    await expectError(
      () => demo.updateOrderSlot('t-slot', 'dinner', '2026-06-01'),
      /只能改到今天到 7 天内/
    )
    // 7 天窗口按北京时间当天 0 点算：6 月 10 日已超窗
    await expectError(
      () => demo.updateOrderSlot('t-slot', 'dinner', '2026-06-10'),
      /只能改到今天到 7 天内/
    )
    // 期望时间 01:00 在北京时间 02:30 已经过了，改到今天回退「尽快」
    const reset = await demo.updateOrderSlot('t-slot', 'dinner', '2026-06-02')
    assert.equal(reset.scheduledDate, '2026-06-02')
    assert.equal(reset.expectedTime, '尽快')
    assert.ok(reset.slotUpdatedAt > 0)
    // 期望时间 18:00 还没到，改到今天保留原值
    const kept = await demo.updateOrderSlot('t-slot2', 'dinner', '2026-06-02')
    assert.equal(kept.expectedTime, '18:00')
    // 窗口最后一天（6 月 9 日）恰好允许
    const boundary = await demo.updateOrderSlot(
      't-slot3',
      'dinner',
      '2026-06-09'
    )
    assert.equal(boundary.scheduledDate, '2026-06-09')
    assert.equal(boundary.meal, 'dinner')

    // 截单时间按北京时间 02:30 判断
    const business = await demo.getBusiness()
    await demo.updateBusiness({ ...business, dinner: { open: true, deadline: '02:00' } })
    await expectError(
      () => demo.updateOrderSlot('t-slot2', 'dinner', '2026-06-02'),
      /这一餐已经截单啦/
    )
    await demo.updateBusiness({ ...business, dinner: { open: true, deadline: '03:00' } })
    const reopened = await demo.updateOrderSlot(
      't-slot2',
      'dinner',
      '2026-06-02'
    )
    assert.equal(reopened.scheduledDate, '2026-06-02')

    // 固定休息星期几与指定休息日文案分开，与云函数一致
    await demo.updateBusiness({
      ...business,
      dinner: { open: true, deadline: '03:00' },
      weeklyClosed: [3]
    })
    await expectError(
      () => demo.updateOrderSlot('t-slot3', 'dinner', '2026-06-03'),
      /这一天固定休息，换个日子吧/
    )
    await demo.updateBusiness({
      ...business,
      dinner: { open: true, deadline: '03:00' },
      closedDates: ['2026-06-04']
    })
    await expectError(
      () => demo.updateOrderSlot('t-slot3', 'dinner', '2026-06-04'),
      /这一天休息，换个日子吧/
    )
  } finally {
    Date.now = realNow
  }
})

test('demo updateOrderSlot：订单 items 缺失视为空单可改时间，null 条目报「订单数据不正确」', async () => {
  resetStorage()
  const realNow = Date.now
  const fixed = Date.parse('2026-06-01T18:30:00Z')
  Date.now = () => fixed
  try {
    await seedOrders([
      makeOrder('t-noitems', { items: undefined }),
      makeOrder('t-nullitem', { items: [null] })
    ])
    const demo = freshDemo()
    await expectError(
      () => demo.updateOrderSlot('t-nullitem', 'dinner', '2026-06-03'),
      /订单数据不正确/
    )
    const updated = await demo.updateOrderSlot(
      't-noitems',
      'dinner',
      '2026-06-03'
    )
    assert.equal(updated.meal, 'dinner')
    assert.equal(updated.scheduledDate, '2026-06-03')
  } finally {
    Date.now = realNow
  }
})
