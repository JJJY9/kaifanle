import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ordersToCsv } from '../miniprogram/utils/orders-csv'

test('ordersToCsv 输出表头、映射状态并转义引号', () => {
  const order = {
    no: '20261118001',
    status: 'pending',
    meal: 'lunch',
    scheduledDate: '2026-11-18',
    createdAt: new Date(2026, 10, 18, 9, 5).getTime(),
    items: [{ name: '红烧"肉"', qty: 2 }],
    amount: 27.5,
    rating: 3,
    feedback: '好吃',
    ownerReply: '',
    note: '',
    address: '1 号楼',
  } as any
  const csv = ordersToCsv([order])
  assert.equal(csv.charCodeAt(0), 0xfeff)
  const lines = csv.slice(1).split('\n')
  assert.equal(lines.length, 2)
  assert.ok(lines[0].startsWith('"订单号","状态","餐次"'))
  assert.ok(lines[1].includes('"待接单"'))
  assert.ok(lines[1].includes('"午餐"'))
  assert.ok(lines[1].includes('红烧""肉""×2'))
  assert.ok(lines[1].includes('"2026-11-18 09:05"'))
  assert.ok(lines[1].includes('"好吃"'))
})
