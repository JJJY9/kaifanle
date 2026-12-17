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

test('ordersToCsv 顾客可控文本以公式前缀开头时加单引号且数字金额不受影响', () => {
  const order = {
    no: '20261118002',
    status: 'done',
    meal: 'lunch',
    scheduledDate: '2026-11-18',
    createdAt: new Date(2026, 10, 18, 12, 0).getTime(),
    items: [{ name: '=1+1', qty: 1 }, null],
    amount: 27.5,
    rating: 0,
    feedback: '@SUM(A1:A9)',
    ownerReply: '-2+3',
    note: ' =HYPERLINK("http://evil")',
    address: '\t+1',
  } as any
  const csv = ordersToCsv([order])
  const line = csv.slice(1).split('\n')[1]
  assert.ok(line.includes('"\'=1+1×1"'))
  assert.ok(line.includes('"\'@SUM(A1:A9)"'))
  assert.ok(line.includes('"\'-2+3"'))
  assert.ok(line.includes('"\' =HYPERLINK(""http://evil"")"'))
  assert.ok(line.includes('"\'\t+1"'))
  assert.ok(line.includes('"27.5"'))
  assert.ok(!line.includes('"27.5"\'') && !line.includes('\'27.5'))
})
