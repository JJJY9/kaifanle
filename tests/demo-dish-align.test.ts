import { test } from 'node:test'
import assert from 'node:assert/strict'

declare const require: any

const storage: Record<string, any> = {}
;(globalThis as any).wx = {
  getStorageSync(key: string) {
    return Object.prototype.hasOwnProperty.call(storage, key)
      ? storage[key]
      : ''
  },
  setStorageSync(key: string, value: any) {
    storage[key] = value
  },
  removeStorageSync(key: string) {
    delete storage[key]
  }
}

function freshDemo(): any {
  delete require.cache[require.resolve('../miniprogram/services/demo')]
  return require('../miniprogram/services/demo')
}

async function expectError(fn: () => Promise<any>, pattern: RegExp) {
  let caught: any = null
  try {
    await fn()
  } catch (e) {
    caught = e
  }
  assert.equal(Boolean(caught), true, '应该抛错')
  assert.equal(pattern.test(String((caught && caught.message) || '')), true)
}

function dishPayload(overrides: Record<string, any> = {}): any {
  return {
    name: '口径菜',
    desc: '',
    price: 12,
    categoryId: 'staple',
    tags: [],
    spicyLevels: [],
    addons: [],
    color: '#FFD23F',
    meals: ['lunch'],
    status: 'on',
    stock: 5,
    isRecommended: false,
    ...overrides
  }
}

test('demo saveDish：新建字段清洗与云函数同口径', async () => {
  const demo = freshDemo()
  const created = await demo.saveDish(
    dishPayload({
      desc: '  一句话介绍  ' + '长'.repeat(60),
      tags: ['  辣 ', '', '一二三四五六七八九', 'a', 'b', 'c', 'd', 'e'],
      spicyLevels: ['微辣', '中辣', '特辣', '变态辣', '魔鬼辣', '额外'],
      ingredients: 'not-an-array' as any,
      allergens: [null, ' 花生 ', '一'.repeat(20), '2', '3', '4', '5', '6'],
      addons: Array.from({ length: 12 }, (_, i) => ({
        id: i === 0 ? '' : `x${i}`,
        name: i === 1 ? '   ' : `  加料${'一'.repeat(12)}${i}  `,
        price: i === 0 ? -5 : i === 2 ? 5000 : i === 3 ? 'abc' : 3
      })),
      status: 'weird' as any,
      color: 'red' as any,
      stock: '6' as any,
      meals: ['lunch', 'lunch']
    })
  )
  assert.equal(created.desc.length, 40)
  assert.equal(created.desc.startsWith('一句话介绍'), true)
  assert.deepEqual(created.tags, ['辣', '一二三四五六七八', 'a', 'b', 'c'])
  assert.deepEqual(created.spicyLevels, ['微辣', '中辣', '特辣', '变态辣', '魔鬼辣'])
  assert.deepEqual(created.ingredients, [])
  assert.deepEqual(created.allergens, ['花生', '一'.repeat(10), '2', '3', '4', '5'])
  // 空名加料被丢弃；缺省 id 回填，价格夹在 0-999
  assert.equal(created.addons.length, 9)
  assert.equal(created.addons[0].id, 'a1')
  assert.equal(created.addons[0].price, 0)
  assert.equal(created.addons[0].name.length, 10)
  assert.equal(created.addons[1].id, 'x2')
  assert.equal(created.addons[1].price, 999)
  assert.equal(created.addons[2].id, 'x3')
  assert.equal(created.addons[2].price, 0)
  assert.equal(created.addons[3].price, 3)
  assert.equal(created.status, 'on')
  assert.equal(created.color, '#FFD23F')
  assert.equal(created.stock, 6)
  assert.deepEqual(created.meals, ['lunch'])

  const weird = await demo.saveDish(
    dishPayload({
      name: '怪库存菜',
      stock: 'abc' as any,
      addons: [{ name: '辣椒', price: 2 }, null] as any
    })
  )
  assert.equal(weird.stock, -1)
  assert.equal(weird.addons.length, 1)
  assert.equal(weird.addons[0].id, 'a1')
  assert.equal(weird.addons[0].name, '辣椒')

  const floatStock = await demo.saveDish(
    dishPayload({ name: '小数库存菜', stock: 3.7 as any })
  )
  assert.equal(floatStock.stock, 3)
  const tooBig = await demo.saveDish(
    dishPayload({ name: '超大库存菜', stock: 100000 })
  )
  assert.equal(tooBig.stock, -1)
  await expectError(
    () => demo.saveDish(dishPayload({ name: '   ' })),
    /菜品名称需要 1-20 个字/
  )
})

test('demo saveDish：编辑不传 image/recipe 保留原值，传空串清空并截断', async () => {
  const demo = freshDemo()
  const seed = await demo.getDish('d01')
  assert.ok(seed && seed.recipe)

  const withImage = await demo.saveDish({
    ...seed,
    image: '  cloud://img-1  ',
    recipe: '  第一步  '
  } as any)
  assert.equal(withImage.image, 'cloud://img-1')
  assert.equal(withImage.recipe, '第一步')

  // 补库存这类局部编辑不带 image/recipe，不能把图与做法冲掉
  const restockPayload: any = { ...seed, stock: 10, stockBase: -1 }
  delete restockPayload.image
  delete restockPayload.recipe
  const kept = await demo.saveDish(restockPayload)
  assert.equal(kept.image, 'cloud://img-1')
  assert.equal(kept.recipe, '第一步')
  assert.equal(kept.stock, 10)

  const cleared = await demo.saveDish({
    ...seed,
    image: '',
    recipe: '   '
  } as any)
  assert.equal(cleared.image, '')
  assert.equal(cleared.recipe, '')

  const long = await demo.saveDish({
    ...seed,
    image: 'h'.repeat(400),
    recipe: 'r'.repeat(1300)
  } as any)
  assert.equal(long.image.length, 300)
  assert.equal(long.recipe.length, 1200)
})

test('demo saveDish：编辑价格受 priceBase 约束，非法基线不覆盖', async () => {
  const demo = freshDemo()
  const seed = await demo.getDish('d02')
  const basePrice = seed.price

  const stale = await demo.saveDish({
    ...seed,
    price: 99,
    priceBase: basePrice + 1
  } as any)
  assert.equal(stale.price, basePrice)

  const outOfRangeBase = await demo.saveDish({
    ...seed,
    price: 99,
    priceBase: 1000
  } as any)
  assert.equal(outOfRangeBase.price, basePrice)

  const applied = await demo.saveDish({
    ...seed,
    price: 99,
    priceBase: basePrice
  } as any)
  assert.equal(applied.price, 99)
  assert.equal(applied.priceHistory[applied.priceHistory.length - 1].to, 99)

  await expectError(
    () => demo.saveDish({ priceOnly: true, price: 99, priceBase: 1000 } as any),
    /缺少菜品 ID/
  )
  await expectError(
    () =>
      demo.saveDish({
        priceOnly: true,
        id: 'd02',
        price: 88,
        priceBase: 1000
      } as any),
    /价格基线不正确/
  )
})

test('demo saveDish：编辑状态同步落盘覆盖，重载后仍生效', async () => {
  const demo = freshDemo()
  const seed = await demo.getDish('d05')
  assert.equal(seed.status, 'on')
  await demo.saveDish({ ...seed, status: 'soldout', stockBase: seed.stock } as any)
  const overrides = JSON.parse(storage['kfl_dish_status_v1'] || '{}')
  assert.equal(overrides['d05'], 'soldout')
  const reloaded = freshDemo()
  const dish = await reloaded.getDish('d05')
  assert.equal(dish.status, 'soldout')
})

test('demo toggleDishStatus / deleteDish / moveDish：缺 ID 与缺菜品报错对齐云函数', async () => {
  const demo = freshDemo()
  await expectError(() => demo.toggleDishStatus(''), /缺少菜品 ID/)
  await expectError(() => demo.toggleDishStatus('no-such-dish'), /菜品不存在/)
  await expectError(() => demo.deleteDish(''), /缺少菜品 ID/)
  await expectError(() => demo.deleteDish('no-such-dish'), /菜品不存在/)
  await expectError(() => demo.moveDish('', 'up'), /缺少菜品 ID/)
  await expectError(() => demo.moveDish('no-such-dish', 'up'), /菜品不存在/)
  const toggled = await demo.toggleDishStatus('d04')
  assert.equal(toggled.status, 'soldout')
  const back = await demo.toggleDishStatus('d04')
  assert.equal(back.status, 'on')
  const created = await demo.saveDish(dishPayload({ name: '待删除菜' }))
  const removed = await demo.deleteDish(created.id)
  assert.equal(removed.id, created.id)
})

test('demo batchUpdateDishCategory：参数校验与去重截断对齐云函数', async () => {
  const demo = freshDemo()
  const categories = await demo.getCategories()
  const target = categories[1].id
  await expectError(
    () => demo.batchUpdateDishCategory(['d01'], ''),
    /缺少分类/
  )
  await expectError(
    () => demo.batchUpdateDishCategory(['d01'], 'no-such-category'),
    /分类不存在/
  )
  await expectError(() => demo.batchUpdateDishCategory([], target), /没有要移动的菜品/)
  await expectError(
    () => demo.batchUpdateDishCategory('bad' as any, target),
    /没有要移动的菜品/
  )
  const dishes = await demo.getDishes()
  const movable = dishes.find((dish: any) => dish.categoryId !== target)
  assert.ok(movable)
  const result = await demo.batchUpdateDishCategory(
    [movable.id, movable.id, '', null as any],
    target
  )
  assert.equal(result.categoryId, target)
  assert.equal(result.updated, 1)
  const after = await demo.getDish(movable.id)
  assert.equal(after.categoryId, target)
  // 已在目标分类的菜再次提交不算更新
  const again = await demo.batchUpdateDishCategory([movable.id], target)
  assert.equal(again.updated, 0)
})
