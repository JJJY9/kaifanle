import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  ACTION_SHEET_MAX_ITEMS,
  buildKitchenDishView,
  buildKitchenOrderView,
  buildKitchenPrep,
  CATEGORY_SHEET_MORE_TEXT,
  categorySheetPage,
  decorateKitchenSpecialDays,
  isKitchenDishFilterKey,
  kitchenHistorySearchText,
  kitchenOrderDate,
  kitchenOrderItems,
  kitchenOrderSearchText,
  normalizeKitchenLowStockLimit
} from '../miniprogram/utils/kitchen-view'
import { formatTime } from '../miniprogram/utils/format'

function tsAt(day: number, hour: number, minute: number) {
  return new Date(2026, 11, day, hour, minute).getTime()
}

test('kitchenOrderItems / kitchenOrderDate：容错非数组条目与非法时间', () => {
  assert.deepEqual(kitchenOrderItems({}), [])
  assert.deepEqual(kitchenOrderItems({ items: 'oops' }), [])
  assert.deepEqual(
    kitchenOrderItems({ items: [null, { name: '青菜' }, 1, 'x'] }).length,
    1
  )
  assert.equal(kitchenOrderDate({ scheduledDate: '2026-12-20', createdAt: 1 }), '2026-12-20')
  const ts = tsAt(16, 9, 0)
  assert.equal(
    kitchenOrderDate({ createdAt: ts }),
    '2026-12-16'
  )
  assert.equal(kitchenOrderDate({ createdAt: 'NaN' }), '')
  assert.equal(kitchenOrderDate({}), '')
  assert.equal(kitchenOrderDate(null), '')
})

test('buildKitchenOrderView：正常订单字段与过敏原/档案/留言拼接', () => {
  const today = '2026-12-16'
  const created = tsAt(16, 11, 40)
  const now = tsAt(16, 12, 0)
  const dishById = {
    d1: { id: 'd1', recipe: ['切块'], allergens: ['牛奶'] },
    d2: { id: 'd2', allergens: ['花生', '芝麻'] }
  }
  const view = buildKitchenOrderView(
    {
      id: 'o1',
      no: '042',
      status: 'pending',
      meal: 'lunch',
      createdAt: created,
      scheduledDate: today,
      mode: '送到',
      expectedTime: '12:30',
      amount: 30,
      note: '少辣',
      address: '3 号楼',
      adminUnread: 2,
      urgedAt: now - 5 * 60 * 1000,
      urgeCount: 2,
      profile: { dislikes: ['香菜'], tastes: [] },
      items: [
        {
          dishId: 'd1',
          name: '番茄牛腩饭',
          qty: 2,
          specs: ['大份', '少饭'],
          note: '不要香菜',
          allergens: ['花生']
        },
        { dishId: 'd2', name: '青菜', qty: 1 }
      ],
      messages: [
        { role: 'customer', content: '快好了吗' },
        { role: 'admin', content: '马上就好啦' }
      ]
    },
    dishById,
    now,
    today
  )
  assert.equal(view.statusText, '待接单')
  assert.equal(view.mealText, '午餐')
  assert.equal(view.timeText, formatTime(created))
  assert.equal(view.dateText, '今天')
  assert.equal(view.groupKey, today)
  assert.equal(view.summary, '番茄牛腩饭 等 2 样 · 共 3 份')
  assert.equal(view.totalQty, 3)
  // 快照过敏原优先，缺快照回退当前菜品过敏原并去重
  assert.equal(view.allergyText, '花生、芝麻')
  assert.equal(view.profileText, '忌口：香菜')
  assert.equal(view.itemLines.length, 2)
  assert.equal(view.itemLines[0].specText, '大份 / 少饭')
  assert.equal(view.itemLines[0].note, '不要香菜')
  assert.equal(view.itemLines[0].hasRecipe, true)
  assert.equal(view.itemLines[1].hasRecipe, false)
  assert.equal(view.lastMessageText, '掌勺人：马上就好啦')
  assert.equal(view.messageBadge, 2)
  assert.equal(view.urged, true)
  assert.equal(view.urgeText, ' · 催了 2 次')
  assert.equal(view.waitText, '等了 20 分钟')
  assert.equal(view.urgent, true)
  assert.equal(view.actionText, '接单')
  assert.equal(view.actionLabel, '接单 →')
  assert.equal(view.canReply, false)
})

test('buildKitchenOrderView：预订单不计已等，已完成可回复与长留言截断', () => {
  const today = '2026-12-16'
  const created = tsAt(16, 11, 0)
  const now = tsAt(16, 12, 0)
  const preorder = buildKitchenOrderView(
    {
      id: 'o2',
      status: 'pending',
      meal: 'breakfast',
      createdAt: created,
      scheduledDate: '2026-12-17',
      items: [{ name: '豆浆', qty: 1 }]
    },
    {},
    now,
    today
  )
  assert.equal(preorder.waitText, '')
  assert.equal(preorder.urgent, false)
  assert.equal(preorder.dateText, '明天')

  const yesterdayOrder = buildKitchenOrderView(
    {
      id: 'o3',
      status: 'cooking',
      createdAt: tsAt(15, 20, 0),
      scheduledDate: today,
      items: []
    },
    {},
    now,
    today
  )
  assert.equal(yesterdayOrder.waitText, '')
  assert.equal(yesterdayOrder.urgent, false)

  const longText = '一二三四五六七八九十'.repeat(4)
  const done = buildKitchenOrderView(
    {
      id: 'o4',
      status: 'completed',
      createdAt: created,
      scheduledDate: today,
      rating: 3,
      urgCount: 0,
      messages: [{ role: 'customer', content: longText }],
      items: [{ name: '米饭', qty: 1 }],
      ownerReply: ''
    },
    {},
    now,
    today
  )
  assert.equal(done.canReply, true)
  assert.equal(done.ratingText, '😋 好吃')
  assert.equal(done.actionText, '')
  assert.equal(done.actionLabel, ' →')
  assert.equal(done.lastMessageText, `她：${longText.slice(0, 30)}…`)

  const ready = buildKitchenOrderView(
    {
      id: 'o5',
      status: 'ready',
      createdAt: created,
      scheduledDate: today,
      items: []
    },
    {},
    now,
    today
  )
  assert.equal(ready.urgent, false)
  assert.equal(ready.waitText, '等了 60 分钟')
})

test('buildKitchenOrderView：畸形订单不抛错且字段兜底', () => {
  const today = '2026-12-16'
  const now = tsAt(16, 12, 0)
  const view = buildKitchenOrderView(
    {
      id: 'bad',
      status: 'weird',
      meal: 'brunch',
      createdAt: 'not-a-date',
      scheduledDate: '',
      items: 'oops',
      profile: { dislikes: '香菜', tastes: null },
      messages: 'oops',
      specs: 'x',
      adminUnread: 'abc',
      urgeCount: -1
    },
    {},
    now,
    today
  )
  assert.equal(view.statusText, '')
  assert.equal(view.timeText, '—')
  assert.equal(view.dateText, '—')
  assert.equal(view.groupKey, '')
  assert.equal(view.totalQty, 0)
  assert.equal(view.summary, ' · 共 0 份')
  assert.equal(view.profileText, '')
  assert.equal(view.allergyText, '')
  assert.equal(view.lastMessageText, '')
  assert.equal(view.messageBadge, 0)
  assert.equal(view.urgeCount, 0)
  assert.equal(view.urged, false)
  assert.equal(view.waitText, '')
  assert.equal(view.urgent, false)
  assert.deepEqual(view.itemLines, [])

  const partial = buildKitchenOrderView(
    {
      id: 'p1',
      status: 'accepted',
      createdAt: tsAt(16, 11, 0),
      scheduledDate: today,
      profile: { dislikes: ['香菜'] },
      items: [
        null,
        { name: '旧菜', qty: '2', specs: '微辣' },
        { name: '坏数量', qty: 'abc' }
      ]
    },
    {},
    now,
    today
  )
  assert.equal(partial.totalQty, 2)
  assert.equal(partial.profileText, '忌口：香菜')
  assert.equal(partial.itemLines.length, 2)
  assert.equal(partial.itemLines[0].specText, '微辣')
  assert.equal(partial.itemLines[1].qty, 0)
  assert.equal(partial.summary, '旧菜 等 2 样 · 共 2 份')

  const nullView = buildKitchenOrderView(null, null as any, now, today)
  assert.equal(nullView.groupKey, '')
  assert.equal(nullView.dateText, '—')
})

test('订单搜索文本包含单品备注与规格，历史搜索含评价与回复', () => {
  const order = {
    no: 'A12',
    summary: '番茄牛腩饭 · 共 2 份',
    note: '少辣',
    address: '三号楼',
    mode: '送到',
    items: [
      { name: '番茄牛腩饭', specs: ['大份', '少饭'], note: '不要香菜' },
      null
    ],
    feedback: '好吃到舔盘',
    ownerReply: '谢谢喜欢',
    ratingTags: ['好吃', '分量足']
  }
  const activeText = kitchenOrderSearchText(order)
  assert.ok(activeText.indexOf('不要香菜') > -1)
  assert.ok(activeText.indexOf('大份') > -1)
  assert.ok(activeText.indexOf('少辣') > -1)
  assert.ok(activeText.indexOf('a12') > -1)
  assert.equal(kitchenOrderSearchText(null), '')

  const historyText = kitchenHistorySearchText(order)
  assert.ok(historyText.indexOf('不要香菜') > -1)
  assert.ok(historyText.indexOf('好吃到舔盘') > -1)
  assert.ok(historyText.indexOf('谢谢喜欢') > -1)
  assert.ok(historyText.indexOf('分量足') > -1)
  assert.equal(kitchenHistorySearchText({ items: [] }), '')
})

test('buildKitchenPrep：按餐次汇总备菜与食材，跳过畸形条目', () => {
  const today = '2026-12-16'
  const dishById = {
    d1: {
      allergens: ['鸡蛋'],
      ingredients: ['番茄 2个', '牛腩 200g', '盐 适量']
    },
    d2: { ingredients: ['青菜 1把'] }
  }
  const orders = [
    {
      id: 'o1',
      meal: 'lunch',
      scheduledDate: today,
      items: [
        { dishId: 'd1', name: '番茄牛腩饭', qty: 2, allergens: ['花生'] },
        { dishId: 'd2', name: '青菜', qty: 1 }
      ]
    },
    {
      id: 'o2',
      meal: 'dinner',
      createdAt: tsAt(16, 9, 0),
      items: [
        { dishId: 'd1', name: '番茄牛腩饭', qty: 3 },
        null,
        { name: '坏数量', qty: 'abc' }
      ]
    },
    {
      id: 'o3',
      meal: 'lunch',
      scheduledDate: '2026-12-17',
      items: [{ dishId: 'd1', name: '番茄牛腩饭', qty: 9 }]
    },
    null,
    { id: 'o4', items: 'oops', scheduledDate: today, meal: 'lunch' }
  ]
  const prep = buildKitchenPrep(orders, dishById, today)
  assert.deepEqual(prep.prepItems, [
    { name: '番茄牛腩饭', qty: 5 },
    { name: '青菜', qty: 1 },
    { name: '坏数量', qty: 0 }
  ])
  assert.equal(prep.prepTotal, 6)
  assert.equal(prep.prepGroups.length, 2)
  assert.equal(prep.prepGroups[0].meal, 'lunch')
  assert.equal(prep.prepGroups[0].mealText, '午餐')
  assert.equal(prep.prepGroups[0].total, 3)
  assert.equal(prep.prepGroups[0].allergyText, '花生')
  assert.equal(prep.prepGroups[1].meal, 'dinner')
  assert.equal(prep.prepGroups[1].total, 3)
  assert.equal(prep.prepGroups[1].allergyText, '鸡蛋')

  const findIngredient = (name: string) =>
    prep.prepIngredients.find(item => item.name === name)
  assert.equal(findIngredient('番茄')?.text, '10个')
  assert.equal(findIngredient('牛腩')?.text, '1000g')
  assert.equal(findIngredient('盐')?.text, '适量（5 份）')
  assert.equal(findIngredient('青菜')?.text, '1把')
  assert.equal(findIngredient('番茄')?.key, '番茄|个')
  assert.equal(buildKitchenPrep(null, null as any, today).prepTotal, 0)
})

test('decorateKitchenSpecialDays：字符串天数数值化并跳过畸形条目', () => {
  const list = decorateKitchenSpecialDays([
    { kind: 'birthday', date: '12-16', days: '0' },
    { kind: 'anniversary', date: '12-17', days: 1 },
    { kind: 'birthday', date: '12-25', days: 9 },
    { kind: 'birthday', date: '12-26', days: 'abc' },
    null,
    { kind: 'anniversary', date: 'bad', days: 3 }
  ])
  assert.equal(list.length, 5)
  assert.equal(list[0].daysText, '今天')
  assert.equal(list[0].urgent, true)
  assert.equal(list[0].dateText, '12月16日')
  assert.equal(list[1].daysText, '明天')
  assert.equal(list[1].emoji, '💗')
  assert.equal(list[2].daysText, '还有 9 天')
  assert.equal(list[2].urgent, false)
  assert.equal(list[3].daysText, '')
  assert.equal(list[3].urgent, false)
  assert.equal(list[4].urgent, true)
  assert.equal(list[4].dateText, 'bad')
  assert.deepEqual(decorateKitchenSpecialDays(null), [])
})

test('buildKitchenDishView：筛选、计数与分类选项与原有口径一致', () => {
  const categories = [
    { id: 'c1', name: '主食' },
    { id: 'c2', name: '小炒' }
  ]
  const dishes = [
    { id: 'd1', name: '蛋炒饭', desc: '粒粒分明', price: 12, categoryId: 'c1', status: 'on', stock: 2, tags: ['招牌'], ingredients: ['鸡蛋'], recipe: '炒' },
    { id: 'd2', name: '青椒肉丝', desc: '', price: 18, categoryId: 'c2', status: 'on', stock: 0, tags: ['热卖'], ingredients: ['青椒', '猪肉'], recipe: '' },
    { id: 'd3', name: '酸辣汤', desc: '开胃', price: 8, categoryId: 'c2', status: 'off', stock: 5, cost: 2, tags: '汤羹' },
    { id: 'd4', name: '不限量凉菜', desc: '', price: 6, categoryId: 'c1', status: 'soldout', stock: -1, recipe: '拌' }
  ]
  const all = buildKitchenDishView(dishes, categories, {
    keyword: '',
    filter: 'all',
    category: 'all',
    lowStockLimit: 3
  })
  assert.equal(all.displayDishes.length, 4)
  assert.deepEqual(
    all.dishFilters.map(item => [item.key, item.count]),
    [
      ['all', 4],
      ['low', 2],
      ['soldout', 2],
      ['off', 1],
      ['missing', 2],
      ['cost', 3]
    ]
  )
  assert.deepEqual(all.dishCategoryOptions, [
    { id: 'all', name: '全部分类' },
    { id: 'c1', name: '主食' },
    { id: 'c2', name: '小炒' }
  ])
  // 关键词命中分类名、标签、食材
  const byCategoryName = buildKitchenDishView(dishes, categories, { keyword: '小炒', filter: 'all', category: 'all', lowStockLimit: 3 })
  assert.deepEqual(byCategoryName.displayDishes.map(d => d.id), ['d2', 'd3'])
  const byIngredient = buildKitchenDishView(dishes, categories, { keyword: '猪肉', filter: 'all', category: 'all', lowStockLimit: 3 })
  assert.deepEqual(byIngredient.displayDishes.map(d => d.id), ['d2'])
  const byTagString = buildKitchenDishView(dishes, categories, { keyword: '汤羹', filter: 'all', category: 'all', lowStockLimit: 3 })
  assert.deepEqual(byTagString.displayDishes.map(d => d.id), ['d3'])
  // 分类与状态筛选叠加
  const cat2Low = buildKitchenDishView(dishes, categories, { keyword: '', filter: 'low', category: 'c2', lowStockLimit: 3 })
  assert.deepEqual(cat2Low.displayDishes.map(d => d.id), ['d2'])
  const missing = buildKitchenDishView(dishes, categories, { keyword: '', filter: 'missing', category: 'all', lowStockLimit: 3 })
  assert.deepEqual(missing.displayDishes.map(d => d.id), ['d2', 'd3'])
  // 阈值 0：库存 1 不算低库存
  const zero = buildKitchenDishView(
    [{ id: 'a', name: 'A', stock: 1, status: 'on' }, { id: 'b', name: 'B', stock: 0, status: 'on' }],
    [],
    { keyword: '', filter: 'low', category: 'all', lowStockLimit: 0 }
  )
  assert.deepEqual(zero.displayDishes.map(d => d.id), ['b'])
})

test('buildKitchenDishView：畸形菜品/分类数据不抛错', () => {
  const view = buildKitchenDishView(
    [
      null,
      'oops',
      { id: 'd1', name: '番茄炒蛋', tags: { bad: true }, ingredients: 123, stock: '3', status: 'on' },
      { id: 'd2', name: '土豆丝', tags: null, ingredients: null, stock: 2, status: 'on', price: '9' }
    ],
    [null, { id: '', name: '空' }, { id: 'c1' }, 'x', { id: 'c1', name: '重复' }],
    { keyword: '番茄', filter: 'all', category: 'all', lowStockLimit: 3 }
  )
  assert.deepEqual(view.displayDishes.map(d => d.id), ['d1'])
  assert.deepEqual(
    view.dishCategoryOptions.map(item => item.id),
    ['all', 'c1']
  )
  assert.equal(view.dishCategoryOptions[1].name, 'c1')
  assert.equal(view.dishFilters[0].count, 2)
  // 字符串阈值按数字处理；字符串库存不按低库存算，避免类型混乱
  const low = buildKitchenDishView(
    [
      { id: 'd2', name: '土豆丝', stock: 2, status: 'on' },
      { id: 'd3', name: '凉拌菜', stock: '1', status: 'on' }
    ],
    null,
    { keyword: null, filter: 'low', category: 'all', lowStockLimit: '3' }
  )
  assert.deepEqual(low.displayDishes.map(d => d.id), ['d2'])
  // 非数组输入
  const empty = buildKitchenDishView('bad', 'bad', null)
  assert.deepEqual(empty.displayDishes, [])
  assert.equal(empty.dishFilters[0].count, 0)
  // 工具函数
  assert.equal(normalizeKitchenLowStockLimit('0'), 0)
  assert.equal(normalizeKitchenLowStockLimit('100'), 3)
  assert.equal(normalizeKitchenLowStockLimit('abc'), 3)
  assert.equal(normalizeKitchenLowStockLimit(-1), 3)
  assert.equal(isKitchenDishFilterKey('low'), true)
  assert.equal(isKitchenDishFilterKey('nope'), false)
  assert.equal(isKitchenDishFilterKey(null), false)
})

test('buildKitchenOrderView：留言预览按码点截断，16 个 emoji 不算超长', () => {
  const emoji = '😀'
  const now = tsAt(16, 12, 0)
  const today = '2026-12-16'
  const shortEmoji = buildKitchenOrderView(
    {
      id: 'k1',
      status: 'pending',
      createdAt: tsAt(16, 11, 30),
      scheduledDate: today,
      items: [],
      messages: [{ role: 'customer', content: emoji.repeat(16), at: 1 }]
    },
    {},
    now,
    today
  )
  // 16 个 emoji 共 32 个 UTF-16 单元，按码点算未超过 30 应原样保留
  assert.equal(shortEmoji.lastMessageText, `她：${emoji.repeat(16)}`)
  const longEmoji = buildKitchenOrderView(
    {
      id: 'k2',
      status: 'pending',
      createdAt: tsAt(16, 11, 30),
      scheduledDate: today,
      items: [],
      messages: [{ role: 'admin', content: emoji.repeat(40), at: 1 }]
    },
    {},
    now,
    today
  )
  assert.equal(longEmoji.lastMessageText, `掌勺人：${emoji.repeat(30)}…`)
})

test('categorySheetPage：wx.showActionSheet itemList 最多 6 项，分类超量时分页', () => {
  const six = ['主食', '小炒', '汤羹', '饮品', '甜品', '凉菜']
  // 恰好 6 项：整页展示，无需「更多分类」
  const full = categorySheetPage(six, 0)
  assert.deepEqual(full.items, six)
  assert.equal(full.hasMore, false)
  assert.equal(full.nextOffset, six.length)

  // 7 项：第一页 5 个分类 + 「更多分类」，第二页剩 2 个
  const seven = six.concat('早餐')
  const p1 = categorySheetPage(seven, 0)
  assert.equal(p1.items.length, ACTION_SHEET_MAX_ITEMS)
  assert.equal(p1.items[p1.items.length - 1], CATEGORY_SHEET_MORE_TEXT)
  assert.equal(p1.hasMore, true)
  assert.equal(p1.nextOffset, 5)
  const p2 = categorySheetPage(seven, p1.nextOffset)
  assert.deepEqual(p2.items, ['凉菜', '早餐'])
  assert.equal(p2.hasMore, false)
  assert.equal(p2.nextOffset, seven.length)

  // 11 项：翻页后剩余恰好 6 项，收尾不出现「更多分类」
  const eleven = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j', 'k']
  const e1 = categorySheetPage(eleven, 0)
  assert.equal(e1.items.length, 6)
  assert.equal(e1.hasMore, true)
  const e2 = categorySheetPage(eleven, e1.nextOffset)
  assert.deepEqual(e2.items, ['f', 'g', 'h', 'i', 'j', 'k'])
  assert.equal(e2.hasMore, false)

  // 12 项：需要三页，所有分类都能被选到且每页不超 6 项
  const twelve = eleven.concat('l')
  const seen: string[] = []
  let offset = 0
  for (let guard = 0; guard < 10; guard++) {
    const page = categorySheetPage(twelve, offset)
    assert.ok(page.items.length <= ACTION_SHEET_MAX_ITEMS)
    if (page.hasMore) {
      page.items.slice(0, -1).forEach(name => seen.push(name))
      offset = page.nextOffset
    } else {
      page.items.forEach(name => seen.push(name))
      break
    }
  }
  assert.deepEqual(seen, twelve)

  // 容错：非数组、空值、越界偏移、畸形条目
  assert.deepEqual(categorySheetPage(null, 0), {
    items: [],
    nextOffset: 0,
    hasMore: false
  })
  assert.deepEqual(categorySheetPage([null, 'x', undefined], NaN).items, [
    '',
    'x',
    ''
  ])
  const beyond = categorySheetPage(six, 99)
  assert.deepEqual(beyond.items, [])
  assert.equal(beyond.nextOffset, six.length)
})
