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

// 北京时间 N 天后的日期键，与 demo 内部的「今天」口径一致
function dayKey(offset: number) {
  const d = new Date(Date.now() + 8 * 60 * 60 * 1000 + offset * 24 * 60 * 60 * 1000)
  const month = String(d.getUTCMonth() + 1).padStart(2, '0')
  const day = String(d.getUTCDate()).padStart(2, '0')
  return `${d.getUTCFullYear()}-${month}-${day}`
}

function basePayload(extra: Record<string, any> = {}): any {
  return {
    items: [{ dishId: 'd02', qty: 1, specs: [], note: '' }],
    amount: 16,
    meal: 'lunch',
    expectedTime: '12:00',
    mode: '在家吃',
    note: '',
    // 明天不受当天截单时间影响，测试与运行时刻无关
    scheduledDate: dayKey(1),
    ...extra
  }
}

async function setStock(demo: any, dishId: string, stock: number) {
  const dishes = await demo.getDishes()
  const dish = dishes.find((item: any) => item.id === dishId)
  assert.ok(dish, `找不到演示菜品 ${dishId}`)
  const before = typeof dish.stock === 'number' ? dish.stock : -1
  return demo.saveDish({ ...dish, stockBase: before, stock })
}

test('demo createOrder：同一 requestId 重复提交幂等，只落一单、只扣一次库存', async () => {
  resetStorage()
  const demo = freshDemo()
  await setStock(demo, 'd02', 5)
  const before = (await demo.getAllOrders()).length
  const first = await demo.createOrder(basePayload({ requestId: 'req-demo-1' }))
  const second = await demo.createOrder(basePayload({ requestId: 'req-demo-1' }))
  assert.equal(second.id, first.id)
  assert.equal(second.requestId, 'req-demo-1')
  const orders = await demo.getAllOrders()
  assert.equal(orders.length, before + 1)
  assert.equal(orders.filter((order: any) => order.id === first.id).length, 1)
  const dish = await demo.getDish('d02')
  assert.equal(dish.stock, 4)

  // 不同 requestId 仍能正常下第二单
  const third = await demo.createOrder(basePayload({ requestId: 'req-demo-2' }))
  assert.notEqual(third.id, first.id)
  assert.equal((await demo.getDish('d02')).stock, 3)
})

test('demo createOrder：按菜品单价 + 加料重新计价，忽略客户端金额并清洗规格/备注', async () => {
  resetStorage()
  const demo = freshDemo()
  const order = await demo.createOrder(
    basePayload({
      items: [
        {
          dishId: 'd01',
          qty: 2,
          specs: ['溏心蛋', '溏心蛋', ' 溏心蛋 ', 123, '加饭'],
          note: '备'.repeat(60),
          price: 0.01
        }
      ],
      amount: 0.01,
      note: '整'.repeat(120),
      expectedTime: '时'.repeat(30),
      mode: '在'.repeat(30),
      address: '   ' + '址'.repeat(70)
    })
  )
  // 18 + 溏心蛋 2 + 加饭 1 = 21，两份 42
  assert.equal(order.amount, 42)
  assert.equal(order.items[0].price, 21)
  assert.equal(order.items[0].name, '番茄牛腩饭')
  assert.deepEqual(order.items[0].specs, ['溏心蛋', '加饭'])
  assert.equal(order.items[0].note.length, 50)
  assert.equal(order.note.length, 100)
  assert.equal(order.expectedTime.length, 20)
  assert.equal(order.mode.length, 20)
  assert.equal(order.address.length, 60)
  assert.equal(order.address.charAt(0), '址')

  // 0.1 + 0.2 这类浮点尾数按分四舍五入，不进订单金额
  const created = await demo.saveDish({
    name: '浮点测试菜',
    desc: '',
    price: 0.1,
    categoryId: 'staple',
    tags: [],
    spicyLevels: [],
    addons: [{ id: 'f1', name: '加料', price: 0.2 }],
    color: '#FFD23F',
    meals: ['lunch', 'dinner'],
    status: 'on',
    stock: -1,
    isRecommended: false
  })
  const floatOrder = await demo.createOrder(
    basePayload({
      items: [
        { dishId: created.id, qty: 3, specs: ['加料'], note: '' }
      ],
      amount: 999
    })
  )
  assert.equal(floatOrder.items[0].price, 0.3)
  assert.equal(floatOrder.amount, 0.9)
})

test('demo createOrder：同一道菜拆成多行时库存合计校验，不卖成负库存', async () => {
  resetStorage()
  const demo = freshDemo()
  await setStock(demo, 'd02', 3)
  await expectError(
    () =>
      demo.createOrder(
        basePayload({
          items: [
            { dishId: 'd02', qty: 2, specs: ['多酱汁'], note: '' },
            { dishId: 'd02', qty: 2, specs: ['少酱汁'], note: '' }
          ]
        })
      ),
    /照烧鸡腿饭 卖完了/
  )
  // 整单失败不扣库存
  assert.equal((await demo.getDish('d02')).stock, 3)

  const order = await demo.createOrder(
    basePayload({
      items: [
        { dishId: 'd02', qty: 2, specs: ['多酱汁'], note: '' },
        { dishId: 'd02', qty: 1, specs: ['少酱汁'], note: '' }
      ]
    })
  )
  assert.equal(order.amount, 48)
  assert.equal(order.items[0].stockDeducted, true)
  assert.equal(order.items[1].stockDeducted, true)
  assert.equal((await demo.getDish('d02')).stock, 0)

  await expectError(
    () => demo.createOrder(basePayload()),
    /照烧鸡腿饭 卖完了/
  )
})

test('demo createOrder：空单/超 20 道/畸形条目/数量越界/菜品餐次校验与云函数同口径', async () => {
  resetStorage()
  const demo = freshDemo()
  await expectError(
    () => demo.createOrder(basePayload({ items: [] })),
    /订单是空的/
  )
  await expectError(
    () => demo.createOrder(basePayload({ items: null })),
    /订单是空的/
  )
  await expectError(
    () =>
      demo.createOrder(
        basePayload({
          items: new Array(21).fill({ dishId: 'd02', qty: 1, specs: [], note: '' })
        })
      ),
    /一次最多点 20 道菜/
  )
  await expectError(
    () => demo.createOrder(basePayload({ items: [null] })),
    /订单数据不正确/
  )
  await expectError(
    () => demo.createOrder(basePayload({ items: [{ dishId: 'd99', qty: 1 }] })),
    /有菜品已经下架了/
  )
  for (const qty of [0, -1, 21, 1.5, 'two']) {
    await expectError(
      () =>
        demo.createOrder(
          basePayload({ items: [{ dishId: 'd02', qty, specs: [], note: '' }] })
        ),
      /菜品数量不正确/
    )
  }
  // 热牛奶只供应早餐，中午即使没排菜单也要拦下
  await expectError(
    () =>
      demo.createOrder(
        basePayload({ items: [{ dishId: 'd13', qty: 1, specs: [], note: '' }] })
      ),
    /热牛奶 这一餐不供应/
  )
  // 非法餐次与云函数一致回落午餐
  const order = await demo.createOrder(basePayload({ meal: 'brunch' }))
  assert.equal(order.meal, 'lunch')
})
