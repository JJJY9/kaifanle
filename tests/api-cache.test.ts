import { test } from 'node:test'
import assert from 'node:assert/strict'

declare const require: any

const storage: Record<string, any> = {}
let calls: Array<{ action: string; payload: any }> = []
let cloudHandler: (action: string, payload: any) => Promise<any> = async () => {
  throw new Error('unexpected cloud call')
}
let rawEnabled = false
let rawResponse: any = undefined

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
  },
  cloud: {
    async callFunction(options: any) {
      const data = (options && options.data) || {}
      const action = data.action
      const payload = data.payload || {}
      calls.push({ action, payload })
      if (rawEnabled) {
        return rawResponse
      }
      const result = await cloudHandler(action, payload)
      return { result: { ok: true, data: result } }
    }
  }
}

function reset() {
  calls = []
  rawEnabled = false
  rawResponse = undefined
  cloudHandler = async () => {
    throw new Error('unexpected cloud call')
  }
  Object.keys(storage).forEach(key => delete storage[key])
}

function freshApi(): any {
  const path = require.resolve('../miniprogram/services/api')
  delete require.cache[path]
  return require('../miniprogram/services/api')
}

function countCalls(action: string): number {
  return calls.filter(item => item.action === action).length
}

function todayKey(): string {
  return new Date(Date.now() + 8 * 60 * 60 * 1000)
    .toISOString()
    .slice(0, 10)
}

async function expectError(fn: () => Promise<any>, pattern: RegExp) {
  let message = ''
  try {
    await fn()
  } catch (e: any) {
    message = String((e && e.message) || e)
  }
  assert.ok(pattern.test(message), `期望报错匹配 ${pattern}，实际 "${message}"`)
}

test('callApi: 云函数返回缺失/缺少 ok 时抛错而不是静默返回 undefined', async () => {
  reset()
  const api = freshApi()
  rawEnabled = true

  rawResponse = undefined
  await expectError(() => api.getCategories(), /云函数调用失败/)

  rawResponse = {}
  await expectError(() => api.getCategories(), /云函数调用失败/)

  rawResponse = { result: undefined }
  await expectError(() => api.getCategories(), /云函数调用失败/)

  rawResponse = { result: { data: [] } }
  await expectError(() => api.getCategories(), /云函数调用失败/)

  rawResponse = { result: { ok: false, error: { message: '自定义错误' } } }
  await expectError(() => api.getCategories(), /自定义错误/)

  rawResponse = { result: { ok: false, error: 'EXCEED_REQUEST_LIMIT' } }
  await expectError(
    () => api.getCategories(),
    /今天的云端读取额度用完了，0 点后恢复/
  )

  rawResponse = { result: { ok: true, data: [{ id: 'c1', name: '家常' }] } }
  const list = await api.getCategories()
  assert.deepEqual(list, [{ id: 'c1', name: '家常' }])
})

test('updateOrderSlot / updateOrderNote / sendOrderMessage: 清空活动订单与最近订单缓存', async () => {
  reset()
  const api = freshApi()
  const order = { id: 'o1', meal: 'lunch', scheduledDate: '2026-12-15' }
  cloudHandler = async (action: string) => {
    if (action === 'getMyActiveOrder' || action === 'getLastOrder') {
      return order
    }
    return order
  }

  await api.getMyActiveOrder()
  await api.getMyActiveOrder()
  await api.getLastOrder()
  await api.getLastOrder()
  assert.equal(countCalls('getMyActiveOrder'), 1)
  assert.equal(countCalls('getLastOrder'), 1)

  await api.updateOrderSlot('o1', 'dinner', '2026-12-16')
  await api.getMyActiveOrder()
  await api.getLastOrder()
  assert.equal(countCalls('getMyActiveOrder'), 2)
  assert.equal(countCalls('getLastOrder'), 2)

  await api.updateOrderNote('o1', '少辣')
  await api.getMyActiveOrder()
  await api.getLastOrder()
  assert.equal(countCalls('getMyActiveOrder'), 3)
  assert.equal(countCalls('getLastOrder'), 3)

  await api.sendOrderMessage('o1', '快好了吗')
  await api.getMyActiveOrder()
  await api.getLastOrder()
  assert.equal(countCalls('getMyActiveOrder'), 4)
  assert.equal(countCalls('getLastOrder'), 3)
})

test('createOrder / cancelOrder: 清空菜品缓存以便刷新库存', async () => {
  reset()
  const api = freshApi()
  cloudHandler = async (action: string) => {
    if (action === 'getDishes') {
      return [{ id: 'd1', name: '番茄炒蛋', categoryId: 'c1', status: 'on' }]
    }
    if (action === 'createOrder' || action === 'cancelOrder') {
      return { id: 'o1', no: 'A001' }
    }
    throw new Error('unexpected ' + action)
  }

  const first = await api.getDishes()
  assert.equal(first.length, 1)
  await api.getDishes()
  assert.equal(countCalls('getDishes'), 1)

  await api.createOrder({} as any)
  await api.getDishes()
  assert.equal(countCalls('getDishes'), 2)

  await api.getDishes()
  assert.equal(countCalls('getDishes'), 2)

  await api.cancelOrder('o1')
  await api.getDishes()
  assert.equal(countCalls('getDishes'), 3)
})

test('saveMyProfile: 清空特殊日缓存（含自定义窗口缓存）', async () => {
  reset()
  const api = freshApi()
  cloudHandler = async (action: string, payload: any) => {
    if (action === 'getMySpecialDays') {
      return {
        today: todayKey(),
        windowDays: Number(payload.windowDays || 30),
        days: []
      }
    }
    if (action === 'saveMyProfile') {
      return payload
    }
    throw new Error('unexpected ' + action)
  }

  await api.getMySpecialDays(false, 7)
  await api.getMySpecialDays(false, 7)
  assert.equal(countCalls('getMySpecialDays'), 1)

  await api.getMySpecialDays()
  await api.getMySpecialDays()
  assert.equal(countCalls('getMySpecialDays'), 2)

  await api.saveMyProfile({ nickname: '小满' } as any)
  await api.getMySpecialDays(false, 7)
  assert.equal(countCalls('getMySpecialDays'), 3)
  await api.getMySpecialDays()
  assert.equal(countCalls('getMySpecialDays'), 4)
})

test('rateOrder / updateOrderStatus: 清空待评价与活动订单缓存', async () => {
  reset()
  const api = freshApi()
  const order = { id: 'o1', status: 'completed' }
  cloudHandler = async (action: string) => {
    if (action === 'getMyPendingReviewCount') {
      return { count: 1 }
    }
    if (action === 'getMyActiveOrder') {
      return order
    }
    return order
  }

  await api.getMyPendingReviewCount()
  await api.getMyPendingReviewCount()
  assert.equal(countCalls('getMyPendingReviewCount'), 1)

  await api.rateOrder('o1', 3, '好吃')
  await api.getMyPendingReviewCount()
  assert.equal(countCalls('getMyPendingReviewCount'), 2)

  await api.getMyActiveOrder()
  await api.getMyActiveOrder()
  assert.equal(countCalls('getMyActiveOrder'), 1)

  await api.updateOrderStatus('o1', 'completed')
  await api.getMyActiveOrder()
  await api.getMyPendingReviewCount()
  assert.equal(countCalls('getMyActiveOrder'), 2)
  assert.equal(countCalls('getMyPendingReviewCount'), 3)
})

test('updateOrderStatus: 完成/拒单分别清空统计、厨房忙闲与拒单后的菜品缓存', async () => {
  reset()
  const api = freshApi()
  cloudHandler = async (action: string) => {
    if (action === 'getDishes') {
      return [{ id: 'd1', name: '番茄炒蛋', categoryId: 'c1', status: 'on' }]
    }
    if (action === 'getMyStats') {
      return { total: 1, month: 1, monthSpend: 10, favorite: '', week: 0 }
    }
    if (action === 'getKitchenStatus') {
      return { active: 1, busy: true }
    }
    if (action === 'updateOrderStatus') {
      return { id: 'o1', status: 'completed' }
    }
    throw new Error('unexpected ' + action)
  }

  await api.getDishes()
  await api.getMyStats()
  await api.getKitchenStatus()
  assert.equal(countCalls('getDishes'), 1)
  assert.equal(countCalls('getMyStats'), 1)
  assert.equal(countCalls('getKitchenStatus'), 1)

  // 完成单：计入本周统计、厨房忙闲变化，但不动库存缓存
  await api.updateOrderStatus('o1', 'completed')
  await api.getMyStats()
  await api.getKitchenStatus()
  await api.getDishes()
  assert.equal(countCalls('getMyStats'), 2)
  assert.equal(countCalls('getKitchenStatus'), 2)
  assert.equal(countCalls('getDishes'), 1)

  // 拒单（cancelled）：回补库存，菜品缓存也要失效
  await api.updateOrderStatus('o2', 'cancelled', '卖完了')
  await api.getDishes()
  await api.getMyStats()
  await api.getKitchenStatus()
  assert.equal(countCalls('getDishes'), 2)
  assert.equal(countCalls('getMyStats'), 3)
  assert.equal(countCalls('getKitchenStatus'), 3)
})

test('updateOrderSlot: 改餐次/日期会清空我的统计与厨房忙闲缓存', async () => {
  reset()
  const api = freshApi()
  cloudHandler = async (action: string) => {
    if (action === 'getMyStats') {
      return { total: 1, month: 1, monthSpend: 10, favorite: '', week: 0 }
    }
    if (action === 'getKitchenStatus') {
      return { active: 0, busy: false }
    }
    if (action === 'updateOrderSlot') {
      return { id: 'o1', meal: 'dinner', scheduledDate: '2026-12-18' }
    }
    throw new Error('unexpected ' + action)
  }

  await api.getMyStats()
  await api.getKitchenStatus()
  await api.updateOrderSlot('o1', 'dinner', '2026-12-18')
  await api.getMyStats()
  await api.getKitchenStatus()
  assert.equal(countCalls('getMyStats'), 2)
  assert.equal(countCalls('getKitchenStatus'), 2)
})

test('createOrder / cancelOrder / acceptPendingOrders: 清空厨房忙闲缓存', async () => {
  reset()
  const api = freshApi()
  cloudHandler = async (action: string) => {
    if (action === 'getKitchenStatus') {
      return { active: 1, busy: true }
    }
    return { id: 'o1', no: 'A001', done: 1, total: 1 }
  }

  await api.getKitchenStatus()
  assert.equal(countCalls('getKitchenStatus'), 1)

  await api.createOrder({} as any)
  await api.getKitchenStatus()
  assert.equal(countCalls('getKitchenStatus'), 2)

  await api.cancelOrder('o1')
  await api.getKitchenStatus()
  assert.equal(countCalls('getKitchenStatus'), 3)

  await api.acceptPendingOrders()
  await api.getKitchenStatus()
  assert.equal(countCalls('getKitchenStatus'), 4)
})

test('rollMenu: 滚动重置售罄后清空菜品缓存', async () => {
  reset()
  const api = freshApi()
  cloudHandler = async (action: string) => {
    if (action === 'getDishes') {
      return [{ id: 'd1', name: '番茄炒蛋', categoryId: 'c1', status: 'soldout' }]
    }
    if (action === 'rollMenu') {
      return { date: '2026-12-17', menus: [], restored: 1, skipped: false }
    }
    throw new Error('unexpected ' + action)
  }

  await api.getDishes()
  await api.getDishes()
  assert.equal(countCalls('getDishes'), 1)

  await api.rollMenu()
  await api.getDishes()
  assert.equal(countCalls('getDishes'), 2)
})

test('getMySpecialDays: 不同自定义窗口的缓存互不挤掉', async () => {
  reset()
  const api = freshApi()
  cloudHandler = async (action: string, payload: any) => {
    if (action === 'getMySpecialDays') {
      return {
        today: todayKey(),
        windowDays: Number(payload.windowDays || 4),
        days: []
      }
    }
    throw new Error('unexpected ' + action)
  }

  await api.getMySpecialDays(false, 7)
  await api.getMySpecialDays(false, 10)
  assert.equal(countCalls('getMySpecialDays'), 2)

  // 再次请求 7 天窗口仍命中缓存，没有被 10 天窗口冲掉
  await api.getMySpecialDays(false, 7)
  await api.getMySpecialDays(false, 10)
  assert.equal(countCalls('getMySpecialDays'), 2)

  await api.getMySpecialDays()
  assert.equal(countCalls('getMySpecialDays'), 3)
})

test('initDb: 初始化后清空分类/营业/菜品/统计等全部缓存', async () => {
  reset()
  const api = freshApi()
  cloudHandler = async (action: string) => {
    if (action === 'getCategories') {
      return [{ id: 'c1', name: '家常菜', color: '#FFD23F' }]
    }
    if (action === 'getBusiness') {
      return { breakfast: { open: true, deadline: '09:30' } }
    }
    if (action === 'getDishes') {
      return [{ id: 'd1', name: '番茄炒蛋', categoryId: 'c1', status: 'on' }]
    }
    if (action === 'getMyStats') {
      return { total: 0, month: 0, monthSpend: 0, favorite: '', week: 0 }
    }
    if (action === 'initDb') {
      return { created: 0, updated: 0 }
    }
    throw new Error('unexpected ' + action)
  }

  await api.getCategories()
  await api.getBusiness()
  await api.getDishes()
  await api.getMyStats()
  await api.getCategories()
  await api.getBusiness()
  await api.getDishes()
  await api.getMyStats()
  assert.equal(countCalls('getCategories'), 1)
  assert.equal(countCalls('getBusiness'), 1)
  assert.equal(countCalls('getDishes'), 1)
  assert.equal(countCalls('getMyStats'), 1)

  await api.initDb()
  await api.getCategories()
  await api.getBusiness()
  await api.getDishes()
  await api.getMyStats()
  assert.equal(countCalls('getCategories'), 2)
  assert.equal(countCalls('getBusiness'), 2)
  assert.equal(countCalls('getDishes'), 2)
  assert.equal(countCalls('getMyStats'), 2)
})

test('getOrdersInRange: 云函数未部署新动作时退回 getAllOrders 并按区间过滤', async () => {
  reset()
  const api = freshApi()
  const inRange = {
    id: 'o-in',
    status: 'completed',
    createdAt: new Date(2026, 11, 10, 12, 0).getTime()
  }
  const outRange = {
    id: 'o-out',
    status: 'completed',
    createdAt: new Date(2026, 11, 1, 12, 0).getTime()
  }
  cloudHandler = async (action: string) => {
    if (action === 'getOrdersInRange') {
      throw new Error('未知操作: getOrdersInRange')
    }
    if (action === 'getAllOrders') {
      return [inRange, outRange]
    }
    throw new Error('unexpected cloud call: ' + action)
  }
  const list = await api.getOrdersInRange('2026-12-09', '2026-12-11')
  assert.equal(list.map((order: any) => order.id).join(','), 'o-in')
  assert.equal(countCalls('getOrdersInRange'), 1)
  assert.equal(countCalls('getAllOrders'), 1)

  // 新动作可用时直接返回，不再调 getAllOrders
  reset()
  const api2 = freshApi()
  cloudHandler = async (action: string) => {
    if (action === 'getOrdersInRange') {
      return [inRange]
    }
    throw new Error('unexpected cloud call: ' + action)
  }
  const list2 = await api2.getOrdersInRange('2026-12-09', '2026-12-11')
  assert.equal(list2.map((order: any) => order.id).join(','), 'o-in')
  assert.equal(countCalls('getAllOrders'), 0)
})
