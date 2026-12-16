import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  buildDishPayload,
  buildMarginText,
  buildPriceHistoryView,
  buildSalesView,
  buildStockLogView,
  normalizeAddonRows
} from '../miniprogram/utils/dish-edit-view'
import { formatDate } from '../miniprogram/utils/format'

function tsAt(day: number, hour: number, minute: number) {
  return new Date(2026, 11, day, hour, minute).getTime()
}

test('buildMarginText：正常毛利、按分取整与非法输入', () => {
  assert.equal(buildMarginText('18', '5'), '¥13.00 · 72%')
  assert.equal(buildMarginText('', '5'), '')
  assert.equal(buildMarginText('18', ''), '')
  assert.equal(buildMarginText('0', '0'), '')
  assert.equal(buildMarginText('abc', '5'), '')
  assert.equal(buildMarginText('18', '-1'), '')
  assert.equal(buildMarginText('10', '12'), '¥-2.00 · -20%')
  // 成本先按分取整（与服务端保存口径一致）：4.444 → 4.44，毛利 5.55
  assert.equal(buildMarginText('9.99', '4.444'), '¥5.55 · 56%')
})

test('buildStockLogView：正常记录与畸形字段容错', () => {
  const ts = tsAt(16, 11, 30)
  const orderLog = buildStockLogView({
    id: 'l1',
    source: 'order',
    delta: -1,
    orderNo: 'A001',
    createdAt: ts
  })
  assert.deepEqual(orderLog, {
    id: 'l1',
    text: '-1 · 下单扣减 #A001',
    timeText: formatDate(ts)
  })
  assert.equal(
    buildStockLogView({ id: 'l2', source: 'cancel', delta: 2 }).text,
    '+2 · 取消回补'
  )
  // 手动改库存：delta 为 null 时显示「改为 N」
  assert.equal(
    buildStockLogView({ id: 'l3', source: 'edit', delta: null, after: 5 }).text,
    '改为 5 · 手动调整'
  )
  // 缺 delta/after/时间/id 时不能出现 undefined 或把当前时间当记录时间
  const broken = buildStockLogView({ source: 'weird' }, 3)
  assert.equal(broken.id, 'log-3')
  assert.equal(broken.text, '— · 手动调整')
  assert.equal(broken.timeText, '—')
  assert.equal(buildStockLogView(null, 4).id, 'log-4')
  assert.equal(buildStockLogView({ delta: 'abc', after: null, createdAt: 'x' }).text, '— · 手动调整')
})

test('buildPriceHistoryView：最近 3 次倒序、缺 at 不显示今天', () => {
  const ts1 = tsAt(10, 9, 0)
  const ts2 = tsAt(12, 9, 0)
  const ts3 = tsAt(15, 9, 0)
  const ts4 = tsAt(16, 9, 0)
  const view = buildPriceHistoryView([
    { from: 10, to: 12, at: ts1 },
    { from: 12, to: 14, at: ts2 },
    { from: 14, to: 16, at: ts3 },
    { from: 16, to: 18, at: ts4 }
  ])
  assert.equal(view.length, 3)
  assert.equal(view[0].text, '¥16 → ¥18')
  assert.equal(view[0].timeText, formatDate(ts4))
  assert.equal(view[2].text, '¥12 → ¥14')
  // 缺 at / 坏价格：显示占位，不把当前日期印上去
  const broken = buildPriceHistoryView([
    null,
    'oops',
    { from: 'x', at: null }
  ])
  assert.equal(broken.length, 1)
  assert.equal(broken[0].text, '¥— → ¥—')
  assert.equal(broken[0].timeText, '—')
  assert.deepEqual(buildPriceHistoryView('not-array'), [])
  assert.deepEqual(buildPriceHistoryView(undefined), [])
})

test('buildSalesView：正常 7 天趋势、零销量与畸形数据兜底', () => {
  const normal = buildSalesView({
    qty: 5,
    orders: 3,
    daily: [
      { date: '2026-12-14', label: '12/14', qty: 0 },
      { date: '2026-12-15', label: '12/15', qty: 2 },
      { date: '2026-12-16', label: '12/16', qty: 3 }
    ]
  })
  assert.equal(normal.salesText, '近 30 天卖出 5 份 · 3 单')
  assert.deepEqual(
    normal.salesDaily.map(day => day.height),
    [3, 67, 100]
  )
  assert.equal(normal.salesDaily[1].label, '12/15')
  // 0 销量 / 负数量 / 非数组 / 坏 day 条目
  assert.equal(buildSalesView({ qty: 0, orders: 0, daily: [] }).salesText, '近 30 天还没卖过')
  assert.equal(buildSalesView({ qty: -2 }).salesText, '近 30 天还没卖过')
  assert.equal(buildSalesView(null).salesText, '近 30 天还没卖过')
  assert.deepEqual(buildSalesView({ qty: 1, daily: 'oops' }).salesDaily, [])
  const mixed = buildSalesView({
    qty: '3',
    orders: 'x',
    daily: [null, 5, { date: '2026-12-16', qty: 'abc' }, { date: '2026-12-15', qty: '2' }]
  })
  assert.equal(mixed.salesText, '近 30 天卖出 3 份 · 0 单')
  assert.equal(mixed.salesDaily.length, 4)
  assert.deepEqual(
    mixed.salesDaily.map(day => day.qty),
    [0, 0, 0, 2]
  )
  assert.equal(mixed.salesDaily[2].label, '')
  // 最小柱高 8（有销量）与 3（无销量）
  assert.equal(mixed.salesDaily[3].height, 100)
  assert.equal(mixed.salesDaily[0].height, 3)
})

test('normalizeAddonRows：缺 id/坏价格容错与键兜底', () => {
  const rows = normalizeAddonRows([
    { id: 'a1', name: '加蛋', price: 2 },
    { name: '加肠', price: '3' },
    null,
    { id: '', name: '加菜', price: 'oops' }
  ])
  assert.equal(rows.length, 3)
  assert.deepEqual(rows[0], { key: 'a1', id: 'a1', name: '加蛋', price: '2' })
  assert.deepEqual(rows[1], { key: 'k1', id: '', name: '加肠', price: '3' })
  assert.deepEqual(rows[2], { key: 'k2', id: '', name: '加菜', price: '' })
  assert.deepEqual(normalizeAddonRows('oops'), [])
})

test('buildDishPayload：正常表单生成入参并重新编号加料', () => {
  const res = buildDishPayload({
    id: 'm1',
    name: '  番茄炒蛋  ',
    desc: ' 家常 ',
    price: '18',
    priceBase: 18,
    cost: '5',
    stock: '8',
    stockBase: 5,
    categoryId: 'staple',
    selectedMeals: ['lunch', 'dinner', 'lunch', 'nope'],
    status: 'soldout',
    isRecommended: true,
    image: 'cloud://x/a.jpg',
    recipe: ' 切块\n炒 ',
    ingredientsText: '番茄 2个\n\n  鸡蛋 3个  ',
    tagsText: '招牌，热卖',
    spicyText: '微辣',
    allergensText: '花生,牛奶',
    colorIndex: 2,
    addons: [
      { id: 'old9', name: ' 加蛋 ', price: '2' },
      { name: '', price: '1' },
      { name: '加肠', price: '-3' }
    ]
  })
  assert.equal(res.error, '')
  assert.ok(res.payload)
  const payload = res.payload!
  assert.equal(payload.id, 'm1')
  assert.equal(payload.name, '番茄炒蛋')
  assert.equal(payload.desc, '家常')
  assert.equal(payload.price, 18)
  assert.equal(payload.cost, 5)
  assert.equal(payload.stock, 8)
  assert.equal(payload.stockBase, 5)
  assert.equal(payload.color, '#FF6B35')
  assert.equal(payload.status, 'soldout')
  assert.equal(payload.recipe, '切块\n炒')
  assert.deepEqual(payload.meals, ['lunch', 'dinner'])
  assert.deepEqual(payload.tags, ['招牌', '热卖'])
  assert.deepEqual(payload.spicyLevels, ['微辣'])
  assert.deepEqual(payload.allergens, ['花生', '牛奶'])
  assert.deepEqual(payload.ingredients, ['番茄 2个', '鸡蛋 3个'])
  assert.deepEqual(payload.addons, [
    { id: 'a1', name: '加蛋', price: 2 },
    { id: 'a2', name: '加肠', price: 0 }
  ])
  // 新增菜品（id 为空）不传 id
  const created = buildDishPayload({
    name: '新菜',
    price: '9',
    stock: '-1',
    categoryId: 'staple',
    selectedMeals: ['lunch']
  })
  assert.equal(created.error, '')
  assert.equal(created.payload!.id, undefined)
  assert.equal(created.payload!.cost, 0)
  assert.equal(created.payload!.color, '#FFD23F')
  assert.equal(created.payload!.status, 'on')
})

test('buildDishPayload：逐项校验失败返回对应提示', () => {
  const base = {
    name: '测试菜',
    price: '18',
    stock: '5',
    categoryId: 'staple',
    selectedMeals: ['lunch']
  }
  const cases: Array<[any, string]> = [
    [{ ...base, name: '   ' }, '给菜起个名字吧'],
    [{ ...base, name: '一二三四五六七八九十一二三四五六七八九十一' }, '菜名最多 20 个字'],
    [{ ...base, price: '' }, '价格需要是 0-999 的数字'],
    [{ ...base, price: '1000' }, '价格需要是 0-999 的数字'],
    [{ ...base, price: '-1' }, '价格需要是 0-999 的数字'],
    [{ ...base, cost: '-1' }, '成本需要是 0-999 的数字'],
    [{ ...base, cost: 'abc' }, '成本需要是 0-999 的数字'],
    [{ ...base, categoryId: '' }, '先选一个分类'],
    [{ ...base, stock: '2.5' }, '库存填 -1 或 0-9999 的整数'],
    [{ ...base, stock: '' }, '库存填 -1 或 0-9999 的整数'],
    [{ ...base, stock: '-2' }, '库存填 -1 或 0-9999 的整数'],
    [{ ...base, stock: '10000' }, '库存填 -1 或 0-9999 的整数'],
    [{ ...base, selectedMeals: [] }, '至少选择一个餐次'],
    [{ ...base, selectedMeals: ['nope'] }, '至少选择一个餐次']
  ]
  cases.forEach(([form, error]) => {
    const res = buildDishPayload(form)
    assert.equal(res.error, error)
    assert.equal(res.payload, null)
  })
  assert.equal(buildDishPayload(null).error, '给菜起个名字吧')
})

test('buildDishPayload：加料超 10 项截断、非法颜色/状态下标回落默认', () => {
  const addons = []
  for (let i = 0; i < 12; i++) {
    addons.push({ name: '料' + i, price: String(i) })
  }
  const res = buildDishPayload({
    name: '多料菜',
    price: '18',
    stock: '-1',
    categoryId: 'staple',
    selectedMeals: ['dinner'],
    colorIndex: 99,
    status: 'weird',
    addons
  })
  assert.equal(res.error, '')
  assert.equal(res.payload!.addons.length, 10)
  assert.equal(res.payload!.addons[9].id, 'a10')
  assert.equal(res.payload!.color, '#FFD23F')
  assert.equal(res.payload!.status, 'on')
  const badIndex = buildDishPayload({
    name: '坏下标菜',
    price: '18',
    stock: '-1',
    categoryId: 'staple',
    selectedMeals: ['dinner'],
    colorIndex: 'NaN'
  })
  assert.equal(badIndex.payload!.color, '#FFD23F')
})
