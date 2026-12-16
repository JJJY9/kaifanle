import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  buildRecipeGroups,
  filterRecipeGroups
} from '../miniprogram/utils/recipe-list-view'

const categories: any[] = [
  { id: 'staple', name: '主食', color: '#FFD23F' },
  { id: 'soup', name: '汤羹', color: '#2FBF71' },
  { id: 'empty', name: '空分类', color: '#999999' }
]

const dishes: any[] = [
  {
    id: 'd1',
    name: '蛋炒饭',
    desc: '快手',
    categoryId: 'staple',
    recipe: ' 打散米饭 \n 炒蛋 \n\n 合炒 ',
    ingredients: ['米饭', '鸡蛋'],
    price: 10
  },
  {
    id: 'd2',
    name: '紫菜汤',
    desc: '热汤',
    categoryId: 'soup',
    recipe: '水开下紫菜',
    ingredients: ['紫菜'],
    price: 5
  },
  {
    id: 'd3',
    name: '没有做法的菜',
    desc: '',
    categoryId: 'staple',
    recipe: '   \n ',
    price: 8
  }
]

test('buildRecipeGroups：只收带做法的菜，统计步骤并按分类分组', () => {
  const { groups, total } = buildRecipeGroups(categories, dishes, id => id === 'd1')
  assert.equal(total, 2)
  assert.deepEqual(
    groups.map(group => group.id),
    ['staple', 'soup']
  )
  const fried = groups[0].dishes[0]
  assert.equal(fried.id, 'd1')
  assert.equal(fried.stepsCount, 3)
  assert.equal(fried.firstStep, '打散米饭')
  assert.equal(fried.favorite, true)
  assert.equal(groups[1].dishes[0].favorite, false)
})

test('buildRecipeGroups：分类不存在或缺失的菜归入「其他」，不再被静默丢掉', () => {
  const extra = dishes.concat([
    { id: 'd4', name: '老菜', categoryId: 'deleted-cat', recipe: '随便炒' },
    { id: 'd5', name: '无分类', recipe: '随便煮' }
  ])
  const { groups, total } = buildRecipeGroups(categories, extra, () => false)
  assert.equal(total, 4)
  const other = groups[groups.length - 1]
  assert.equal(other.id, 'other')
  assert.equal(other.name, '其他')
  assert.deepEqual(
    other.dishes.map(dish => dish.id),
    ['d4', 'd5']
  )
})

test('buildRecipeGroups：真实分类占用 other 时不撞 key', () => {
  const cats = [{ id: 'other', name: '其他菜', color: '#111111' }]
  const list = [
    { id: 'a', name: 'A', categoryId: 'other', recipe: '一步' },
    { id: 'b', name: 'B', categoryId: 'gone', recipe: '一步' }
  ]
  const { groups } = buildRecipeGroups(cats as any, list as any, () => false)
  assert.equal(groups.length, 2)
  assert.notEqual(groups[0].id, groups[1].id)
  assert.equal(groups[0].name, '其他菜')
  assert.equal(groups[1].name, '其他')
})

test('buildRecipeGroups：畸形输入不抛错', () => {
  const result = buildRecipeGroups(null as any, null as any, () => false)
  assert.deepEqual(result, { groups: [], total: 0 })
  const bad = buildRecipeGroups(
    [{ id: 'staple', name: '主食', color: '#fff' }, { id: 'staple', name: '重复' }] as any,
    [{ id: 'x', categoryId: 'staple', recipe: '一', ingredients: '不是数组' }] as any,
    () => false
  )
  assert.equal(bad.groups.length, 1)
  assert.equal(bad.groups[0].name, '主食')
})

test('filterRecipeGroups：关键词匹配菜名/简介/做法/食材（不区分大小写）与只看收藏', () => {
  const { groups } = buildRecipeGroups(categories, dishes, id => id === 'd2')
  const byName = filterRecipeGroups(groups, '蛋炒', false)
  assert.deepEqual(byName.map(group => group.id), ['staple'])
  const byIngredient = filterRecipeGroups(groups, '紫菜', false)
  assert.deepEqual(byIngredient.map(group => group.id), ['soup'])
  const favOnly = filterRecipeGroups(groups, '', true)
  const favIds: string[] = []
  favOnly.forEach(group => group.dishes.forEach(dish => favIds.push(dish.id)))
  assert.deepEqual(favIds, ['d2'])
  assert.deepEqual(filterRecipeGroups(groups, '不存在', false), [])
  assert.deepEqual(filterRecipeGroups(null as any, '', false), [])
  // 不改原对象
  assert.equal(groups.length, 2)
  assert.equal(filterRecipeGroups([groups[0]], '蛋炒', false)[0].dishes.length, 1)
})
