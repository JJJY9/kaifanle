import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  buildOrdersView,
  filterOrdersView,
  groupOrdersView,
  orderEffectiveDate
} from '../miniprogram/utils/orders-view'
import { dateInputString, formatTime } from '../miniprogram/utils/format'

function tsAt(day: number, hour: number, minute: number) {
  return new Date(2026, 11, day, hour, minute).getTime()
}

test('orderEffectiveDate 优先 scheduledDate 并容错非法 createdAt', () => {
  assert.equal(
    orderEffectiveDate({ scheduledDate: '2026-12-20', createdAt: 1 }),
    '2026-12-20'
  )
  const ts = tsAt(14, 12, 0)
  assert.equal(orderEffectiveDate({ createdAt: ts }), dateInputString(new Date(ts)))
  assert.equal(orderEffectiveDate({}), '')
  assert.equal(orderEffectiveDate({ createdAt: 'NaN' }), '')
  assert.equal(orderEffectiveDate({ createdAt: 0 }), '')
})

test('buildOrdersView 组装正常订单字段', () => {
  const today = '2026-12-15'
  const created = tsAt(15, 11, 30)
  const dishMap = { d1: { id: 'd1', image: 'cloud://img', cartoon: '' } }
  const { view, counts } = buildOrdersView(
    [
      {
        id: 'o1',
        no: 'A001',
        status: 'cooking',
        meal: 'lunch',
        createdAt: created,
        customerUnread: 2,
        note: '少辣',
        items: [
          { name: '红烧肉', qty: 2, dishId: 'd1' },
          { name: '青菜', qty: 1, dishId: 'd2' }
        ],
        messages: [
          { role: 'customer', content: '好饿' },
          { role: 'admin', content: '马上就好啦别急呀' }
        ]
      }
    ],
    dishMap,
    today
  )
  assert.equal(counts.all, 1)
  assert.equal(counts.active, 1)
  assert.equal(counts.done, 0)
  const order = view[0]
  assert.equal(order.statusText, '制作中')
  assert.equal(order.mealText, '午餐')
  assert.equal(order.timeText, formatTime(created))
  assert.equal(order.thumb, 'cloud://img')
  assert.equal(order.groupKey, '2026-12-15')
  assert.equal(order.groupDateText, '12-15')
  assert.equal(order.dateText, '今天')
  assert.equal(order.isPreorder, false)
  assert.equal(order.totalQty, 3)
  assert.equal(order.summary, '红烧肉 等 2 样')
  assert.equal(order.messageBadge, 2)
  assert.equal(order.noteText, '少辣')
  assert.equal(typeof order.waitedText, 'string')
  assert.equal(order.lastMessageText, '掌勺人：马上就好啦别急呀')
  assert.equal(order.rated, false)
  assert.equal(order.replied, false)
  // 跨天订单（昨天）不显示已等时长
  const yesterdayTs = tsAt(14, 9, 0)
  const { view: old } = buildOrdersView(
    [{ id: 'o2', status: 'pending', createdAt: yesterdayTs, items: [] }],
    dishMap,
    '2026-12-15'
  )
  assert.equal(old[0].waitedText, '')
})

test('buildOrdersView 当天进行中订单显示已等时长', () => {
  const today = dateInputString(new Date())
  const createdAt = Date.now() - 5 * 60000
  if (dateInputString(new Date(createdAt)) !== today) {
    return // 零点前后几分钟内跨天，跳过
  }
  const { view } = buildOrdersView(
    [
      { id: 'w1', status: 'cooking', createdAt, items: [] },
      { id: 'w2', status: 'ready', createdAt, items: [] },
      { id: 'w3', status: 'completed', createdAt, items: [] }
    ],
    {},
    today
  )
  assert.ok(/^已等 \d+ 分钟$/.test(view[0].waitedText))
  assert.ok(/^已等 \d+ 分钟$/.test(view[1].waitedText))
  assert.equal(view[2].waitedText, '')
})

test('buildOrdersView 容错畸形订单数据', () => {
  const today = '2026-12-15'
  const { view, counts } = buildOrdersView(
    [
      null,
      {
        id: 'bad',
        no: 'B001',
        status: 'completed',
        meal: 'dinner',
        rating: 3,
        ownerReply: '谢谢',
        createdAt: undefined,
        items: [{ name: '面', qty: '2' }, null, { name: null, qty: 'x' }],
        ratingTags: '不是数组',
        messages: '不是数组',
        customerUnread: 'abc',
        note: '   '
      }
    ],
    null as any,
    today
  )
  assert.equal(counts.all, 2)
  assert.equal(counts.done, 1)
  const bad = view[1]
  assert.equal(bad.statusText, '已完成')
  assert.equal(bad.timeText, '—')
  assert.equal(bad.groupKey, '')
  assert.equal(bad.groupDateText, '')
  assert.equal(bad.dateText, '—')
  assert.equal(bad.isPreorder, false)
  assert.equal(bad.waitedText, '')
  assert.equal(bad.totalQty, 2)
  assert.equal(bad.summary, '面')
  assert.equal(bad.thumb, '')
  assert.equal(bad.messageBadge, 0)
  assert.equal(bad.lastMessageText, '')
  assert.equal(bad.noteText, '')
  assert.equal(bad.rated, true)
  assert.equal(bad.ratingEmoji, '😋')
  assert.equal(bad.replied, true)
  const empty = view[0]
  assert.equal(empty.statusText, undefined)
  assert.equal(empty.totalQty, 0)
})

test('buildOrdersView 统计进行中/已结束/待评价/预订', () => {
  const today = '2026-12-15'
  const orders = [
    { id: 'a', status: 'pending', createdAt: tsAt(15, 9, 0), items: [] },
    {
      id: 'b',
      status: 'completed',
      createdAt: tsAt(14, 9, 0),
      scheduledDate: '2026-12-14',
      items: []
    },
    {
      id: 'c',
      status: 'completed',
      rating: 2,
      createdAt: tsAt(13, 9, 0),
      items: []
    },
    {
      id: 'd',
      status: 'pending',
      scheduledDate: '2026-12-18',
      createdAt: tsAt(15, 10, 0),
      items: []
    },
    {
      id: 'e',
      status: 'cancelled',
      scheduledDate: '2026-12-19',
      createdAt: tsAt(15, 10, 30),
      items: []
    },
    { id: 'f', status: 'cancelled', createdAt: tsAt(12, 9, 0), items: [] }
  ]
  const { counts } = buildOrdersView(orders, {}, today)
  assert.deepEqual(counts, { all: 6, active: 2, done: 4, rate: 1, preorder: 1 })
})

test('filterOrdersView 支持关键词搜原始日期、菜品备注与标签', () => {
  const today = '2026-12-15'
  const { view } = buildOrdersView(
    [
      {
        id: 'o1',
        no: 'A100',
        status: 'completed',
        meal: 'lunch',
        createdAt: tsAt(14, 12, 0),
        scheduledDate: '2026-12-14',
        rating: 3,
        ratingTags: ['香喷喷'],
        items: [{ name: '番茄炒蛋', qty: 1, note: '不要葱' }]
      },
      {
        id: 'o2',
        no: 'A200',
        status: 'pending',
        meal: 'dinner',
        failed: true,
        createdAt: tsAt(15, 10, 0),
        scheduledDate: '2026-12-18',
        items: [{ name: '红烧肉', qty: 1 }]
      }
    ],
    {},
    today
  )
  const ids = (list: any[]) => list.map(order => order.id)
  // 原始日期串可搜到（不再只能搜「昨天」这类展示文案）
  assert.deepEqual(ids(filterOrdersView(view, 'all', 'all', '2026-12-14')), [
    'o1'
  ])
  assert.deepEqual(ids(filterOrdersView(view, 'all', 'all', '12-18')), ['o2'])
  assert.deepEqual(ids(filterOrdersView(view, 'all', 'all', '番茄')), ['o1'])
  assert.deepEqual(ids(filterOrdersView(view, 'all', 'all', '不要葱')), ['o1'])
  assert.deepEqual(ids(filterOrdersView(view, 'all', 'all', '香喷喷')), ['o1'])
  assert.deepEqual(ids(filterOrdersView(view, 'all', 'all', 'a200')), ['o2'])
  assert.deepEqual(ids(filterOrdersView(view, 'all', 'dinner', '')), ['o2'])
  assert.deepEqual(ids(filterOrdersView(view, 'active', 'all', '')), ['o2'])
  assert.deepEqual(ids(filterOrdersView(view, 'preorder', 'all', '')), ['o2'])
  assert.deepEqual(ids(filterOrdersView(view, 'rate', 'all', '')), [])
  assert.deepEqual(ids(filterOrdersView(view, 'all', 'lunch', '红烧')), [])
})

test('groupOrdersView 按日期倒序分组并按创建时间排序', () => {
  const list = [
    {
      id: 'old',
      groupKey: '2026-12-14',
      createdAt: tsAt(14, 8, 0),
      dateText: '昨天'
    },
    {
      id: 'new',
      groupKey: '2026-12-15',
      createdAt: tsAt(15, 12, 0),
      dateText: '今天'
    },
    {
      id: 'new2',
      groupKey: '2026-12-15',
      createdAt: tsAt(15, 10, 0),
      dateText: '今天'
    }
  ]
  const grouped = groupOrdersView(list, {})
  assert.deepEqual(
    grouped.map(order => order.id),
    ['new', 'new2', 'old']
  )
  assert.equal(grouped[0].showHeader, true)
  assert.equal(grouped[0].groupCount, 2)
  assert.equal(grouped[1].showHeader, false)
  assert.equal(grouped[1].groupCount, 2)
  assert.equal(grouped[2].showHeader, true)
  assert.equal(grouped[2].groupCount, 1)
  // 折叠日期只保留该组第一单并标记 collapsed
  const collapsed = groupOrdersView(list, { '2026-12-15': true })
  assert.deepEqual(
    collapsed.map(order => order.id),
    ['new', 'old']
  )
  assert.equal(collapsed[0].collapsed, true)
  assert.equal(collapsed[0].showHeader, true)
  assert.equal(collapsed[1].collapsed, false)
  assert.deepEqual(groupOrdersView(null as any, {}), [])
})

test('buildOrdersView：留言与备注预览按码点截断，emoji 不被切半', () => {
  const emoji = '😀'
  const { view } = buildOrdersView(
    [
      {
        id: 'emoji',
        status: 'pending',
        meal: 'lunch',
        createdAt: 1765760000000,
        scheduledDate: '2026-12-15',
        items: [],
        note: emoji.repeat(50),
        messages: [{ role: 'customer', content: emoji.repeat(30), at: 1 }]
      }
    ],
    {},
    '2026-12-15'
  )
  const loneSurrogate =
    /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/
  assert.equal(view[0].lastMessageText, `她：${emoji.repeat(24)}…`)
  assert.equal(view[0].noteText, `${emoji.repeat(40)}…`)
  assert.equal(loneSurrogate.test(view[0].lastMessageText), false)
  assert.equal(loneSurrogate.test(view[0].noteText), false)
})
