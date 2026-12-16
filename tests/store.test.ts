import { test } from 'node:test'
import assert from 'node:assert/strict'
import { dateInputString } from '../miniprogram/utils/format'

declare const require: any

const storage: Record<string, any> = {}
let cloudHandler: (action: string, payload: any) => Promise<any> = async () => {
  throw new Error('offline')
}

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
      const result = await cloudHandler(data.action, data.payload || {})
      return { result: { ok: true, data: result } }
    }
  }
}

interface FakeTimer {
  id: number
  fn: () => any
}

let fakeTimers: FakeTimer[] = []
let timerSeq = 0
;(globalThis as any).setTimeout = (fn: any) => {
  timerSeq += 1
  fakeTimers.push({ id: timerSeq, fn })
  return timerSeq
}
;(globalThis as any).clearTimeout = (id: any) => {
  fakeTimers = fakeTimers.filter(item => item.id !== id)
}

async function flushTimers() {
  for (let round = 0; round < 5 && fakeTimers.length; round++) {
    const batch = fakeTimers
    fakeTimers = []
    for (const item of batch) {
      await item.fn()
    }
  }
}

function nextTick(): Promise<void> {
  return new Promise(resolve => (globalThis as any).setImmediate(resolve))
}

async function settle() {
  for (let i = 0; i < 30; i++) {
    await Promise.resolve()
  }
  await nextTick()
  await nextTick()
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value))
}

function resetStorage() {
  Object.keys(storage).forEach(key => {
    delete storage[key]
  })
  fakeTimers = []
  cloudHandler = async () => {
    throw new Error('offline')
  }
}

const { CartStore } = require('../miniprogram/store/cart')
const { FavoritesStore, mergeFavoriteState } = require(
  '../miniprogram/store/favorites'
)
const { mergeEatenState: mergeEatenPure } = require(
  '../miniprogram/store/eaten'
)

function loadEaten() {
  const resolved = require.resolve('../miniprogram/store/eaten')
  delete require.cache[resolved]
  return require('../miniprogram/store/eaten')
}

function makeLine(overrides: any = {}) {
  return Object.assign(
    {
      key: '',
      meal: 'lunch',
      date: '2026-12-15',
      dishId: 'd01',
      name: '红烧肉',
      price: 9.9,
      qty: 1,
      specs: [],
      note: '',
      color: '#FFD23F'
    },
    overrides
  )
}

test('cart 旧版数据迁移：补全餐次日期并合并重复 key', () => {
  resetStorage()
  storage.kfl_cart_v1 = JSON.stringify([
    { dishId: 'd01', name: 'A', price: 9.9, qty: 1, specs: [], note: '' },
    { dishId: 'd01', name: 'A', price: 9.9, qty: 2, specs: [], note: '' }
  ])
  const store = new CartStore()
  const lines = store.getLines()
  assert.equal(lines.length, 1)
  assert.equal(lines[0].qty, 3)
  assert.equal(lines[0].date, dateInputString())
  assert.ok(['breakfast', 'lunch', 'dinner'].indexOf(lines[0].meal) > -1)
  assert.ok(lines[0].key.indexOf(lines[0].date) === 0)
})

test('cart 同 key 加购合并数量并刷新价格，金额按分取整', () => {
  resetStorage()
  const store = new CartStore()
  store.add(makeLine({ qty: 1, price: 9.9, name: '旧名' }))
  store.add(makeLine({ qty: 2, price: 9.9, name: '新名' }))
  const lines = store.getLines()
  assert.equal(lines.length, 1)
  assert.equal(lines[0].qty, 3)
  assert.equal(lines[0].name, '新名')
  assert.equal(store.getTotal(), 29.7)
  store.updatePrice(lines[0].key, 12.345)
  assert.equal(store.getLines()[0].price, 12.35)
  assert.equal(store.getTotal(), 37.05)
})

test('cart 单道菜数量上限 20：合并与改数量都不超过服务端限制', () => {
  resetStorage()
  const store = new CartStore()
  assert.equal(store.add(makeLine({ qty: 15 })), 15)
  assert.equal(store.add(makeLine({ qty: 10 })), 5)
  const key = store.getLines()[0].key
  assert.equal(store.getLines()[0].qty, 20)
  assert.equal(store.add(makeLine({ qty: 1 })), 0)
  assert.equal(store.getLines()[0].qty, 20)
  store.changeQty(key, 1)
  assert.equal(store.getLines()[0].qty, 20)
  store.changeQty(key, 0.5)
  assert.equal(store.getLines()[0].qty, 20)
  store.changeQty(key, -1.5)
  assert.equal(store.getLines()[0].qty, 20)
  store.changeQty(key, -5)
  assert.equal(store.getLines()[0].qty, 15)
  store.changeQty(key, -15)
  assert.equal(store.getLines().length, 0)
})

test('cart 旧数据迁移：超过 20 份或合并后超限的数量夹到 20', () => {
  resetStorage()
  storage.kfl_cart_v1 = JSON.stringify([
    { dishId: 'd01', name: 'A', price: 9.9, qty: 25, specs: [], note: '' },
    { dishId: 'd02', name: 'B', price: 8, qty: 12, specs: [], note: '' },
    { dishId: 'd02', name: 'B', price: 8, qty: 12, specs: [], note: '' },
    { dishId: 'd03', name: 'C', price: 6, qty: 2.7, specs: [], note: '' }
  ])
  const store = new CartStore()
  const lines = store.getLines()
  assert.equal(lines.length, 3)
  assert.equal(lines[0].qty, 20)
  assert.equal(lines[1].qty, 20)
  assert.equal(lines[2].qty, 2)
})

test('cart 改数量容错：非法 delta 不产生 NaN，减到 0 移除', () => {
  resetStorage()
  const store = new CartStore()
  store.add(makeLine())
  const key = store.getLines()[0].key
  store.changeQty(key, NaN as any)
  store.changeQty(key, 0)
  assert.equal(store.getLines().length, 1)
  assert.equal(store.getLines()[0].qty, 1)
  store.changeQty(key, 1)
  assert.equal(store.getLines()[0].qty, 2)
  store.changeQty(key, -2)
  assert.equal(store.getLines().length, 0)
})

test('cart clearSlot 只清指定日期餐次', () => {
  resetStorage()
  const store = new CartStore()
  store.add(makeLine({ meal: 'lunch', date: '2026-12-15' }))
  store.add(makeLine({ meal: 'dinner', date: '2026-12-15' }))
  store.add(makeLine({ meal: 'lunch', date: '2026-12-16' }))
  store.clearSlot('lunch', '2026-12-15')
  const lines = store.getLines()
  assert.equal(lines.length, 2)
  assert.ok(
    lines.every(
      line => !(line.meal === 'lunch' && line.date === '2026-12-15')
    )
  )
})

test('favorites 同一毫秒内取消再收藏：时间戳递增，合并后仍保留', () => {
  resetStorage()
  const store = new FavoritesStore()
  const realNow = Date.now
  Date.now = () => 1000
  try {
    assert.equal(store.toggle('d01'), true)
    assert.equal(store.getTime('d01'), 1000)
    assert.equal(store.toggle('d01'), false)
    const removedAt = JSON.parse(storage.kfl_favorites_removed_v1).d01
    assert.ok(removedAt > 1000)
    assert.equal(store.toggle('d01'), true)
    const times = JSON.parse(storage.kfl_favorites_times_v1)
    assert.ok(times.d01 > removedAt)
    const merged = mergeFavoriteState(store.snapshot(), {
      ids: [],
      times: {},
      removed: { d01: removedAt }
    })
    assert.deepEqual(merged.ids, ['d01'])
  } finally {
    Date.now = realNow
  }
})

function createFavoritesServer(initial: any) {
  let doc = initial ? clone(initial) : null
  const saves: any[] = []
  let saveGate: Promise<void> | null = null
  let pullGate: Promise<void> | null = null
  return {
    saves,
    get doc() {
      return doc
    },
    blockNextSave() {
      let release: () => void = () => {}
      saveGate = new Promise<void>(resolve => {
        release = resolve
      })
      return release
    },
    blockNextPull() {
      let release: () => void = () => {}
      pullGate = new Promise<void>(resolve => {
        release = resolve
      })
      return release
    },
    async handle(action: string, payload: any) {
      if (action === 'getFavorites') {
        const snapshot = doc
          ? clone(doc)
          : { ids: [], times: {}, removed: {}, updatedAt: 0 }
        if (pullGate) {
          const gate = pullGate
          pullGate = null
          await gate
        }
        return snapshot
      }
      if (action === 'saveFavorites') {
        saves.push(clone(payload))
        if (saveGate) {
          const gate = saveGate
          saveGate = null
          await gate
        }
        const storedAt = doc ? doc.updatedAt : 0
        const base = Number(payload.baseUpdatedAt || 0)
        if (doc && base !== storedAt) {
          return Object.assign({ conflict: true }, clone(doc))
        }
        const merged = mergeFavoriteState(
          doc || { ids: [], times: {}, removed: {} },
          payload
        )
        const updatedAt = Math.max(Date.now(), storedAt + 1)
        doc = Object.assign({}, merged, { updatedAt })
        return clone(doc)
      }
      throw new Error('unexpected action ' + action)
    }
  }
}

test('favorites 推送进行中本地再改动：结束后自动补推不丢收藏', async () => {
  resetStorage()
  const server = createFavoritesServer(null)
  cloudHandler = (action, payload) => server.handle(action, payload)
  const store = new FavoritesStore()
  store.toggle('d01')
  const release = server.blockNextSave()
  const first = (store as any).pushToCloud()
  await nextTick()
  assert.equal(server.saves.length, 1)
  store.toggle('d02')
  // 模拟去抖定时器在推送未结束时触发
  const duplicate = await (store as any).pushToCloud()
  assert.equal(duplicate, false)
  assert.equal((store as any).pendingPush, true)
  release()
  await first
  await flushTimers()
  await settle()
  assert.deepEqual(server.doc.ids.slice().sort(), ['d01', 'd02'])
  assert.deepEqual(store.getIds().slice().sort(), ['d01', 'd02'])
  assert.ok(
    server.saves.some(
      (payload: any) => (payload.ids || []).indexOf('d02') > -1
    )
  )
})

test('favorites 拉取返回较旧文档不会回退已推进的同步基准', async () => {
  resetStorage()
  const server = createFavoritesServer({
    ids: ['d01'],
    times: { d01: 100 },
    removed: {},
    updatedAt: 100
  })
  cloudHandler = (action, payload) => server.handle(action, payload)
  storage.kfl_favorites_v1 = JSON.stringify(['d01'])
  storage.kfl_favorites_times_v1 = JSON.stringify({ d01: 100 })
  storage.kfl_favorites_sync_v1 = JSON.stringify({ updatedAt: 100 })
  const store = new FavoritesStore()
  const releasePull = server.blockNextPull()
  const pull = store.syncFromCloud(true)
  await nextTick()
  const realNow = Date.now
  Date.now = () => 5000
  try {
    store.toggle('d02')
  } finally {
    Date.now = realNow
  }
  await (store as any).pushToCloud()
  const pushedAt = server.doc.updatedAt
  assert.ok(pushedAt > 100)
  assert.equal((store as any).syncedAt, pushedAt)
  const savesBefore = server.saves.length
  releasePull()
  await pull
  await settle()
  const newSaves = server.saves.slice(savesBefore)
  assert.equal(newSaves.length, 1)
  assert.equal(newSaves[0].baseUpdatedAt, pushedAt)
  assert.equal((store as any).syncedAt, server.doc.updatedAt)
  assert.deepEqual(store.getIds().slice().sort(), ['d01', 'd02'])
})

test('favorites 冲突时合并云端新收藏并重推', async () => {
  resetStorage()
  const server = createFavoritesServer({
    ids: ['d01', 'd03'],
    times: { d01: 100, d03: 300 },
    removed: {},
    updatedAt: 500
  })
  cloudHandler = (action, payload) => server.handle(action, payload)
  storage.kfl_favorites_v1 = JSON.stringify(['d01'])
  storage.kfl_favorites_times_v1 = JSON.stringify({ d01: 100 })
  storage.kfl_favorites_sync_v1 = JSON.stringify({ updatedAt: 100 })
  const store = new FavoritesStore()
  const realNow = Date.now
  Date.now = () => 6000
  try {
    store.toggle('d02')
    await (store as any).pushToCloud()
  } finally {
    Date.now = realNow
  }
  assert.equal(server.saves.length, 2)
  assert.equal(server.saves[0].baseUpdatedAt, 100)
  assert.equal(server.saves[1].baseUpdatedAt, 500)
  assert.deepEqual(server.doc.ids.slice().sort(), ['d01', 'd02', 'd03'])
  assert.deepEqual(store.getIds().slice().sort(), ['d01', 'd02', 'd03'])
  assert.equal((store as any).syncedAt, server.doc.updatedAt)
})

test('eaten 同一毫秒先取消再下单：记录操作时间戳严格大于墓碑', () => {
  resetStorage()
  storage.kfl_eaten_removed_v1 = JSON.stringify({ 'd01@1000': 1000 })
  const eaten = loadEaten()
  const realNow = Date.now
  Date.now = () => 1000
  try {
    eaten.recordEaten(['d01'], 1000)
  } finally {
    Date.now = realNow
  }
  const map = JSON.parse(storage.kfl_eaten_v1)
  const ops = JSON.parse(storage.kfl_eaten_ops_v1)
  const removed = JSON.parse(storage.kfl_eaten_removed_v1)
  assert.equal(map.d01, 1000)
  assert.equal(ops.d01, 1001)
  assert.equal(removed['d01@1000'], undefined)
  const merged = eaten.mergeEatenState(
    { map, ops, removed },
    { map: {}, ops: {}, removed: { 'd01@1000': 1000 } }
  )
  assert.equal(merged.map.d01, 1000)
})

test('eaten 同一毫秒先记后取消：墓碑胜出，合并不会复活记录', () => {
  resetStorage()
  const eaten = loadEaten()
  const realNow = Date.now
  Date.now = () => 2000
  try {
    eaten.recordEaten(['d02'], 2000)
    eaten.removeEaten(['d02'], 2000)
  } finally {
    Date.now = realNow
  }
  const map = JSON.parse(storage.kfl_eaten_v1)
  const removed = JSON.parse(storage.kfl_eaten_removed_v1)
  assert.equal(map.d02, undefined)
  assert.ok(removed['d02@2000'] > 2000)
  const merged = eaten.mergeEatenState(
    { map, ops: {}, removed },
    { map: { d02: 2000 }, ops: { d02: 2000 }, removed: {} }
  )
  assert.equal(merged.map.d02, undefined)
})

function createEatenServer(initial: any) {
  let doc = initial ? clone(initial) : null
  const saves: any[] = []
  let saveGate: Promise<void> | null = null
  let pullGate: Promise<void> | null = null
  return {
    saves,
    get doc() {
      return doc
    },
    blockNextSave() {
      let release: () => void = () => {}
      saveGate = new Promise<void>(resolve => {
        release = resolve
      })
      return release
    },
    blockNextPull() {
      let release: () => void = () => {}
      pullGate = new Promise<void>(resolve => {
        release = resolve
      })
      return release
    },
    async handle(action: string, payload: any) {
      if (action === 'getEaten') {
        const snapshot = doc
          ? clone(doc)
          : { map: {}, ops: {}, removed: {}, updatedAt: 0 }
        if (pullGate) {
          const gate = pullGate
          pullGate = null
          await gate
        }
        return snapshot
      }
      if (action === 'saveEaten') {
        saves.push(clone(payload))
        if (saveGate) {
          const gate = saveGate
          saveGate = null
          await gate
        }
        const storedAt = doc ? doc.updatedAt : 0
        const base = Number(payload.baseUpdatedAt || 0)
        if (doc && base !== storedAt) {
          return Object.assign({ conflict: true }, clone(doc))
        }
        const merged = mergeEatenPure(
          doc || { map: {}, ops: {}, removed: {} },
          payload
        )
        const updatedAt = Math.max(Date.now(), storedAt + 1)
        doc = Object.assign({}, merged, { updatedAt })
        return clone(doc)
      }
      throw new Error('unexpected action ' + action)
    }
  }
}

test('eaten 推送进行中本地再记：结束后补推不丢记录', async () => {
  resetStorage()
  const eaten = loadEaten()
  const server = createEatenServer(null)
  cloudHandler = (action, payload) => server.handle(action, payload)
  const realNow = Date.now
  Date.now = () => 3000
  try {
    eaten.recordEaten(['d01'], 3000)
    const release = server.blockNextSave()
    await flushTimers()
    await nextTick()
    assert.equal(server.saves.length, 1)
    Date.now = () => 3010
    eaten.recordEaten(['d02'], 3010)
    await flushTimers()
    await nextTick()
    assert.equal((server as any).saves.length, 1)
    release()
    await settle()
    await flushTimers()
    await settle()
    assert.ok(
      server.saves.some(
        (payload: any) => payload.map && payload.map.d02 !== undefined
      )
    )
    assert.ok(server.doc.map.d01)
    assert.ok(server.doc.map.d02)
  } finally {
    Date.now = realNow
  }
})

test('eaten 拉取返回较旧文档不会回退已推进的同步基准', async () => {
  resetStorage()
  const eaten = loadEaten()
  const server = createEatenServer({
    map: { d01: 100 },
    ops: { d01: 100 },
    removed: {},
    updatedAt: 100
  })
  cloudHandler = (action, payload) => server.handle(action, payload)
  storage.kfl_eaten_v1 = JSON.stringify({ d01: 100 })
  storage.kfl_eaten_ops_v1 = JSON.stringify({ d01: 100 })
  storage.kfl_eaten_sync_v1 = JSON.stringify({ updatedAt: 100 })
  const realNow = Date.now
  Date.now = () => 5000
  try {
    const releasePull = server.blockNextPull()
    const pull = eaten.syncEatenFromCloud(true)
    await nextTick()
    eaten.recordEaten(['d02'], 4000)
    await flushTimers()
    await settle()
    const pushedAt = server.doc.updatedAt
    assert.ok(pushedAt > 100)
    const savesBefore = server.saves.length
    releasePull()
    await pull
    await settle()
    const newSaves = server.saves.slice(savesBefore)
    assert.equal(newSaves.length, 1)
    assert.equal(newSaves[0].baseUpdatedAt, pushedAt)
    assert.equal(
      JSON.parse(storage.kfl_eaten_sync_v1).updatedAt,
      server.doc.updatedAt
    )
    assert.ok(server.doc.map.d01 && server.doc.map.d02)
  } finally {
    Date.now = realNow
  }
})

test('favorites 合并超过 300 条上限：只保留最近收藏与最近墓碑', () => {
  const ids: string[] = []
  const times: Record<string, number> = {}
  for (let i = 1; i <= 305; i++) {
    ids.push(`d${i}`)
    times[`d${i}`] = i
  }
  const removed: Record<string, number> = {}
  const base = Date.now() - 5000
  for (let i = 1; i <= 305; i++) {
    removed[`gone${i}`] = base + i
  }
  const merged = mergeFavoriteState(
    { ids, times, removed },
    { ids: ['extra'], times: { extra: 100000 }, removed: {} }
  )
  assert.equal(merged.ids.length, 300)
  assert.equal(merged.ids[0], 'd7')
  assert.equal(merged.ids[merged.ids.length - 1], 'extra')
  assert.equal(merged.ids.indexOf('d1'), -1)
  assert.equal(merged.times.extra, 100000)
  assert.equal(Object.keys(merged.removed).length, 300)
  assert.equal(
    Object.prototype.hasOwnProperty.call(merged.removed, 'gone1'),
    false
  )
  assert.equal(
    Object.prototype.hasOwnProperty.call(merged.removed, 'gone305'),
    true
  )
})

test('eaten 合并：老数据 ops 为 0 时保留较大餐期，不被较小餐期覆盖', () => {
  const merged = mergeEatenPure(
    { map: { d01: 2000 }, ops: { d01: 0 }, removed: {} },
    { map: { d01: 1000 }, ops: { d01: 0 }, removed: {} }
  )
  assert.equal(merged.map.d01, 2000)
  assert.equal(merged.ops.d01, 0)
  const reversed = mergeEatenPure(
    { map: { d01: 1000 }, ops: { d01: 0 }, removed: {} },
    { map: { d01: 2000 }, ops: { d01: 0 }, removed: {} }
  )
  assert.equal(reversed.map.d01, 2000)
})
