import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  buildFootprintAchievements,
  effectiveOrderDate,
  FOOTPRINT_POSTER,
  normalizeOrderCount,
  summarizeFootprint
} from '../miniprogram/utils/footprint'

const NOW = new Date(2026, 11, 15, 10, 0, 0)

const ORDERS = [
  {
    id: 'a',
    status: 'completed',
    scheduledDate: '2026-12-14',
    amount: 30,
    rating: 3,
    items: [{ name: '红烧肉', qty: 2, price: 15 }]
  },
  {
    id: 'b',
    status: 'completed',
    scheduledDate: '2026-12-15',
    amount: 20,
    rating: 2,
    items: [{ name: '番茄炒蛋', qty: 1, price: 20 }]
  },
  {
    id: 'future',
    status: 'pending',
    scheduledDate: '2026-12-16',
    amount: 99,
    items: [{ name: '红烧肉', qty: 5, price: 10 }]
  },
  {
    id: 'cancelled',
    status: 'cancelled',
    scheduledDate: '2026-12-10',
    amount: 100,
    items: [{ name: '红烧肉', qty: 9, price: 10 }]
  },
  {
    id: 'last',
    status: 'completed',
    scheduledDate: '2026-11-20',
    amount: 40,
    rating: 2,
    items: [
      { name: '红烧肉', qty: 1, price: 40 },
      { name: '清蒸鱼', qty: 3, price: 12 }
    ]
  }
]

test('effectiveOrderDate 优先用餐日期，缺失时回退下单日期', () => {
  assert.equal(effectiveOrderDate({ scheduledDate: '2026-12-01' }), '2026-12-01')
  const ts = new Date(2026, 10, 30, 23, 30).getTime()
  assert.equal(effectiveOrderDate({ createdAt: ts }), '2026-11-30')
  assert.equal(effectiveOrderDate({}), '')
  assert.equal(effectiveOrderDate(null), '')
  assert.equal(effectiveOrderDate({ createdAt: 'bad' }), '')
})

test('summarizeFootprint 本月口径：排除未来预订与取消单', () => {
  const sum = summarizeFootprint(ORDERS, NOW, 0)
  assert.equal(sum.monthOffset, 0)
  assert.equal(sum.monthLabel, '本月')
  assert.equal(sum.monthText, '2026 年 12 月')
  assert.equal(sum.monthOrders, 2)
  assert.equal(sum.monthSpend, 50)
  assert.equal(sum.favorite, '红烧肉')
  assert.equal(sum.topDishes.length, 2)
  assert.equal(sum.topDishes[0].name, '红烧肉')
  assert.equal(sum.topDishes[0].qty, 2)
  assert.equal(sum.topDishes[0].amount, 30)
  assert.equal(sum.topDishes[1].name, '番茄炒蛋')
  assert.equal(sum.ratedCount, 2)
  assert.equal(sum.avgRating, 2.5)
  assert.equal(sum.streakDays, 2)
  assert.equal(sum.currentOrders, 2)
  assert.equal(sum.currentRatedCount, 2)
  assert.equal(sum.currentStreakDays, 2)
})

test('summarizeFootprint 上月口径：最常点按查看月份统计，成就仍按当前月', () => {
  const sum = summarizeFootprint(ORDERS, NOW, 1)
  assert.equal(sum.monthOffset, 1)
  assert.equal(sum.monthLabel, '上月')
  assert.equal(sum.monthText, '2026 年 11 月')
  assert.equal(sum.monthOrders, 1)
  assert.equal(sum.monthSpend, 40)
  assert.equal(sum.favorite, '清蒸鱼')
  assert.equal(sum.topDishes[0].name, '清蒸鱼')
  assert.equal(sum.topDishes[0].qty, 3)
  assert.equal(sum.topDishes[0].amount, 36)
  assert.equal(sum.ratedCount, 1)
  assert.equal(sum.avgRating, 2)
  assert.equal(sum.streakDays, 1)
  // 成就进度不随查看月份跳动
  assert.equal(sum.currentOrders, 2)
  assert.equal(sum.currentRatedCount, 2)
  assert.equal(sum.currentStreakDays, 2)
})

test('跨年时上月为去年 12 月', () => {
  const jan = new Date(2027, 0, 3, 9, 0, 0)
  const sum = summarizeFootprint(
    [
      {
        status: 'completed',
        scheduledDate: '2026-12-31',
        amount: 10,
        items: [{ name: '饺子', qty: 1, price: 10 }]
      }
    ],
    jan,
    1
  )
  assert.equal(sum.monthText, '2026 年 12 月')
  assert.equal(sum.monthOrders, 1)
  assert.equal(sum.favorite, '饺子')
  assert.equal(sum.currentOrders, 0)
})

test('连吃天数取最长连续，同一天多单不叠加，取消单不计', () => {
  const orders = [
    { status: 'completed', scheduledDate: '2026-12-01' },
    { status: 'completed', scheduledDate: '2026-12-01' },
    { status: 'completed', scheduledDate: '2026-12-02' },
    { status: 'completed', scheduledDate: '2026-12-03' },
    { status: 'cancelled', scheduledDate: '2026-12-04' },
    { status: 'completed', scheduledDate: '2026-12-05' },
    { status: 'completed', scheduledDate: '2026-12-06' }
  ]
  const sum = summarizeFootprint(orders, NOW, 0)
  assert.equal(sum.streakDays, 3)
  assert.equal(sum.monthOrders, 6)
})

test('异常数据容错：非数组条目/坏金额/坏条目字段', () => {
  const orders = [
    null,
    { status: 'completed', scheduledDate: '2026-12-02', amount: 'abc', items: 'bad' },
    {
      status: 'completed',
      scheduledDate: '2026-12-02',
      amount: 0.1,
      items: [{ name: '神秘菜', qty: 2, price: 'x' }, { name: '坏数量', qty: 'y', price: 5 }, null]
    },
    { status: 'completed', scheduledDate: '2026-12-03', amount: 0.2, items: [] }
  ]
  const sum = summarizeFootprint(orders, NOW, 0)
  assert.equal(sum.monthOrders, 3)
  assert.equal(sum.monthSpend, 0.3)
  assert.equal(sum.favorite, '神秘菜')
  assert.equal(sum.topDishes[0].name, '神秘菜')
  assert.equal(sum.topDishes[0].qty, 2)
  assert.equal(sum.topDishes[0].amount, 0)
  assert.equal(sum.topDishes[1].name, '坏数量')
  assert.equal(sum.topDishes[1].qty, 0)
  assert.equal(sum.ratedCount, 0)
  assert.equal(sum.avgRating, 0)
  assert.equal(summarizeFootprint(null as any, NOW, 0).monthOrders, 0)
})

test('无 scheduledDate 的老订单按下单时间归月', () => {
  const ts = new Date(2026, 11, 15, 8, 0).getTime()
  const sum = summarizeFootprint(
    [{ status: 'completed', createdAt: ts, amount: 12, items: [{ name: '豆浆', qty: 1, price: 12 }] }],
    NOW,
    0
  )
  assert.equal(sum.monthOrders, 1)
  assert.equal(sum.favorite, '豆浆')
  assert.equal(sum.monthSpend, 12)
})

test('非法日历日期不参与归月与连吃：回退下单时间，都非法则不计', () => {
  const ts = new Date(2026, 11, 15, 8, 0).getTime()
  assert.equal(effectiveOrderDate({ scheduledDate: '2026-02-31' }), '')
  assert.equal(effectiveOrderDate({ scheduledDate: '2026-12-01' }), '2026-12-01')
  assert.equal(effectiveOrderDate({ scheduledDate: '2026-13-01' }), '')
  assert.equal(effectiveOrderDate({ scheduledDate: '2026-99-99' }), '')
  // 2 月 31 日这类被 Date 翻滚的日期不能污染当天归月，能回退到 createdAt
  assert.equal(
    effectiveOrderDate({ scheduledDate: '2026-02-31', createdAt: ts }),
    '2026-12-15'
  )
  const sum = summarizeFootprint(
    [
      { status: 'completed', scheduledDate: '2026-02-31', amount: 10 },
      { status: 'completed', scheduledDate: '2026-12-14', amount: 10 },
      { status: 'completed', scheduledDate: '2026-12-12', amount: 10 },
      { status: 'completed', scheduledDate: '2026-02-31', createdAt: ts, amount: 10 }
    ],
    NOW,
    0
  )
  // 12-14、12-12 与回退到 12-15 的那单计入本月；另一条无法解析的坏日期被忽略
  assert.equal(sum.monthOrders, 3)
  assert.equal(sum.monthSpend, 30)
  // 12-12 与 12-14~12-15 两段，最长连吃 2 天
  assert.equal(sum.streakDays, 2)
})

test('负数量/负价格不进榜单与进度条，barPercent 相对榜首计算', () => {
  const sum = summarizeFootprint(
    [
      {
        status: 'completed',
        scheduledDate: '2026-12-14',
        amount: 50,
        items: [
          { name: '招牌饭', qty: 4, price: 10 },
          { name: '小菜', qty: 2, price: 5 },
          { name: '脏数据', qty: -3, price: 10 },
          { name: '脏价格', qty: 1, price: -8 }
        ]
      }
    ],
    NOW,
    0
  )
  assert.equal(sum.topDishes[0].barPercent, 100)
  assert.equal(sum.topDishes[1].barPercent, 50)
  const dirtyQty = sum.topDishes.find(dish => dish.name === '脏数据')
  const dirtyPrice = sum.topDishes.find(dish => dish.name === '脏价格')
  assert.ok(dirtyQty && dirtyQty.qty === 0 && dirtyQty.amount === 0 && dirtyQty.barPercent === 0)
  assert.ok(dirtyPrice && dirtyPrice.qty === 1 && dirtyPrice.amount === 0 && dirtyPrice.barPercent === 25)
  const empty = summarizeFootprint([], NOW, 0)
  assert.equal(empty.topDishes.length, 0)
})

test('成就列表：总数非数值回落 0，最常点哨兵文案不算解锁', () => {
  const summary = summarizeFootprint(ORDERS, NOW, 0)
  const list = buildFootprintAchievements({
    totalOrders: 'abc',
    summary,
    statsFavorite: '还没点过'
  })
  assert.equal(list.length, 7)
  assert.deepEqual(
    list.map(item => item.key),
    ['first', 'regular', 'month', 'streak', 'rater', 'king', 'favorite']
  )
  assert.equal(list[0].progress, '0/1')
  assert.equal(list[0].earned, false)
  assert.equal(list[1].progress, '0/10')
  assert.equal(list[2].earned, false)
  assert.equal(list[3].earned, false)
  assert.equal(list[4].progress, '1/1')
  assert.equal(list[4].earned, true)
  assert.equal(list[6].progress, '0/1')
  assert.equal(list[6].earned, false)
  // 空白哨兵同样不算；真实菜名才算
  const blank = buildFootprintAchievements({
    totalOrders: 12,
    summary: { currentOrders: 10, currentStreakDays: 3, currentRatedCount: 1 },
    statsFavorite: '  '
  })
  assert.equal(blank[0].earned, true)
  assert.equal(blank[1].progress, '10/10')
  assert.equal(blank[1].earned, true)
  assert.equal(blank[2].earned, true)
  assert.equal(blank[3].earned, true)
  assert.equal(blank[5].progress, '10/10')
  assert.equal(blank[5].earned, true)
  assert.equal(blank[6].earned, false)
  const real = buildFootprintAchievements({
    totalOrders: 2.9,
    summary: null as any,
    statsFavorite: '红烧肉'
  })
  assert.equal(real[0].progress, '1/1')
  assert.equal(real[1].progress, '2/10')
  assert.equal(real[6].earned, true)
  assert.equal(normalizeOrderCount('7'), 7)
  assert.equal(normalizeOrderCount(-3), 0)
  assert.equal(normalizeOrderCount(NaN), 0)
  assert.equal(normalizeOrderCount(Infinity), 0)
})

test('足迹海报版面：三行 C 位菜不压落款，落款不越过内边框', () => {
  const L = FOOTPRINT_POSTER
  // 字高按 ±字号/2 估算
  const labelBottom = L.rowLabelY + 12
  const firstRowTop = L.rowStartY - L.rowFontSize / 2
  assert.ok(labelBottom < firstRowTop, `C 位菜标题底 ${labelBottom} 压到第一行 ${firstRowTop}`)
  const lastRowBottom =
    L.rowStartY + (L.maxRows - 1) * L.rowGap + L.rowFontSize / 2
  const footerTop = L.height - L.footerOffsetY - L.footerFontSize / 2
  const footerBottom = L.height - L.footerOffsetY + L.footerFontSize / 2
  assert.ok(lastRowBottom < footerTop, `最后一行菜底 ${lastRowBottom} 压到落款顶 ${footerTop}`)
  const innerBorderBottom = L.height - L.border - L.borderWidth / 2
  assert.ok(footerBottom < innerBorderBottom, `落款底 ${footerBottom} 越过内边框 ${innerBorderBottom}`)
  // 行文字在内容宽度内：x∈[48, 600-48]
  assert.ok(L.padding * 2 < L.width)
})
