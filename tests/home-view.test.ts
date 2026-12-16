import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  buildActiveOrderView,
  buildLastOrderView,
  dishMatchesDislikes,
  selectHero,
  toTextList
} from '../miniprogram/utils/home-view'

function tsAt(day: number, hour: number, minute: number) {
  return new Date(2026, 11, day, hour, minute).getTime()
}

test('toTextList / dishMatchesDislikes：容错非数组字段并按忌口匹配', () => {
  assert.deepEqual(toTextList('香菜'), [])
  assert.deepEqual(toTextList(null), [])
  assert.deepEqual(toTextList([' 香菜 ', '', null, '花生']), ['香菜', '花生'])
  assert.equal(dishMatchesDislikes(null, ['香菜']), false)
  assert.equal(dishMatchesDislikes({ name: '番茄牛腩饭' }, []), false)
  // 老数据字段类型异常时不再抛错
  assert.equal(
    dishMatchesDislikes(
      { name: '凉拌菜', ingredients: '香菜 黄瓜', allergens: { a: 1 } },
      ['香菜']
    ),
    false
  )
  assert.equal(
    dishMatchesDislikes(
      { name: '凉拌菜', ingredients: ['黄瓜', '香菜'], allergens: ['花生'] },
      [' 花生 ']
    ),
    true
  )
  assert.equal(
    dishMatchesDislikes({ name: '宫保鸡丁' }, ['花生']),
    false
  )
})

test('selectHero：收藏的售罄菜不再占推荐位，只从能点的菜里选', () => {
  const soldFav = {
    id: 'd1',
    status: 'soldout',
    stock: 0,
    isRecommended: true
  }
  const available = { id: 'd2', status: 'on', stock: 5, isRecommended: true }
  const pick = selectHero(
    [soldFav, available],
    id => id === 'd1',
    3,
    '雨天暖胃'
  )
  assert.equal(pick.hero && pick.hero.id, 'd2')
  assert.equal(pick.heroTag, '雨天暖胃')
  assert.deepEqual(
    pick.heroCandidates.map(dish => dish.id),
    ['d2']
  )
})

test('selectHero：可点的收藏优先，其次单道招牌、按天轮换与兜底', () => {
  const fav = { id: 'd2', status: 'on', stock: 3 }
  const rec = { id: 'd3', status: 'on', stock: 2, isRecommended: true }
  const favPick = selectHero([rec, fav], id => id === 'd2', 0, '今日推荐')
  assert.equal(favPick.hero && favPick.hero.id, 'd2')
  assert.equal(favPick.heroTag, '你收藏的')

  const single = selectHero([rec, fav], () => false, 5, '')
  assert.equal(single.hero && single.hero.id, 'd3')
  assert.equal(single.heroTag, '今日推荐')

  const pool = [
    { id: 'a', status: 'on', stock: 1 },
    { id: 'b', status: 'on', stock: 1, isRecommended: true },
    { id: 'c', status: 'on', stock: 1, isRecommended: true }
  ]
  assert.equal(selectHero(pool, () => false, 0, '招牌').hero!.id, 'b')
  assert.equal(selectHero(pool, () => false, 1, '招牌').hero!.id, 'c')
  assert.equal(selectHero(pool, () => false, 2, '招牌').hero!.id, 'b')
  assert.equal(selectHero(pool, () => false, -1, '招牌').hero!.id, 'c')

  const allSold = [
    { id: 'x', status: 'soldout', stock: 0 },
    { id: 'y', status: 'on', stock: 0 }
  ]
  const fallback = selectHero(allSold, () => false, 0, '招牌')
  assert.equal(fallback.hero && fallback.hero.id, 'x')
  assert.deepEqual(fallback.heroCandidates, [])
  assert.equal(selectHero([], () => false, 0, '招牌').hero, null)
})

test('buildActiveOrderView：正常订单字段与倒计时/未读/催单状态', () => {
  const now = tsAt(16, 12, 0)
  const view = buildActiveOrderView(
    {
      id: 'o1',
      no: '006',
      status: 'cooking',
      meal: 'lunch',
      createdAt: tsAt(16, 11, 30),
      expectedTime: '12:30',
      customerUnread: 2,
      urgedAt: now - 60 * 1000,
      items: [
        { name: '番茄牛腩饭', qty: 2 },
        { name: '紫菜蛋花汤', qty: 1 }
      ],
      messages: [
        { role: 'customer', content: '少放辣' },
        { role: 'admin', content: '123456789012345678901234567890' }
      ]
    },
    now
  )!
  assert.equal(view.no, '006')
  assert.equal(view.statusText, '制作中')
  assert.equal(view.mealText, '午餐')
  assert.equal(view.waitedText, '已等 30 分钟')
  assert.equal(view.summary, '番茄牛腩饭 等 2 样 · 共 3 份')
  assert.equal(view.expectedText, '预计 12:30 出锅')
  assert.equal(view.etaCountdown, '')
  assert.equal(view.messageBadge, 2)
  assert.equal(view.canUrge, true)
  assert.equal(view.urgeCooling, true)
  assert.equal(view.urgeUntil, now + 4 * 60 * 1000)
  assert.equal(
    view.lastMessageText,
    '掌勺人：123456789012345678901234…'
  )

  const ready = buildActiveOrderView(
    {
      id: 'o2',
      status: 'ready',
      expectedTime: '12:30',
      items: [{ name: '炒饭', qty: 1 }]
    },
    now
  )!
  assert.equal(ready.expectedText, '')
  assert.equal(ready.canUrge, false)
  assert.equal(ready.waitedText, '')
  assert.equal(ready.summary, '炒饭 · 共 1 份')
})

test('buildActiveOrderView：畸形订单数据不抛错且字段兜底', () => {
  assert.equal(buildActiveOrderView(null), null)
  assert.equal(buildActiveOrderView({}), null)
  const now = tsAt(16, 12, 0)
  const view = buildActiveOrderView(
    {
      id: 'bad',
      status: 'mystery',
      meal: 'brunch',
      createdAt: 'not-a-number',
      customerUnread: 'x',
      urgedAt: 'oops',
      items: [null, 'x', { name: '青菜', qty: 'abc' }, { qty: 2 }],
      messages: 'not-array',
      expectedTime: '尽快'
    },
    now
  )!
  assert.equal(view.statusText, '处理中')
  assert.equal(view.mealText, '')
  assert.equal(view.waitedText, '')
  assert.equal(view.summary, '青菜 · 共 2 份')
  assert.equal(view.lastMessageText, '')
  assert.equal(view.expectedText, '尽快出锅')
  assert.equal(view.messageBadge, 0)
  assert.equal(view.canUrge, false)
  assert.equal(view.urgeUntil, 0)
  assert.equal(view.urgeCooling, false)

  const noItems = buildActiveOrderView({ id: 'n2', status: 'pending' }, now)!
  assert.equal(noItems.summary, '共 0 份')
  const decimal = buildActiveOrderView(
    {
      id: 'n3',
      status: 'pending',
      customerUnread: 1.7,
      items: [{ name: '面', qty: 1.9 }]
    },
    now
  )!
  assert.equal(decimal.messageBadge, 1)
  assert.equal(decimal.summary, '面 · 共 1 份')
})

test('buildLastOrderView：日期展示与畸形数据兜底', () => {
  const today = '2026-12-16'
  const normal = buildLastOrderView(
    {
      id: 'o1',
      meal: 'dinner',
      scheduledDate: '2026-12-15',
      createdAt: tsAt(15, 19, 0),
      items: [{ name: '红烧肉', qty: 1 }]
    },
    today
  )!
  assert.equal(normal.dateText, '昨天')
  assert.equal(normal.mealText, '晚餐')
  assert.equal(normal.summary, '红烧肉 · 共 1 份')

  const legacy = buildLastOrderView(
    {
      id: 'o2',
      meal: 'lunch',
      createdAt: tsAt(16, 11, 0),
      items: [{ name: '面', qty: 1 }]
    },
    today
  )!
  assert.equal(legacy.dateText, '今天')

  const broken = buildLastOrderView(
    {
      id: 'o3',
      meal: 'lunch',
      createdAt: 'bad',
      items: 'oops'
    },
    today
  )!
  assert.equal(broken.dateText, '—')
  assert.equal(broken.summary, '共 0 份')

  assert.equal(buildLastOrderView(null, today), null)
  assert.equal(buildLastOrderView({ meal: 'lunch' }, today), null)
})
