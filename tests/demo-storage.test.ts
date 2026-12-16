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

function chinaDate(offset = 0): string {
  const d = new Date(Date.now() + 8 * 3600 * 1000 + offset * 86400000)
  return d.toISOString().slice(0, 10)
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

test('demo 菜品状态覆盖存储：写坏为 null/非法值不再让模块加载崩溃', async () => {
  resetStorage()
  storage['kfl_dish_status_v1'] = 'null'
  const demo = freshDemo()
  const list = await demo.getDishes()
  const d03 = list.find((dish: any) => dish.id === 'd03')
  assert.equal(d03.status, 'soldout')

  resetStorage()
  storage['kfl_dish_status_v1'] = JSON.stringify({
    d01: 'soldout',
    d02: 'bogus',
    d03: null,
    d04: 'off',
    '': 'on',
    d05: 123
  })
  const demo2 = freshDemo()
  const list2 = await demo2.getDishes()
  const byId: Record<string, any> = {}
  list2.forEach((dish: any) => {
    byId[dish.id] = dish
  })
  assert.equal(byId.d01.status, 'soldout')
  assert.equal(byId.d02.status, 'on')
  assert.equal(byId.d03.status, 'soldout')
  assert.equal(byId.d04.status, 'off')
  assert.equal(byId.d05.status, 'on')
})

test('demo 订单存储：混入 null/原始值只丢弃坏条目，保留用户订单不整套重置', async () => {
  resetStorage()
  const mine = {
    id: 'my-order-1',
    no: '001',
    items: [],
    amount: 12,
    meal: 'lunch',
    status: 'pending',
    createdAt: Date.now(),
    timeline: []
  }
  storage['kfl_orders_v1'] = JSON.stringify([null, 'oops', 42, [], mine])
  const demo = freshDemo()
  const orders = await demo.getOrders()
  assert.equal(orders.some((order: any) => order.id === 'my-order-1'), true)
  assert.equal(orders.some((order: any) => order.id === 'seed-1'), true)
  const persisted = JSON.parse(storage['kfl_orders_v1'])
  assert.equal(
    persisted.every((order: any) => order && typeof order === 'object'),
    true
  )

  resetStorage()
  storage['kfl_orders_v1'] = JSON.stringify([null])
  const demo2 = freshDemo()
  const seeded = await demo2.getOrders()
  assert.equal(seeded.some((order: any) => order.id === 'seed-1'), true)
})

test('demo 愿望存储：非对象条目被清洗，排序与写操作不再抛 TypeError', async () => {
  resetStorage()
  storage['kfl_wishes_v1'] = JSON.stringify([
    null,
    'x',
    42,
    [],
    {
      id: 'w-keep',
      content: '想吃饺子',
      status: 'pending',
      plannedDate: '',
      reply: '',
      createdAt: 100,
      updatedAt: 100
    }
  ])
  const demo = freshDemo()
  const wishes = await demo.getWishes()
  assert.equal(wishes.some((wish: any) => wish.id === 'w-keep'), true)
  assert.equal(
    wishes.every((wish: any) => wish && typeof wish === 'object'),
    true
  )
  await expectError(() => demo.deleteWish('missing'), /愿望不存在/)
  await expectError(
    () => demo.updateWish({ id: 'missing', status: 'pending' }),
    /愿望不存在/
  )
  const updated = await demo.updateWish({
    id: 'w-keep',
    status: 'planned',
    reply: '安排'
  })
  assert.equal(updated.status, 'planned')
  const persisted = JSON.parse(storage['kfl_wishes_v1'])
  assert.equal(
    persisted.every((wish: any) => wish && typeof wish === 'object'),
    true
  )
})

test('demo 爱心券存储：坏条目与重复 id 被清洗，领券不再崩溃', async () => {
  resetStorage()
  storage['kfl_coupons_v1'] = JSON.stringify([
    null,
    'bad',
    { title: '没有 id' },
    {
      id: 'c-1',
      title: '洗车券',
      note: '',
      status: 'unused',
      owner: '',
      createdAt: 10,
      claimedAt: 0,
      usedAt: 0
    },
    {
      id: 'c-1',
      title: '重复券',
      note: '',
      status: 'unused',
      owner: '',
      createdAt: 20,
      claimedAt: 0,
      usedAt: 0
    }
  ])
  const demo = freshDemo()
  const coupons = await demo.getCoupons()
  const mine = coupons.filter((coupon: any) => coupon.id === 'c-1')
  assert.equal(mine.length, 1)
  assert.equal(mine[0].title, '洗车券')
  assert.equal(
    coupons.some((coupon: any) => coupon.id === 'coupon-seed-1'),
    true
  )
  const claimed = await demo.claimCoupon('c-1')
  assert.equal(claimed.owner, 'demo-openid')
})

test('demo 菜单存储：根节点写坏（null/字符串/数组）按空菜单处理，正常读写不受影响', async () => {
  for (const broken of ['null', '"abc"', '42', '[]']) {
    resetStorage()
    storage['kfl_menus_v1'] = broken
    const demo = freshDemo()
    const empty = await demo.getMenuForDate(chinaDate(0), 'lunch')
    assert.equal(empty.exists, false)
    const saved = await demo.saveMenu({
      date: chinaDate(0),
      meal: 'lunch',
      dishIds: ['d01'],
      open: true
    })
    assert.equal(saved.exists, true)
    const loaded = await demo.getMenuForDate(chinaDate(0), 'lunch')
    assert.deepEqual(loaded.dishIds, ['d01'])
  }

  resetStorage()
  const today = chinaDate(0)
  storage['kfl_menus_v1'] = JSON.stringify({
    [`${today}_lunch`]: 'junk',
    [`${today}_dinner`]: {
      exists: true,
      date: today,
      meal: 'dinner',
      dishIds: ['d01', 5, null],
      open: false
    }
  })
  const demo = freshDemo()
  const lunch = await demo.getMenuForDate(today, 'lunch')
  assert.equal(lunch.exists, false)
  const dinner = await demo.getMenuForDate(today, 'dinner')
  assert.equal(dinner.exists, true)
  assert.deepEqual(dinner.dishIds, ['d01'])
  assert.equal(dinner.open, false)
})
