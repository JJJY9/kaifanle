import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  SKU_NOTE_MAX_LENGTH,
  buildSkuSpecs,
  computeSkuPrice,
  normalizeSkuAddons,
  normalizeSkuBasePrice,
  normalizeSkuNote,
  normalizeSpicyLevels
} from '../miniprogram/utils/sku'
import { countActiveCartLines } from '../miniprogram/store/cart'

test('normalizeSkuBasePrice 数值化并按分取整，非法值回落 0', () => {
  assert.equal(normalizeSkuBasePrice(18), 18)
  assert.equal(normalizeSkuBasePrice('12.5'), 12.5)
  assert.equal(normalizeSkuBasePrice(0.1 + 0.2), 0.3)
  assert.equal(normalizeSkuBasePrice('abc'), 0)
  assert.equal(normalizeSkuBasePrice(undefined), 0)
  assert.equal(normalizeSkuBasePrice(-3), 0)
  assert.equal(normalizeSkuBasePrice(Infinity), 0)
})

test('normalizeSpicyLevels 过滤非字符串与空白并去重', () => {
  assert.deepEqual(normalizeSpicyLevels(['不辣', '微辣', '不辣', '', ' 中辣 ']), [
    '不辣',
    '微辣',
    '中辣'
  ])
  assert.deepEqual(normalizeSpicyLevels(undefined), [])
  assert.deepEqual(normalizeSpicyLevels('不辣'), [])
  assert.deepEqual(normalizeSpicyLevels([1, null, '特辣']), ['特辣'])
})

test('normalizeSkuAddons 清洗加料：缺 id 兜底、重复 id 区分、价格数值化', () => {
  assert.deepEqual(normalizeSkuAddons(null), [])
  const addons = normalizeSkuAddons([
    null,
    { name: ' ', price: 2 },
    { id: 'a1', name: ' 加蛋 ', price: '2.5' },
    { name: '加面', price: 3 },
    { id: 'a1', name: '加饭', price: -1 },
    { id: 'a2', name: '加辣', price: 'abc' }
  ])
  assert.deepEqual(addons, [
    { id: 'a1', name: '加蛋', price: 2.5 },
    { id: 'addon-3', name: '加面', price: 3 },
    { id: 'a1-4', name: '加饭', price: 0 },
    { id: 'a2', name: '加辣', price: 0 }
  ])
})

test('computeSkuPrice 只计已勾选加料，按分取整并按数量封顶', () => {
  const addons = [
    { id: 'a1', name: '加蛋', price: 2.5 },
    { id: 'a2', name: '加面', price: 3 }
  ]
  let priced = computeSkuPrice(18, addons, {}, 1)
  assert.deepEqual(priced, { unitPrice: 18, totalPrice: 18 })

  priced = computeSkuPrice(18, addons, { a1: true }, 3)
  assert.deepEqual(priced, { unitPrice: 20.5, totalPrice: 61.5 })

  priced = computeSkuPrice(18, addons, { a1: true, a2: true }, 2)
  assert.deepEqual(priced, { unitPrice: 23.5, totalPrice: 47 })

  // 0.1 * 3 不应出现浮点尾数
  priced = computeSkuPrice(0.1, [], {}, 3)
  assert.deepEqual(priced, { unitPrice: 0.1, totalPrice: 0.3 })

  // 数量非法回落 1，超过上限按 20 计
  priced = computeSkuPrice(10, [], {}, NaN)
  assert.equal(priced.totalPrice, 10)
  priced = computeSkuPrice(10, [], {}, 99)
  assert.equal(priced.totalPrice, 200)

  // 字符串等非法基价数值化为 0 而不是 NaN
  priced = computeSkuPrice('abc' as any, addons, { a2: true }, 1)
  assert.deepEqual(priced, { unitPrice: 3, totalPrice: 3 })
})

test('buildSkuSpecs 辣度下标越界不产生 undefined，加料按勾选顺序输出', () => {
  const addons = [
    { id: 'a1', name: '加蛋', price: 2 },
    { id: 'a2', name: '加面', price: 3 }
  ]
  assert.deepEqual(
    buildSkuSpecs(['不辣', '微辣'], 1, addons, { a2: true, a1: true }),
    ['微辣', '加蛋', '加面']
  )
  assert.deepEqual(buildSkuSpecs(['不辣'], 5, [], {}), [])
  assert.deepEqual(buildSkuSpecs(['不辣'], NaN, [], {}), [])
  assert.deepEqual(buildSkuSpecs(['不辣'], -1, [], {}), [])
  assert.deepEqual(buildSkuSpecs([], 0, [], {}), [])
  assert.deepEqual(buildSkuSpecs(['', '微辣'], 1, [], {}), ['微辣'])
})

test('normalizeSkuNote 去首尾空白并截断到服务端上限', () => {
  assert.equal(SKU_NOTE_MAX_LENGTH, 50)
  assert.equal(normalizeSkuNote('  少放辣  '), '少放辣')
  assert.equal(normalizeSkuNote(undefined), '')
  assert.equal(normalizeSkuNote(null), '')
  const long = '辣'.repeat(80)
  assert.equal(normalizeSkuNote(long).length, 50)
  assert.equal(normalizeSkuNote('  ' + long + '  ').length, 50)
})

test('countActiveCartLines 不统计已过期日期的购物车行', () => {
  const lines: any[] = [
    { date: '2026-12-15', qty: 2 },
    { date: '2026-12-16', qty: 1 },
    { date: '2026-12-14', qty: 5 },
    { date: '2026-12-15', qty: '3' },
    { date: '2026-12-15', qty: -2 },
    { qty: 1 },
    null
  ]
  assert.equal(countActiveCartLines(lines, '2026-12-15'), 7)
  assert.equal(countActiveCartLines(lines, '2026-12-16'), 2)
  assert.equal(countActiveCartLines([{ date: '2026-12-14', qty: 5 }] as any, '2026-12-15'), 0)
  assert.equal(countActiveCartLines([] as any, '2026-12-15'), 0)
  assert.equal(countActiveCartLines(null as any, '2026-12-15'), 0)
})
