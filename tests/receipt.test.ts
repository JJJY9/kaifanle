import { test } from 'node:test'
import assert from 'node:assert/strict'
import { orderReceiptLines, receiptText } from '../miniprogram/utils/receipt'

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
