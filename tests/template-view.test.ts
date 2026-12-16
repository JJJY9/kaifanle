import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  buildFilterCategories,
  buildTemplateSummary,
  buildTemplateView,
  filterTemplateItems,
  normalizeTemplateCategories,
  parseTemplateSearchHistory,
  pushTemplateSearchHistory,
  removeTemplateSearchHistory,
  resolveActiveCategory,
  templateToDishInput
} from '../miniprogram/utils/template-view'
import { DISH_TEMPLATES } from '../miniprogram/utils/dish-templates'
import { DISH_BANK } from '../miniprogram/utils/dish-bank'

const CATEGORIES = [
  { id: 'staple', name: '主食' },
  { id: 'stirfry', name: '小炒' },
  { id: 'soup', name: '汤羹' }
]

function makeTemplate(overrides: any = {}) {
  return Object.assign(
    {
      name: '蛋炒饭',
      desc: '粒粒分明',
      price: 10,
      categoryId: 'staple',
      tags: ['快手'],
      spicyLevels: [],
      addons: [],
      color: '#FFD23F',
      meals: ['lunch', 'dinner'],
      status: 'on',
      stock: -1,
      isRecommended: false,
      recipe: '隔夜饭打散\n鸡蛋炒散'
    },
    overrides
  )
}

test('buildTemplateView：映射分类/餐次、按去空白菜名判已添加、标记缺分类', () => {
  const templates = [
    makeTemplate({ name: '蛋炒饭' }),
    makeTemplate({ name: '宫保鸡丁', categoryId: 'stirfry' }),
    makeTemplate({ name: '旧分类菜', categoryId: 'gone' }),
    makeTemplate({ name: '紫菜汤', categoryId: 'soup', meals: ['breakfast'] })
  ]
  const view = buildTemplateView(
    templates,
    CATEGORIES,
    [{ name: ' 蛋炒饭 ' }, { name: '紫菜汤' }, null, { name: '' }],
    'stirfry'
  )
  assert.equal(view.totalCount, 4)
  assert.equal(view.items[0].exists, true)
  assert.equal(view.items[0].categoryName, '主食')
  assert.equal(view.items[0].mealsText, '午/晚')
  assert.equal(view.items[0].categoryMissing, false)
  assert.equal(view.items[1].exists, false)
  assert.equal(view.items[2].exists, false)
  assert.equal(view.items[2].categoryMissing, true)
  assert.equal(view.items[2].categoryName, '')
  assert.equal(view.items[3].mealsText, '早')
  assert.equal(view.items[3].exists, true)
  assert.deepEqual(
    view.filterCategories.map(item => item.id),
    ['all', 'staple', 'stirfry', 'soup']
  )
  assert.equal(view.activeCategory, 'stirfry')
  assert.equal(view.categoryCorrected, false)
  // 不可添加的：主食 蛋炒饭已存在，小炒宫保鸡丁可加，旧分类菜缺分类，紫菜汤已存在
  assert.equal(view.missingCount, 1)
  assert.equal(view.blockedCount, 1)
  assert.equal(view.summaryText, '还有 1 道可以添加 · 1 道分类已删')
})

test('buildTemplateView：记忆分类失效回落全部并标记需回写，畸形输入不崩溃', () => {
  const view = buildTemplateView(
    [makeTemplate({ name: '甲', categoryId: 'staple' })],
    'bad' as any,
    null,
    'deleted-category'
  )
  assert.equal(view.activeCategory, 'all')
  assert.equal(view.categoryCorrected, true)
  assert.equal(view.items.length, 1)
  assert.equal(view.items[0].exists, false)
  assert.equal(view.items[0].categoryMissing, true)
  assert.equal(view.missingCount, 0)
  assert.equal(view.blockedCount, 1)
  assert.equal(view.summaryText, '模板里的菜都已添加 · 1 道分类已删')

  // 分类列表缺省时所有模板都不可添加；无效分类参数不会返回幽灵分类
  assert.deepEqual(normalizeTemplateCategories([{ id: 'a', name: 'A' }, null, { id: '' }]), [
    { id: 'a', name: 'A' }
  ])
  const empty = buildTemplateView([makeTemplate({ name: '乙' })], [], [], 'x')
  assert.equal(empty.items[0].categoryMissing, true)
  assert.equal(empty.items[0].exists, false)
  assert.deepEqual(empty.filterCategories, [{ id: 'all', name: '全部' }])
})

test('buildTemplateSummary：全部已添加/全部可加/缺分类混排的文案', () => {
  const base = buildTemplateView(
    [makeTemplate({ name: '甲' })],
    CATEGORIES,
    [],
    'all'
  ).items
  assert.equal(buildTemplateSummary(base).summaryText, '还有 1 道可以添加')
  const done = buildTemplateView(
    [makeTemplate({ name: '甲' })],
    CATEGORIES,
    [{ name: '甲' }],
    'all'
  ).items
  assert.equal(buildTemplateSummary(done).missingCount, 0)
  assert.equal(buildTemplateSummary(done).summaryText, '模板里的菜都已添加')
  const blocked = buildTemplateView(
    [makeTemplate({ name: '甲', categoryId: 'gone' })],
    CATEGORIES,
    [{ name: '甲' }],
    'all'
  ).items
  assert.equal(buildTemplateSummary(blocked).summaryText, '模板里的菜都已添加')
  assert.equal(buildTemplateSummary(blocked).blockedCount, 0)
})

test('filterTemplateItems：关键词匹配菜名/描述/标签/做法/分类名，只看未添加排除已添加与缺分类', () => {
  const items = buildTemplateView(
    [
      makeTemplate({ name: '蛋炒饭' }),
      makeTemplate({ name: '宫保鸡丁', categoryId: 'stirfry', tags: ['下饭'], desc: '微辣' }),
      makeTemplate({ name: '旧菜', categoryId: 'gone' }),
      makeTemplate({ name: '紫菜汤', categoryId: 'soup', recipe: '水开撕入紫菜' })
    ],
    CATEGORIES,
    [{ name: '蛋炒饭' }],
    'all'
  ).items

  const byCategoryName = filterTemplateItems(items, '小炒', 'all', false)
  assert.deepEqual(byCategoryName.map(item => item.name), ['宫保鸡丁'])
  const byTag = filterTemplateItems(items, '下饭', 'all', false)
  assert.deepEqual(byTag.map(item => item.name), ['宫保鸡丁'])
  const byRecipe = filterTemplateItems(items, '紫菜', 'all', false)
  assert.deepEqual(byRecipe.map(item => item.name), ['紫菜汤'])
  const byCategory = filterTemplateItems(items, '', 'soup', false)
  assert.deepEqual(byCategory.map(item => item.name), ['紫菜汤'])
  // 只看未添加：已添加的蛋炒饭、缺分类的旧菜都不计入，与 missingCount 口径一致
  const missing = filterTemplateItems(items, '', 'all', true)
  assert.deepEqual(missing.map(item => item.name), ['宫保鸡丁', '紫菜汤'])
  // 空白关键词与畸形字段容错
  const broken: any[] = [
    { index: 0, name: '奇怪', desc: 123, tags: '辣', recipe: null, categoryName: '', categoryId: 'staple', exists: false, categoryMissing: false }
  ]
  assert.equal(filterTemplateItems(broken, '  ', 'all', false).length, 1)
  assert.equal(filterTemplateItems(broken, '奇怪', 'all', false).length, 1)
  assert.equal(filterTemplateItems(broken, '123', 'all', false).length, 1)
})

test('resolveActiveCategory / buildFilterCategories：只保留存在分类', () => {
  const filters = buildFilterCategories(
    buildTemplateView([makeTemplate()], [{ id: 'staple', name: '主食' }, { id: 'empty', name: '空' }], [], 'all').items,
    normalizeTemplateCategories([{ id: 'staple', name: '主食' }, { id: 'empty', name: '空' }])
  )
  assert.deepEqual(filters.map(item => item.id), ['all', 'staple'])
  assert.deepEqual(resolveActiveCategory(filters, 'all'), { activeCategory: 'all', corrected: false })
  assert.deepEqual(resolveActiveCategory(filters, 'staple'), { activeCategory: 'staple', corrected: false })
  assert.deepEqual(resolveActiveCategory(filters, 'empty'), { activeCategory: 'all', corrected: true })
})

test('模板搜索历史：解析容错、去重置顶、截断 20 字、上限 6 条、删除', () => {
  assert.deepEqual(parseTemplateSearchHistory('not json'), [])
  assert.deepEqual(parseTemplateSearchHistory(''), [])
  assert.deepEqual(parseTemplateSearchHistory(null), [])
  assert.deepEqual(
    parseTemplateSearchHistory(JSON.stringify(['鱼', 1, '  鸡 ', '鱼', 'x'.repeat(30)])),
    ['鱼', '鸡', 'x'.repeat(20)]
  )
  let list = pushTemplateSearchHistory([], ' 蛋炒饭 ')
  list = pushTemplateSearchHistory(list, '汤')
  list = pushTemplateSearchHistory(list, '蛋炒饭')
  assert.deepEqual(list, ['蛋炒饭', '汤'])
  for (const word of ['a', 'b', 'c', 'd', 'e', 'f', 'g']) {
    list = pushTemplateSearchHistory(list, word)
  }
  assert.equal(list.length, 6)
  assert.equal(list[0], 'g')
  // 空白关键词不改变列表
  assert.deepEqual(pushTemplateSearchHistory(list, '   '), list)
  assert.deepEqual(removeTemplateSearchHistory(list, 'g').indexOf('g'), -1)
  assert.equal(removeTemplateSearchHistory(list, 'g').length, 5)
  assert.deepEqual(removeTemplateSearchHistory(list, ''), list)
})

test('templateToDishInput：剥离视图字段、拷贝数组、可选字段按存在传递', () => {
  const item: any = Object.assign(
    {},
    makeTemplate({ name: '甲', cost: 3.5, ingredients: ['米 1碗'], allergens: ['蛋'] }),
    { index: 7, categoryName: '主食', mealsText: '午/晚', exists: true, categoryMissing: false }
  )
  const input: any = templateToDishInput(item)
  assert.equal(input.index, undefined)
  assert.equal(input.exists, undefined)
  assert.equal(input.categoryName, undefined)
  assert.equal(input.cost, 3.5)
  assert.deepEqual(input.ingredients, ['米 1碗'])
  assert.deepEqual(input.allergens, ['蛋'])
  assert.notEqual(input.tags, item.tags)
  assert.notEqual(input.meals, item.meals)
  const plain: any = templateToDishInput(makeTemplate())
  assert.equal(plain.cost, undefined)
  assert.equal('ingredients' in plain, false)
  assert.equal('allergens' in plain, false)
})

test('内置模板数据：菜名不重复且满足云函数 saveDish 校验口径', () => {
  const all = DISH_TEMPLATES.concat(DISH_BANK)
  const names: Record<string, boolean> = {}
  const mealKeys = ['breakfast', 'lunch', 'dinner']
  all.forEach(template => {
    const name = template.name.trim()
    assert.equal(names[name], undefined, `重复模板：${name}`)
    names[name] = true
    assert.ok(name.length >= 1 && name.length <= 20, `菜名长度：${name}`)
    assert.ok(String(template.desc).length <= 40, `描述超 40 字：${name}`)
    assert.ok(String(template.recipe || '').length <= 1200, `做法超 1200 字：${name}`)
    assert.ok(template.price >= 0 && template.price <= 999, `价格非法：${name}`)
    assert.ok(/^#[0-9a-fA-F]{6}$/.test(template.color), `颜色非法：${name}`)
    assert.ok(
      Array.isArray(template.tags) && template.tags.length <= 5 && template.tags.every(tag => tag.length <= 8),
      `标签非法：${name}`
    )
    assert.ok(
      Array.isArray(template.spicyLevels) &&
        template.spicyLevels.length <= 5 &&
        template.spicyLevels.every(level => level.length <= 4),
      `辣度非法：${name}`
    )
    assert.ok(
      Array.isArray(template.meals) &&
        template.meals.length > 0 &&
        template.meals.every(meal => mealKeys.indexOf(meal) > -1),
      `餐次非法：${name}`
    )
    assert.ok(
      Array.isArray(template.addons) &&
        template.addons.every(addon => addon.name && addon.name.length <= 10),
      `加料非法：${name}`
    )
  })
  assert.equal(all.length, 136)
})
