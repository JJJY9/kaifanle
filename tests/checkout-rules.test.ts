import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  appendNotePreset,
  validateSlotLines
} from '../miniprogram/utils/checkout-rules'

function makeDish(overrides: any = {}) {
  return Object.assign(
    {
      id: 'd01',
      name: '番茄牛腩饭',
      price: 18,
      status: 'on',
      meals: ['lunch', 'dinner'],
      stock: -1
    },
    overrides
  )
}

test('validateSlotLines：正常菜品不标记失效', () => {
  const dishMap = { d01: makeDish() }
  const menu = { exists: true, open: true, dishIds: ['d01'] }
  const invalid = validateSlotLines(
    [{ key: 'k1', dishId: 'd01', qty: 2 }],
    dishMap,
    menu,
    'lunch'
  )
  assert.deepEqual(invalid, {})
})

test('validateSlotLines：限库存按最新数量判定，减到库存内即恢复', () => {
  const dishMap = { d01: makeDish({ stock: 2 }) }
  const menu = { exists: true, open: true, dishIds: ['d01'] }
  const over = validateSlotLines(
    [{ key: 'k1', dishId: 'd01', qty: 3 }],
    dishMap,
    menu,
    'lunch'
  )
  assert.equal(over.k1, '只剩 2 份')
  const fit = validateSlotLines(
    [{ key: 'k1', dishId: 'd01', qty: 2 }],
    dishMap,
    menu,
    'lunch'
  )
  assert.deepEqual(fit, {})
  // stock 0 / soldout / 下架 / 缺失不因数量变化解除
  const soldout = validateSlotLines(
    [{ key: 'k1', dishId: 'd01', qty: 1 }, { key: 'k2', dishId: 'gone', qty: 1 }],
    { d01: makeDish({ stock: 0 }) },
    menu,
    'lunch'
  )
  assert.equal(soldout.k1, '这一餐卖完了')
  assert.equal(soldout.k2, '这道菜已经下架')
})

test('validateSlotLines：暂停接单优先于其它原因', () => {
  const dishMap = { d01: makeDish({ status: 'off' }) }
  const menu = { exists: true, open: false, dishIds: [] }
  const invalid = validateSlotLines(
    [{ key: 'k1', dishId: 'd01', qty: 1 }],
    dishMap,
    menu,
    'lunch'
  )
  assert.equal(invalid.k1, '这一餐暂停接单')
})

test('validateSlotLines：餐次不供应与不在菜单里', () => {
  const dishMap = {
    d01: makeDish({ meals: ['breakfast'] }),
    d02: makeDish({ id: 'd02' })
  }
  const menu = { exists: true, open: true, dishIds: ['d01'] }
  const invalid = validateSlotLines(
    [
      { key: 'k1', dishId: 'd01', qty: 1 },
      { key: 'k2', dishId: 'd02', qty: 1 }
    ],
    dishMap,
    menu,
    'lunch'
  )
  assert.equal(invalid.k1, '这一餐不供应')
  assert.equal(invalid.k2, '不在这一餐的菜单里')
  // 未排菜单（exists=false）不按菜单过滤；dishIds 畸形也不崩
  const noMenu = validateSlotLines(
    [{ key: 'k2', dishId: 'd02', qty: 1 }],
    dishMap,
    { exists: false, dishIds: undefined as any },
    'lunch'
  )
  assert.deepEqual(noMenu, {})
  const badMenu = validateSlotLines(
    [{ key: 'k2', dishId: 'd02', qty: 1 }],
    dishMap,
    { exists: true, open: true, dishIds: 'oops' as any },
    'lunch'
  )
  assert.equal(badMenu.k2, '不在这一餐的菜单里')
})

test('appendNotePreset：追加去重、合并超长时不截半短语', () => {
  assert.deepEqual(appendNotePreset('', '少放辣', 100), {
    note: '少放辣',
    full: false
  })
  assert.deepEqual(appendNotePreset('少放辣', '少放辣', 100), {
    note: '少放辣',
    full: false
  })
  assert.deepEqual(appendNotePreset('多加点饭 ', '少放辣', 100), {
    note: '多加点饭，少放辣',
    full: false
  })
  // 97 + 1(逗号) + 3 = 101 > 100：原样保留并标记已满，不能切成「少放」
  const near = '字'.repeat(97)
  assert.deepEqual(appendNotePreset(near, '少放辣', 100), {
    note: near,
    full: true
  })
  // 正好 100 字可以追加
  const exact = '字'.repeat(96)
  const added = appendNotePreset(exact, '少放辣', 100)
  assert.equal(added.full, false)
  assert.equal(added.note.length, 100)
})
