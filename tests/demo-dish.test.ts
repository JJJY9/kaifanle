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

function freshDemo(): any {
  delete require.cache[require.resolve('../miniprogram/services/demo')]
  return require('../miniprogram/services/demo')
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

function dishPayload(overrides: Record<string, any> = {}): any {
  return {
    name: '测试菜',
    desc: '',
    price: 12,
    categoryId: 'staple',
    tags: [],
    spicyLevels: [],
    addons: [],
    color: '#FFD23F',
    meals: ['lunch'],
    status: 'on',
    stock: 5,
    isRecommended: false,
    ...overrides
  }
}

test('demo saveDish：与云函数一致校验名称、价格、分类、餐次与重名', async () => {
  const demo = freshDemo()
  const categories = await demo.getCategories()
  const categoryId = categories[0].id
  const base = { categoryId }

  await expectError(
    () => demo.saveDish(dishPayload({ ...base, name: '   ' })),
    /菜品名称/
  )
  await expectError(
    () => demo.saveDish(dishPayload({ ...base, name: '一二三四五六七八九十一二三四五六七八九十一' })),
    /菜品名称需要 1-20 个字/
  )
  await expectError(
    () => demo.saveDish(dishPayload({ ...base, price: -1 })),
    /价格需要是 0-999 之间的数字/
  )
  await expectError(
    () => demo.saveDish(dishPayload({ ...base, price: 'abc' })),
    /价格需要是 0-999 之间的数字/
  )
  await expectError(
    () => demo.saveDish(dishPayload({ categoryId: '' })),
    /请选择分类/
  )
  await expectError(
    () => demo.saveDish(dishPayload({ categoryId: 'no-such-category' })),
    /分类不存在/
  )
  await expectError(
    () => demo.saveDish(dishPayload({ ...base, meals: [] })),
    /至少选择一个餐次/
  )
  await expectError(
    () => demo.saveDish(dishPayload({ ...base, meals: ['night'] })),
    /至少选择一个餐次/
  )

  const created = await demo.saveDish(
    dishPayload({ ...base, name: '演示校验菜', meals: ['lunch', 'lunch', 'dinner'] })
  )
  assert.equal(created.name, '演示校验菜')
  assert.deepEqual(created.meals, ['lunch', 'dinner'])
  assert.equal(created.price, 12)

  await expectError(
    () => demo.saveDish(dishPayload({ ...base, name: '演示校验菜' })),
    /已经有同名菜品了/
  )

  // 编辑：改成别的菜重名要拦，保留自己的名字（如补库存）放行
  const others = await demo.getDishes()
  const another = others.find(
    (dish: any) => dish.id !== created.id && dish.name !== '演示校验菜'
  )
  await expectError(
    () => demo.saveDish(dishPayload({ ...base, id: created.id, name: another.name })),
    /已经有同名菜品了/
  )
  const edited = await demo.saveDish(
    dishPayload({
      ...base,
      id: created.id,
      name: '演示校验菜',
      stock: 9,
      stockBase: created.stock
    })
  )
  assert.equal(edited.id, created.id)
  assert.equal(edited.stock, 9)
  await expectError(
    () => demo.saveDish(dishPayload({ ...base, id: 'no-such-dish', name: '别的菜' })),
    /菜品不存在/
  )
})

test('demo getOrdersPage：按 createdAt 倒序分页、游标向更早订单推进', async () => {
  const demo = freshDemo()
  await demo.getAllOrders()
  const raw = JSON.parse(storage['kfl_orders_v1'] || '[]')
  const base = 4102444800000
  raw.push(
    { id: 'pg-oldest', no: '801', items: [], amount: 1, meal: 'lunch', status: 'completed', createdAt: base, timeline: [] },
    { id: 'pg-mid', no: '802', items: [], amount: 2, meal: 'lunch', status: 'completed', createdAt: base + 1000, timeline: [] },
    { id: 'pg-newest', no: '803', items: [], amount: 3, meal: 'lunch', status: 'completed', createdAt: base + 2000, timeline: [] }
  )
  storage['kfl_orders_v1'] = JSON.stringify(raw)
  const demo2 = freshDemo()
  const first = await demo2.getOrdersPage(undefined, 2)
  assert.equal(first.orders.length, 2)
  assert.equal(first.orders[0].id, 'pg-newest')
  assert.equal(first.orders[1].id, 'pg-mid')
  assert.equal(first.hasMore, true)
  assert.equal(first.nextBefore, base + 1000)
  const second = await demo2.getOrdersPage(first.nextBefore, 2)
  assert.ok(second.orders.length >= 1)
  assert.equal(second.orders[0].id, 'pg-oldest')
  assert.equal(
    second.orders.some((order: any) => order.id === 'pg-newest' || order.id === 'pg-mid'),
    false
  )
})
