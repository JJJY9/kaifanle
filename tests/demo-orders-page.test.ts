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
  // 触发种子数据初始化，再追加测试订单
  await demo.getAllOrders()
  const raw = JSON.parse(storage['kfl_orders_v1'] || '[]')
  raw.push(...orders)
  storage['kfl_orders_v1'] = JSON.stringify(raw)
}

function makeOrder(id: string, createdAt: number) {
  return {
    id,
    no: id,
    items: [],
    amount: 1,
    meal: 'lunch',
    status: 'completed',
    createdAt,
    timeline: []
  }
}

test('demo getOrdersPage：同一毫秒多单跨页不丢单，hasMore 精确', async () => {
  // 取比种子订单更早的时间戳，保证这组同毫秒订单连续排在最末
  resetStorage()
  const tieBase = 2000
  const tieIds = [
    'pg-tie-e',
    'pg-tie-d',
    'pg-tie-c',
    'pg-tie-b',
    'pg-tie-a'
  ]
  await seedOrders(
    tieIds
      .map(id => makeOrder(id, tieBase))
      .concat([makeOrder('pg-tie-old', tieBase - 1000)])
  )
  const demo = freshDemo()
  const ids: string[] = []
  let before: number | undefined
  let beforeId: string | undefined
  let more = true
  let pages = 0
  while (more && pages < 20) {
    const res = await demo.getOrdersPage(before, 2, beforeId)
    res.orders.forEach((order: any) => ids.push(order.id))
    more = res.hasMore
    before = res.nextBefore
    beforeId = res.nextBeforeId
    pages++
  }
  assert.equal(more, false)
  // 无重复
  assert.equal(new Set(ids).size, ids.length)
  // 末尾 6 条按 _id 倒序完整出现，同毫秒的 5 单一条不丢
  assert.deepEqual(ids.slice(-6), tieIds.concat(['pg-tie-old']))
})

test('demo getOrdersPage：剩余条数刚好等于页大小不虚报 hasMore，非法 limit 兜底', async () => {
  resetStorage()
  await seedOrders([
    makeOrder('pg-rem-b', 2000),
    makeOrder('pg-rem-a', 2000)
  ])
  const demo = freshDemo()
  const res = await demo.getOrdersPage(2000, 2, 'pg-rem-c')
  assert.deepEqual(
    res.orders.map((order: any) => order.id),
    ['pg-rem-b', 'pg-rem-a']
  )
  assert.equal(res.hasMore, false)
  assert.equal(res.nextBefore, 2000)
  assert.equal(res.nextBeforeId, 'pg-rem-a')

  const bad = await demo.getOrdersPage(undefined, 'abc' as any)
  assert.equal(bad.orders.length <= 50, true)
  assert.equal(typeof bad.nextBeforeId, 'string')
})
