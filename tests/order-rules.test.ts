import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  MAX_LINE_QTY,
  MAX_ORDER_LINES,
  addBlockedReason,
  clampLineQty
} from '../miniprogram/utils/order-rules'

function makeDish(overrides: any = {}) {
  return Object.assign(
    {
      id: 'd01',
      name: '番茄牛腩饭',
      price: 18,
      categoryId: 'staple',
      status: 'on',
      meals: ['lunch', 'dinner'],
      stock: -1
    },
    overrides
  )
}

test('clampLineQty 取整并限制在 1~20', () => {
  assert.equal(MAX_LINE_QTY, 20)
  assert.equal(MAX_ORDER_LINES, 20)
  assert.equal(clampLineQty(0), 1)
  assert.equal(clampLineQty(-3), 1)
  assert.equal(clampLineQty(undefined), 1)
  assert.equal(clampLineQty(NaN), 1)
  assert.equal(clampLineQty(5.9), 5)
  assert.equal(clampLineQty('12'), 12)
  assert.equal(clampLineQty(20), 20)
  assert.equal(clampLineQty(21), 20)
  assert.equal(clampLineQty(1000), 20)
})

test('addBlockedReason：下架/售罄/不存在直接拦截', () => {
  const dish = makeDish()
  const slot = 'lunch|2026-12-15'
  assert.equal(addBlockedReason(null, [dish], slot, slot), '这道菜不存在')
  assert.equal(
    addBlockedReason(makeDish({ status: 'off' }), [dish], slot, slot),
    '这道菜已经下架'
  )
  assert.equal(
    addBlockedReason(makeDish({ status: 'soldout' }), [dish], slot, slot),
    '今天卖完啦'
  )
  assert.equal(
    addBlockedReason(makeDish({ stock: 0 }), [dish], slot, slot),
    '今天卖完啦'
  )
})

test('addBlockedReason：菜单刷新中或旧筛选结果里的菜拦截', () => {
  const dish = makeDish()
  // 切餐次/日期后菜单还没加载完，_loadedSlot 仍是旧槽位
  assert.equal(
    addBlockedReason(dish, [dish], 'breakfast|2026-12-15', 'lunch|2026-12-15'),
    '菜单更新中，稍等一下'
  )
  assert.equal(
    addBlockedReason(dish, [dish], '', 'lunch|2026-12-15'),
    '菜单更新中，稍等一下'
  )
  // 槽位已加载但菜品不在当前餐次/日期菜单里
  assert.equal(
    addBlockedReason(dish, [], 'lunch|2026-12-15', 'lunch|2026-12-15'),
    '这一餐暂时不供应这道菜'
  )
  // 列表刷新后这道菜已售罄
  const sold = makeDish({ status: 'soldout' })
  assert.equal(
    addBlockedReason(dish, [sold], 'lunch|2026-12-15', 'lunch|2026-12-15'),
    '今天卖完啦'
  )
  // 正常可加购
  assert.equal(
    addBlockedReason(dish, [dish], 'lunch|2026-12-15', 'lunch|2026-12-15'),
    ''
  )
  assert.equal(
    addBlockedReason(
      makeDish({ status: 'soldout', stock: -1 }),
      [dish],
      'lunch|2026-12-15',
      'lunch|2026-12-15'
    ),
    '今天卖完啦'
  )
})
