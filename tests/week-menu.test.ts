import { test } from 'node:test'
import assert from 'node:assert/strict'
import { pickMealDishes } from '../miniprogram/utils/week-menu'

function makeDish(id: string, overrides: any = {}) {
  return Object.assign(
    {
      id,
      name: id,
      price: 10,
      status: 'on',
      meals: ['lunch', 'dinner'],
      stock: -1
    },
    overrides
  )
}

test('pickMealDishes 过滤下架、缺失与不供应本餐次的菜，并保留传入顺序', () => {
  const dishMap: Record<string, any> = {
    d01: makeDish('d01'),
    d02: makeDish('d02', { status: 'off' }),
    d03: makeDish('d03', { meals: ['breakfast'] }),
    d04: makeDish('d04', { meals: ['lunch', 'dinner'] })
  }
  const result = pickMealDishes(['d04', 'd02', 'd01', 'd03', 'd99'], dishMap, 'dinner')
  assert.deepEqual(
    result.picked.map(dish => dish.id),
    ['d04', 'd01']
  )
  assert.equal(result.missing, 3)
})

test('pickMealDishes 空菜单与非法入参安全返回', () => {
  assert.deepEqual(pickMealDishes([], {}, 'lunch'), { picked: [], missing: 0 })
  assert.deepEqual(pickMealDishes(null as any, {}, 'lunch'), {
    picked: [],
    missing: 0
  })
  const dishMap: Record<string, any> = {
    d01: makeDish('d01', { meals: ['breakfast'] })
  }
  const result = pickMealDishes(['d01'], dishMap, 'lunch')
  assert.equal(result.picked.length, 0)
  assert.equal(result.missing, 1)
})

test('pickMealDishes 菜单里重复的 dishId 只展示一次且不重复计缺失', () => {
  const dishMap: Record<string, any> = {
    d01: makeDish('d01'),
    d02: makeDish('d02', { status: 'off' })
  }
  const result = pickMealDishes(
    ['d01', 'd01', 'd02', 'd02', 'd99'],
    dishMap,
    'lunch'
  )
  assert.deepEqual(
    result.picked.map(dish => dish.id),
    ['d01']
  )
  assert.equal(result.missing, 2)
})
