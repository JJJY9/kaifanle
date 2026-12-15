import { test } from 'node:test'
import assert from 'node:assert/strict'
import { toDishCardView, toDishCardViews } from '../miniprogram/utils/dish-view'

const fullDish: any = {
  id: 'd01',
  name: '番茄牛腩饭',
  desc: '酸甜开胃',
  price: 26,
  cost: 9,
  categoryId: 'staple',
  tags: ['招牌', '下饭'],
  spicyLevels: ['不辣', '微辣'],
  addons: [{ id: 'egg', name: '加蛋', price: 2 }],
  status: 'on',
  color: '#FFD23F',
  meals: ['lunch'],
  stock: 5,
  isRecommended: true,
  image: 'cloud://x.jpg',
  cartoon: '',
  emoji: '🍅',
  char: '番',
  recipe: '牛腩切块焯水\n番茄炒出汁',
  ingredients: ['牛腩', '番茄'],
  allergens: ['花生'],
  priceHistory: [{ from: 24, to: 26, at: 1 }],
  lastEatenText: '昨天吃过'
}

test('toDishCardView: 空值返回 null', () => {
  assert.equal(toDishCardView(null, true), null)
  assert.equal(toDishCardView(undefined, true), null)
})

test('toDishCardView: 只保留卡片渲染字段并剥离大字段', () => {
  const view: any = toDishCardView(fullDish, true)
  assert.ok(view)
  assert.equal(view.id, 'd01')
  assert.equal(view.name, '番茄牛腩饭')
  assert.equal(view.desc, '酸甜开胃')
  assert.equal(view.price, 26)
  assert.equal(view.color, '#FFD23F')
  assert.equal(view.image, 'cloud://x.jpg')
  assert.equal(view.emoji, '🍅')
  assert.equal(view.char, '番')
  assert.equal(view.status, 'on')
  assert.equal(view.stock, 5)
  assert.equal(view.categoryId, 'staple')
  assert.equal(view.hasRecipe, true)
  assert.equal(view.lastEatenText, '昨天吃过')
  assert.equal(view.favorite, true)
  assert.deepEqual(view.tags, ['招牌', '下饭'])
  assert.deepEqual(view.spicyLevels, ['不辣', '微辣'])
  for (const key of [
    'recipe',
    'ingredients',
    'allergens',
    'addons',
    'priceHistory',
    'cost',
    'meals',
    'isRecommended'
  ]) {
    assert.equal(key in view, false, `不应包含 ${key}`)
  }
  // 不修改原始菜品
  assert.equal(fullDish.recipe, '牛腩切块焯水\n番茄炒出汁')
})

test('toDishCardView: 字段缺失时兜底', () => {
  const view: any = toDishCardView(
    { id: 'x', name: '白饭', price: 2 } as any,
    false
  )
  assert.ok(view)
  assert.deepEqual(view.tags, [])
  assert.deepEqual(view.spicyLevels, [])
  assert.equal(view.hasRecipe, false)
  assert.equal(view.status, 'on')
  assert.equal(view.favorite, false)
  assert.equal(view.image, '')
  assert.equal(view.lastEatenText, '')
  assert.equal(view.stock, undefined)
  assert.equal('recipe' in view, false)
})

test('toDishCardView: 数组字段复制而非共享引用', () => {
  const view: any = toDishCardView(fullDish, false)
  view.tags.push('新标签')
  view.spicyLevels.push('特辣')
  assert.equal(fullDish.tags.length, 2)
  assert.equal(fullDish.spicyLevels.length, 2)
})

test('toDishCardViews: 过滤空条目并应用收藏状态', () => {
  const list: any[] = [
    fullDish,
    null,
    { ...fullDish, id: 'd02', name: '紫菜蛋汤', recipe: '' }
  ]
  const views = toDishCardViews(list, id => id === 'd01')
  assert.equal(views.length, 2)
  assert.equal(views[0].id, 'd01')
  assert.equal(views[0].favorite, true)
  assert.equal(views[1].id, 'd02')
  assert.equal(views[1].favorite, false)
  assert.equal(views[1].hasRecipe, false)
})
