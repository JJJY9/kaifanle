import { test } from 'node:test'
import assert from 'node:assert/strict'
import { orderAllergenText, orderReceiptLines, receiptText } from '../miniprogram/utils/receipt'

test('orderReceiptLines：单行小计按分四舍五入，避免浮点尾数', () => {
  const lines = orderReceiptLines({
    items: [
      { dishId: 'd01', name: '番茄牛腩饭', price: 12.1, qty: 3, specs: [] }
    ]
  })
  assert.equal(lines.length, 1)
  assert.equal(lines[0].lineTotal, 36.3)
})

test('orderReceiptLines：老订单缺 specs / allergens 也不报错', () => {
  const lines = orderReceiptLines({
    items: [{ dishId: '', name: '旧菜', price: 8, qty: 2 }]
  })
  assert.equal(lines[0].specText, '')
  assert.equal(lines[0].allergenText, '')
  assert.equal(lines[0].note, '')
  assert.equal(lines[0].lineTotal, 16)
})

test('receiptText：包含订单号、菜品、合计与评价回复', () => {
  const order = {
    no: '042',
    dateText: '今天',
    mealText: '午餐',
    mode: '在家吃',
    expectedTime: '12:00',
    amount: 36.3,
    note: '少放辣',
    address: '3 号楼',
    rating: 3,
    feedback: '好吃',
    ownerReply: '谢谢喜欢'
  }
  const lines = orderReceiptLines({
    items: [{ dishId: 'd01', name: '番茄牛腩饭', price: 12.1, qty: 3, specs: ['大份'] }]
  })
  const text = receiptText(order, lines)
  assert.ok(text.indexOf('【张饱饭堂】#042') === 0)
  assert.ok(text.indexOf('番茄牛腩饭 ×3  ¥36.3') > -1)
  assert.ok(text.indexOf('规格：大份') > -1)
  assert.ok(text.indexOf('合计 ¥36.3 · 共 3 份') > -1)
  assert.ok(text.indexOf('掌勺人：谢谢喜欢') > -1)
})

test('orderReceiptLines：畸形订单条目（非数组 items / null 条目 / 坏数量）不抛错', () => {
  assert.deepEqual(orderReceiptLines({}), [])
  assert.deepEqual(orderReceiptLines({ items: 'oops' }), [])
  assert.deepEqual(orderReceiptLines(null), [])
  const lines = orderReceiptLines({
    items: [
      null,
      { dishId: 'd01', name: '旧菜', price: 'abc', qty: 2, specs: '微辣', allergens: [null, '花生', ''] },
      { name: '坏数量', price: 5, qty: 'abc' }
    ]
  })
  assert.equal(lines.length, 2)
  assert.equal(lines[0].name, '旧菜')
  assert.equal(lines[0].qty, 2)
  assert.equal(lines[0].lineTotal, 0)
  assert.equal(lines[0].specText, '微辣')
  assert.equal(lines[0].allergenText, '花生')
  assert.equal(lines[1].qty, 0)
  assert.equal(lines[1].lineTotal, 0)
})

test('orderAllergenText：跨菜去重并保持出现顺序', () => {
  const text = orderAllergenText([
    { allergens: ['花生', '牛奶'] },
    { allergens: [' 花生 ', '鸡蛋'] },
    { allergens: [] }
  ])
  assert.equal(text, '含：花生、牛奶、鸡蛋')
})

test('orderAllergenText：空订单/缺过敏原返回空串', () => {
  assert.equal(orderAllergenText([]), '')
  assert.equal(orderAllergenText(null), '')
  assert.equal(orderAllergenText([{ name: '旧菜' }]), '')
  assert.equal(orderAllergenText([{ allergens: ['', '  '] }]), '')
})

test('orderAllergenText：畸形条目（非数组过敏原/空条目）不抛错', () => {
  const text = orderAllergenText([
    null,
    { allergens: '花生' },
    { allergens: [null, undefined, '芝麻', 0] }
  ])
  assert.equal(text, '含：芝麻')
})
