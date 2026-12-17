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

test('demo updateOrderStatus：流转白名单与云函数一致，缺单报「订单不存在」，老订单缺 timeline 容错', async () => {
  resetStorage()
  await seedOrders([
    makeOrder('st-pending', { timeline: undefined }),
    makeOrder('st-completed', { status: 'completed' })
  ])
  const demo = freshDemo()
  await expectError(
    () => demo.updateOrderStatus('no-such-order', 'accepted'),
    /订单不存在/
  )
  await expectError(
    () => demo.updateOrderStatus('st-pending', 'completed'),
    /当前状态不能变更为 completed/
  )
  await expectError(
    () => demo.updateOrderStatus('st-completed', 'cancelled'),
    /当前状态不能变更为 cancelled/
  )
  const accepted = await demo.updateOrderStatus('st-pending', 'accepted')
  assert.equal(accepted.status, 'accepted')
  assert.deepEqual(
    accepted.timeline.map((entry: any) => entry.status),
    ['accepted']
  )
  await expectError(
    () => demo.updateOrderStatus('st-pending', 'accepted'),
    /当前状态不能变更为 accepted/
  )
  const cooking = await demo.updateOrderStatus('st-pending', 'cooking')
  assert.equal(cooking.status, 'cooking')
  await expectError(
    () => demo.updateOrderStatus('st-pending', 'cancelled'),
    /当前状态不能变更为 cancelled/
  )
})

test('demo updateOrderStatus：拒单原因与备注/评价按码点截断，emoji 不被切断', async () => {
  resetStorage()
  await seedOrders([
    makeOrder('st-cancel'),
    makeOrder('st-note'),
    makeOrder('st-rate', { status: 'completed' })
  ])
  const demo = freshDemo()
  const emoji = '😀'
  const cancelled = await demo.updateOrderStatus(
    'st-cancel',
    'cancelled',
    emoji.repeat(60)
  )
  assert.equal(Array.from(cancelled.cancelReason).length, 50)
  assert.equal(cancelled.cancelledBy, 'admin')
  assert.equal(
    /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(
      cancelled.cancelReason
    ),
    false,
    '不能留下孤立代理项'
  )

  await expectError(
    () => demo.updateOrderNote('no-such-order', '备注'),
    /订单不存在/
  )
  const noted = await demo.updateOrderNote('st-note', ' ' + emoji.repeat(120) + ' ')
  assert.equal(Array.from(noted.note).length, 100)
  assert.equal(
    /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(
      noted.note
    ),
    false
  )

  await expectError(
    () => demo.rateOrder('no-such-order', 3, '好吃'),
    /订单不存在/
  )
  const rated = await demo.rateOrder('st-rate', 3, emoji.repeat(60))
  assert.equal(Array.from(rated.feedback).length, 50)
  assert.equal(
    /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(
      rated.feedback
    ),
    false
  )
})

test('demo acceptPendingOrders：今天及更早的待接单才接，老订单缺 timeline 不抛错', async () => {
  resetStorage()
  // 今天/明天按北京时间算，与 demo 口径一致（UTC 时区下也不偏移）
  const chinaDayKey = (offsetDays: number) => {
    const d = new Date(Date.now() + 8 * 60 * 60 * 1000 + offsetDays * 24 * 60 * 60 * 1000)
    const month = String(d.getUTCMonth() + 1).padStart(2, '0')
    const day = String(d.getUTCDate()).padStart(2, '0')
    return `${d.getUTCFullYear()}-${month}-${day}`
  }
  const today = chinaDayKey(0)
  const tomorrow = chinaDayKey(1)
  await seedOrders([
    makeOrder('ap-today', { scheduledDate: today, timeline: undefined }),
    makeOrder('ap-future', { scheduledDate: tomorrow }),
    makeOrder('ap-done', { status: 'completed' })
  ])
  const demo = freshDemo()
  const result = await demo.acceptPendingOrders()
  assert.ok(result.done >= 1)
  assert.equal(result.done, result.total)
  const all = await demo.getAllOrders()
  const byId: Record<string, any> = {}
  all.forEach((order: any) => {
    byId[order.id] = order
  })
  assert.equal(byId['ap-today'].status, 'accepted')
  assert.deepEqual(
    byId['ap-today'].timeline.map((entry: any) => entry.status),
    ['accepted']
  )
  assert.equal(byId['ap-future'].status, 'pending')
})

test('demo 留言/催单/改备注：缺单报「订单不存在」、催单 5 分钟冷却、备注未变不刷新 noteUpdatedAt', async () => {
  resetStorage()
  await seedOrders([
    makeOrder('msg-pending', { note: '少辣', status: 'pending' }),
    makeOrder('msg-completed', { status: 'completed' })
  ])
  const demo = freshDemo()
  await expectError(() => demo.urgeOrder('no-such-order'), /订单不存在/)
  await expectError(
    () => demo.urgeOrder('msg-completed'),
    /这一单不用催啦/
  )
  const urged = await demo.urgeOrder('msg-pending')
  assert.equal(urged.urgeCount, 1)
  assert.ok(urged.urgedAt > 0)
  await expectError(() => demo.urgeOrder('msg-pending'), /刚催过啦/)

  const message = await demo.sendOrderMessage('msg-pending', ' ' + '😀'.repeat(120))
  assert.equal(Array.from(message.content).length, 100)
  assert.equal(message.role, 'customer')
  await expectError(() => demo.sendOrderMessage('no-such-order', '在吗'), /订单不存在/)
  const listed = await demo.getAllOrders()
  assert.equal(
    listed.find((order: any) => order.id === 'msg-pending').adminUnread,
    1
  )
  const afterMessage = await demo.getOrder('msg-pending')
  assert.equal(afterMessage.messages[0].content, message.content)
  assert.equal(afterMessage.adminUnread, 0)

  // 备注没变：不写库、不刷新 noteUpdatedAt，厨房不会误以为备注刚改过
  const untouched = await demo.updateOrderNote('msg-pending', ' 少辣 ')
  assert.equal(untouched.note, '少辣')
  assert.equal(untouched.noteUpdatedAt, undefined)
  const changed = await demo.updateOrderNote('msg-pending', '多放饭')
  assert.equal(changed.note, '多放饭')
  assert.ok(changed.noteUpdatedAt > 0)
})

test('demo cancelOrder/updateOrderSlot：缺单报「订单不存在」、原因按码点截断、非法日历日期拒绝', async () => {
  resetStorage()
  const format = require('../miniprogram/utils/format')
  const today = format.dateInputString()
  const tomorrow = format.dateInputString(
    new Date(Date.now() + 24 * 60 * 60 * 1000)
  )
  await seedOrders([
    makeOrder('slot-pending', { scheduledDate: today, expectedTime: '00:00' }),
    makeOrder('slot-done', { status: 'completed' })
  ])
  const demo = freshDemo()
  await expectError(() => demo.cancelOrder('no-such-order'), /订单不存在/)
  await expectError(
    () => demo.updateOrderSlot('no-such-order', 'dinner', tomorrow),
    /订单不存在/
  )
  await expectError(
    () => demo.updateOrderSlot('slot-done', 'dinner', tomorrow),
    /接单后就不能改时间啦/
  )
  await expectError(
    () => demo.updateOrderSlot('slot-pending', 'dinner', '2026-02-30'),
    /日期不正确/
  )
  const emoji = '😀'
  const cancelled = await demo.cancelOrder('slot-pending', emoji.repeat(60))
  assert.equal(Array.from(cancelled.cancelReason).length, 50)
  assert.equal(
    /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(
      cancelled.cancelReason
    ),
    false,
    '不能留下孤立代理项'
  )

  const { isValidCalendarDateKey } = require('../miniprogram/utils/menu-date')
  assert.equal(isValidCalendarDateKey('2026-02-30'), false)
  assert.equal(isValidCalendarDateKey('2026-12-32'), false)
  assert.equal(isValidCalendarDateKey('2026-02-29'), false)
  assert.equal(isValidCalendarDateKey('2024-02-29'), true)
})

test('demo createOrder：预订日期与云函数同口径，仅允许今天到 7 天内且拒绝非法日历日期', async () => {
  resetStorage()
  await freshDemo().getAllOrders()
  const demo = freshDemo()
  const format = require('../miniprogram/utils/format')
  const base = {
    items: [{ dishId: 'd02', qty: 1, specs: [] }],
    meal: 'dinner',
    expectedTime: '18:00',
    mode: '在家吃',
    amount: 16
  }
  const day = (offset: number) =>
    format.dateInputString(new Date(Date.now() + offset * 24 * 60 * 60 * 1000))
  await expectError(
    () => demo.createOrder({ ...base, scheduledDate: '2026-02-30' }),
    /只能预订今天到 7 天内的餐/
  )
  await expectError(
    () => demo.createOrder({ ...base, scheduledDate: day(9) }),
    /只能预订今天到 7 天内的餐/
  )
  await expectError(
    () => demo.createOrder({ ...base, scheduledDate: day(-2) }),
    /只能预订今天到 7 天内的餐/
  )
  const created = await demo.createOrder({ ...base, scheduledDate: day(1) })
  assert.equal(created.scheduledDate, day(1))
  assert.equal(created.status, 'pending')
})
