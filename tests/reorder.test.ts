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

const { cart } = require('../miniprogram/store/cart')
const { addOrderToCart } = require('../miniprogram/utils/reorder')

function makeDish(overrides: any = {}) {
  return Object.assign(
    {
      id: 'd01',
      name: '番茄牛腩饭',
      char: '🍅',
      desc: '',
      price: 18,
      categoryId: 'staple',
      tags: [],
      spicyLevels: [],
      addons: [],
      status: 'on',
      color: '#FFD23F',
      meals: ['lunch', 'dinner'],
      stock: -1
    },
    overrides
  )
}

function makeOrder(items: any[], overrides: any = {}) {
  return Object.assign(
    {
      id: 'o01',
      no: 'A001',
      meal: 'lunch',
      items
    },
    overrides
  )
}

test('reorder 正常加购：按当前菜价与已选加料重算，跳过下架/售罄/不供应餐次', () => {
  cart.clear()
  const dishes = [
    makeDish({
      id: 'd01',
      name: '番茄牛腩饭',
      price: 18,
      addons: [
        { id: 'a1', name: '加蛋', price: 2 },
        { id: 'a2', name: '加辣', price: 0.5 }
      ]
    }),
    makeDish({ id: 'd02', status: 'off' }),
    makeDish({ id: 'd03', status: 'soldout' }),
    makeDish({ id: 'd04', meals: ['breakfast'] })
  ]
  const order = makeOrder([
    { dishId: 'd01', name: '番茄牛腩饭', price: 15, qty: 2, specs: ['加蛋'] },
    { dishId: 'd02', name: '下架菜', price: 10, qty: 1, specs: [] },
    { dishId: 'd03', name: '售罄菜', price: 10, qty: 1, specs: [] },
    { dishId: 'd04', name: '早餐菜', price: 10, qty: 1, specs: [] }
  ])
  const result = addOrderToCart(order, '2026-12-17', dishes)
  assert.deepEqual(result, { added: 1, skipped: 3 })
  const lines = cart.getLines()
  assert.equal(lines.length, 1)
  assert.equal(lines[0].price, 20)
  assert.equal(lines[0].qty, 2)
  assert.equal(lines[0].meal, 'lunch')
  assert.equal(lines[0].date, '2026-12-17')
})

test('reorder 多行同菜共享库存额度，不会各行独立按总库存取 min 导致超量', () => {
  cart.clear()
  const dishes = [makeDish({ id: 'd01', stock: 3 })]
  const order = makeOrder([
    { dishId: 'd01', name: '番茄牛腩饭', price: 18, qty: 2, specs: ['微辣'] },
    { dishId: 'd01', name: '番茄牛腩饭', price: 18, qty: 2, specs: ['特辣'] }
  ])
  const result = addOrderToCart(order, '2026-12-17', dishes)
  assert.deepEqual(result, { added: 2, skipped: 0 })
  const lines = cart.getLines()
  assert.equal(lines.length, 2)
  const total = lines.reduce((sum: number, line: any) => sum + line.qty, 0)
  assert.equal(total, 3)

  // 第二行在额度耗尽后应整行跳过
  cart.clear()
  const order2 = makeOrder([
    { dishId: 'd01', name: '番茄牛腩饭', price: 18, qty: 3, specs: ['微辣'] },
    { dishId: 'd01', name: '番茄牛腩饭', price: 18, qty: 1, specs: ['特辣'] }
  ])
  const result2 = addOrderToCart(order2, '2026-12-17', dishes)
  assert.deepEqual(result2, { added: 1, skipped: 1 })
  assert.equal(cart.getLines().length, 1)
  assert.equal(cart.getLines()[0].qty, 3)
})

test('reorder 菜单过滤：不在目标日期菜单里的菜跳过，无菜单信息不过滤', () => {
  cart.clear()
  const dishes = [makeDish({ id: 'd01' }), makeDish({ id: 'd02' })]
  const order = makeOrder([
    { dishId: 'd01', name: 'A', price: 18, qty: 1, specs: [] },
    { dishId: 'd02', name: 'B', price: 18, qty: 1, specs: [] }
  ])
  const filtered = addOrderToCart(order, '2026-12-17', dishes, ['d02'])
  assert.deepEqual(filtered, { added: 1, skipped: 1 })
  assert.equal(cart.getLines()[0].dishId, 'd02')

  cart.clear()
  const unfiltered = addOrderToCart(order, '2026-12-17', dishes, null)
  assert.deepEqual(unfiltered, { added: 2, skipped: 0 })
})

test('reorder 价格数值化：字符串价格不再拼接，坏价格兜底为 0', () => {
  cart.clear()
  const dishes = [
    makeDish({
      id: 'd01',
      price: '18',
      addons: [{ id: 'a1', name: '加蛋', price: '2' }]
    }),
    makeDish({ id: 'd02', price: 'abc', addons: [] })
  ]
  const order = makeOrder([
    { dishId: 'd01', name: 'A', price: 18, qty: 1, specs: ['加蛋'] },
    { dishId: 'd02', name: 'B', price: 9, qty: 1, specs: [] }
  ])
  const result = addOrderToCart(order, '2026-12-17', dishes)
  assert.deepEqual(result, { added: 2, skipped: 0 })
  const lines = cart.getLines()
  assert.equal(lines[0].price, 20)
  assert.equal(typeof lines[0].price, 'number')
  assert.equal(lines[1].price, 0)
})

test('reorder 畸形订单容错：缺失/非法条目跳过，不产生幽灵加购', () => {
  cart.clear()
  const dishes = [makeDish({ id: 'd01' })]
  const order = makeOrder([
    null,
    { name: '无 id', qty: 1 },
    { dishId: 'd01', name: 'A', price: 18, qty: 0, specs: [] },
    { dishId: 'd01', name: 'A', price: 18, qty: 'abc', specs: [] },
    { dishId: 'd01', name: 'A', price: 18, qty: 1, specs: 'bad' }
  ])
  const result = addOrderToCart(order, '2026-12-17', dishes)
  assert.deepEqual(result, { added: 1, skipped: 4 })
  assert.equal(cart.getLines().length, 1)
  assert.deepEqual(cart.getLines()[0].specs, [])

  // items 缺失 / 餐次非法都不抛错
  cart.clear()
  assert.deepEqual(addOrderToCart(makeOrder(null as any), '2026-12-17', dishes), {
    added: 0,
    skipped: 0
  })
  const badMeal = makeOrder(
    [{ dishId: 'd01', name: 'A', price: 18, qty: 1, specs: [] }],
    { meal: 'brunch' }
  )
  assert.deepEqual(addOrderToCart(badMeal, '2026-12-17', dishes), {
    added: 0,
    skipped: 1
  })
})

test('reorder 加购计数取 cart.add 实际结果：购物车已满 20 份时不谎报已加购', () => {
  cart.clear()
  const dishes = [makeDish({ id: 'd01' })]
  cart.add({
    key: '',
    meal: 'lunch',
    date: '2026-12-17',
    dishId: 'd01',
    name: '番茄牛腩饭',
    price: 18,
    qty: 20,
    specs: [],
    note: '',
    color: '#FFD23F'
  })
  const order = makeOrder([
    { dishId: 'd01', name: '番茄牛腩饭', price: 18, qty: 2, specs: [] }
  ])
  const result = addOrderToCart(order, '2026-12-17', dishes)
  assert.deepEqual(result, { added: 0, skipped: 1 })
  assert.equal(cart.getLines()[0].qty, 20)

  // 已有 18 份时部分加入仍算加入
  cart.clear()
  cart.add({
    key: '',
    meal: 'lunch',
    date: '2026-12-17',
    dishId: 'd01',
    name: '番茄牛腩饭',
    price: 18,
    qty: 18,
    specs: [],
    note: '',
    color: '#FFD23F'
  })
  const partial = addOrderToCart(order, '2026-12-17', dishes)
  assert.deepEqual(partial, { added: 1, skipped: 0 })
  assert.equal(cart.getLines()[0].qty, 20)
})
