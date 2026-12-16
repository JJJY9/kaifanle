import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  MAX_LINE_QTY,
  MAX_ORDER_LINES,
  addBlockedReason,
  clampLineQty,
  recipeMenuBlockedReason,
  recipeOrderTarget,
  resolveExpectedTime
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

test('resolveExpectedTime：非今天保持原选择，空值回退尽快', () => {
  assert.equal(
    resolveExpectedTime('2026-12-16', '2026-12-15', '07:30', 12 * 60),
    '07:30'
  )
  assert.equal(resolveExpectedTime('2026-12-15', '2026-12-15', '', 600), '尽快')
  assert.equal(
    resolveExpectedTime('2026-12-15', '2026-12-15', '尽快', 600),
    '尽快'
  )
})

test('resolveExpectedTime：今天的单所选时刻已到点/过点回退尽快', () => {
  // 08:00 选 08:00 已到点
  assert.equal(
    resolveExpectedTime('2026-12-15', '2026-12-15', '08:00', 8 * 60),
    '尽快'
  )
  assert.equal(
    resolveExpectedTime('2026-12-15', '2026-12-15', '07:30', 8 * 60 + 5),
    '尽快'
  )
  // 还没到点保留
  assert.equal(
    resolveExpectedTime('2026-12-15', '2026-12-15', '08:30', 8 * 60),
    '08:30'
  )
  // 午夜边界 00:00 视为已到点
  assert.equal(
    resolveExpectedTime('2026-12-15', '2026-12-15', '00:00', 0),
    '尽快'
  )
  // 非时间格式原样返回
  assert.equal(
    resolveExpectedTime('2026-12-15', '2026-12-15', '看心情', 600),
    '看心情'
  )
})

test('recipeMenuBlockedReason：未排菜单放行，暂停接单或不在菜单里拦截', () => {
  assert.equal(recipeMenuBlockedReason('d01', null), '')
  assert.equal(recipeMenuBlockedReason('d01', undefined), '')
  assert.equal(
    recipeMenuBlockedReason('d01', { exists: false, open: false }),
    ''
  )
  assert.equal(
    recipeMenuBlockedReason('d01', {
      exists: true,
      open: true,
      dishIds: ['d01', 'd02']
    }),
    ''
  )
  assert.equal(
    recipeMenuBlockedReason('d01', {
      exists: true,
      open: true,
      dishIds: ['d02']
    }),
    '这道菜不在这一餐的菜单里'
  )
  assert.equal(
    recipeMenuBlockedReason('d01', {
      exists: true,
      open: false,
      dishIds: ['d01']
    }),
    '这一餐暂停接单'
  )
  // dishIds 畸形时按空列表处理，不放行
  assert.equal(
    recipeMenuBlockedReason('d01', {
      exists: true,
      open: true,
      dishIds: 'd01' as any
    }),
    '这道菜不在这一餐的菜单里'
  )
  assert.equal(
    recipeMenuBlockedReason('', { exists: true, open: false }),
    '这一餐暂停接单'
  )
})

test('recipeOrderTarget：日期夹取到今起 7 天并生成目标文案', () => {
  const today = '2026-12-16'
  assert.deepEqual(recipeOrderTarget('', 'lunch', today), {
    date: today,
    text: '午餐'
  })
  assert.deepEqual(recipeOrderTarget(today, 'dinner', today), {
    date: today,
    text: '晚餐'
  })
  assert.deepEqual(recipeOrderTarget('2026-12-17', 'dinner', today), {
    date: '2026-12-17',
    text: '明天晚餐'
  })
  assert.deepEqual(recipeOrderTarget('2026-12-18', 'breakfast', today), {
    date: '2026-12-18',
    text: '后天早餐'
  })
  assert.deepEqual(recipeOrderTarget('2026-12-21', 'lunch', today), {
    date: '2026-12-21',
    text: '12月21日午餐'
  })
  // 跨天（昨天）/ 超窗 / 非法格式都回落到今天
  for (const bad of ['2026-12-15', '2026-12-24', '2026-12-1x', 'abc']) {
    assert.deepEqual(recipeOrderTarget(bad, 'lunch', today), {
      date: today,
      text: '午餐'
    })
  }
  // 未知餐次文案兜底午餐
  assert.equal(recipeOrderTarget(today, 'supper', today).text, '午餐')
})
