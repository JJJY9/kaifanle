import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  WEEK_POSTER,
  beijingMealAt,
  beijingMinutesOfDay,
  buildBookedKeys,
  buildWeekText,
  buildWeekView,
  isPastDeadline,
  weekPosterClosedText,
  weekPosterDayTitle,
  weekPosterMealText
} from '../miniprogram/utils/week-view'

const MEALS = ['breakfast', 'lunch', 'dinner']

function pad(n: number): string {
  return String(n).padStart(2, '0')
}

function weekdayOf(date: string): number {
  const ts = Date.parse(date + 'T00:00:00+08:00')
  return new Date(ts + 8 * 60 * 60 * 1000).getUTCDay()
}

function weekDates(start: string, count = 7): string[] {
  const base = Date.parse(start + 'T00:00:00+08:00')
  const dates: string[] = []
  for (let i = 0; i < count; i++) {
    const d = new Date(base + i * 24 * 60 * 60 * 1000 + 8 * 60 * 60 * 1000)
    dates.push(
      `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`
    )
  }
  return dates
}

function makeDish(id: string, overrides: any = {}) {
  return Object.assign(
    {
      id,
      name: id,
      price: 10,
      status: 'on',
      meals: ['breakfast', 'lunch', 'dinner'],
      stock: -1
    },
    overrides
  )
}

function makeMenu(date: string, meal: string, dishIds: string[], open = true) {
  return { exists: true, date, meal, dishIds, open }
}

function makeBusiness(overrides: any = {}) {
  return Object.assign(
    {
      breakfast: { open: true, deadline: '09:30' },
      lunch: { open: true, deadline: '12:00' },
      dinner: { open: true, deadline: '20:00' },
      closedNote: '今天休息，明天见',
      closedDates: [] as string[],
      weeklyClosed: [] as number[]
    },
    overrides
  )
}

function makeWeek(
  start: string,
  menuSpec: Record<string, any> = {},
  daysOverride?: any
) {
  const dates = weekDates(start)
  return {
    startDate: dates[0],
    endDate: dates[dates.length - 1],
    days: (daysOverride
      ? daysOverride(dates)
      : dates.map(date => ({
          date,
          weekday: weekdayOf(date),
          menus: MEALS.map(
            meal =>
              menuSpec[`${date}::${meal}`] || {
                exists: false,
                date,
                meal,
                dishIds: [],
                open: true
              }
          )
        }))) as any
  }
}

test('buildWeekView 正常一周：今天/明天/后天标记、已排菜单、暂停接单与开火状态', () => {
  const start = '2026-12-16'
  const dates = weekDates(start)
  const dishes = [
    makeDish('d1'),
    makeDish('d2', { status: 'soldout', stock: 0 }),
    makeDish('d3', { status: 'off' }),
    makeDish('d4', { meals: ['breakfast'] })
  ]
  const week = makeWeek(start, {
    [`${dates[0]}::lunch`]: makeMenu(dates[0], 'lunch', ['d1', 'd2']),
    [`${dates[0]}::dinner`]: makeMenu(dates[0], 'dinner', ['d1'], false),
    [`${dates[1]}::lunch`]: makeMenu(dates[1], 'lunch', ['d1', 'd2'])
  })
  const view = buildWeekView({
    week,
    dishes,
    business: makeBusiness({ breakfast: { open: false, deadline: '09:30' } }),
    isAdmin: false,
    orders: [],
    specialDays: { today: dates[0], windowDays: 7, days: [] },
    nowMinutes: 12 * 60
  })
  assert.equal(view.rangeText, '12月16日 - 12月22日')
  assert.equal(view.showEmpty, false)
  assert.equal(view.days.length, 7)
  const today = view.days[0]
  assert.equal(today.isToday, true)
  assert.equal(today.relativeTag, '')
  assert.equal(view.days[1].relativeTag, '明天')
  assert.equal(view.days[2].relativeTag, '后天')
  assert.equal(view.days[3].relativeTag, '')
  assert.equal(today.weekText, '周三')
  assert.equal(today.monthText, '12月')
  assert.equal(today.dayNum, '16')
  const [breakfast, lunch, dinner] = today.meals
  assert.equal(breakfast.state, 'off')
  assert.equal(breakfast.stateText, '休息')
  assert.equal(breakfast.bookable, false)
  assert.equal(lunch.state, 'ready')
  assert.equal(lunch.stateText, '2 道')
  assert.equal(lunch.isNow, true)
  assert.equal(lunch.bookable, true)
  assert.equal(lunch.dishes.length, 2)
  assert.equal(lunch.dishes[0].soldout, false)
  assert.equal(lunch.dishes[1].soldout, true)
  assert.equal(dinner.state, 'unopened')
  assert.equal(dinner.stateText, '暂停接单')
  assert.equal(dinner.bookable, false)
  assert.equal(dinner.dishes.length, 1)
  // 明天：不是今天，不标售罄也不算「现在」
  const tomorrowLunch = view.days[1].meals[1]
  assert.equal(tomorrowLunch.state, 'ready')
  assert.equal(tomorrowLunch.isNow, false)
  assert.equal(tomorrowLunch.dishes[1].soldout, false)
})

test('buildWeekView 截单只影响今天且仅在超过截单分钟后生效', () => {
  const start = '2026-12-16'
  const dates = weekDates(start)
  const week = makeWeek(start, {
    [`${dates[0]}::lunch`]: makeMenu(dates[0], 'lunch', ['d1']),
    [`${dates[1]}::lunch`]: makeMenu(dates[1], 'lunch', ['d1'])
  })
  const base = {
    week,
    dishes: [makeDish('d1')],
    business: makeBusiness(),
    isAdmin: false,
    orders: [],
    specialDays: null
  }
  const atDeadline = buildWeekView({ ...base, nowMinutes: 12 * 60 })
  assert.equal(atDeadline.days[0].meals[1].state, 'ready')
  const past = buildWeekView({ ...base, nowMinutes: 12 * 60 + 1 })
  assert.equal(past.days[0].meals[1].state, 'cutoff')
  assert.equal(past.days[0].meals[1].stateText, '已截单')
  assert.equal(past.days[0].meals[1].bookable, false)
  assert.equal(past.days[0].meals[1].dishes.length, 1)
  assert.equal(past.days[1].meals[1].state, 'ready')
  // 截单时间配置缺失不算截单
  const noDeadline = buildWeekView({
    ...base,
    business: makeBusiness({ lunch: { open: true, deadline: '' } }),
    nowMinutes: 23 * 60
  })
  assert.equal(noDeadline.days[0].meals[1].state, 'ready')
})

test('buildWeekView 缺失/不可用/0 道/超 4 道折叠', () => {
  const start = '2026-12-16'
  const dates = weekDates(start)
  const dishes = [
    makeDish('d1'),
    makeDish('d2', { status: 'off' }),
    makeDish('d3', { meals: ['breakfast'] }),
    makeDish('d4'),
    makeDish('d5'),
    makeDish('d6')
  ]
  const week = makeWeek(start, {
    // 今天午餐：全部不可用
    [`${dates[0]}::lunch`]: makeMenu(dates[0], 'lunch', ['d2', 'd3', 'gone']),
    // 今天晚餐：0 道
    [`${dates[0]}::dinner`]: makeMenu(dates[0], 'dinner', []),
    // 明天午餐：6 道 → 展示 4 道 + 2 道折叠
    [`${dates[1]}::lunch`]: makeMenu(dates[1], 'lunch', [
      'd1',
      'd4',
      'd5',
      'd6',
      'd1',
      'gone'
    ])
  })
  const view = buildWeekView({
    week,
    dishes,
    business: makeBusiness(),
    isAdmin: false,
    orders: [],
    specialDays: null,
    nowMinutes: 12 * 60
  })
  const today = view.days[0]
  assert.equal(today.meals[1].state, 'unavailable')
  assert.equal(today.meals[1].stateText, '暂不可用')
  assert.equal(today.meals[1].hint, '3 道菜暂不可用')
  assert.equal(today.meals[1].dishes.length, 0)
  assert.equal(today.meals[1].bookable, false)
  assert.equal(today.meals[2].state, 'zero')
  assert.equal(today.meals[2].stateText, '0 道菜')
  assert.equal(today.meals[2].hint, '这一餐还没安排')
  // 未排菜单：给出默认可选数（在售且供应早餐的 d1/d3/d4/d5/d6，不含下架的 d2）
  const todayBreakfast = today.meals[0]
  assert.equal(todayBreakfast.state, 'empty')
  assert.equal(todayBreakfast.stateText, '未排菜单')
  assert.equal(todayBreakfast.hint, '默认 5 道可选')
  assert.equal(todayBreakfast.bookable, false)
  const tomorrowLunch = view.days[1].meals[1]
  // 重复的 d1 只展示一次，缺失的 gone 计入 hint
  assert.deepEqual(
    tomorrowLunch.dishes.map((dish: any) => dish.id),
    ['d1', 'd4', 'd5', 'd6']
  )
  assert.equal(tomorrowLunch.moreCount, 0)
  assert.equal(tomorrowLunch.hint, '1 道暂不可用')
  assert.equal(tomorrowLunch.stateText, '4 道')
})

test('buildWeekView 超过 4 道菜折叠为 moreCount，管理员空菜单提示不同', () => {
  const start = '2026-12-16'
  const dates = weekDates(start)
  const dishes = ['a', 'b', 'c', 'd', 'e', 'f'].map(id => makeDish(id))
  const week = makeWeek(start, {
    [`${dates[0]}::lunch`]: makeMenu(dates[0], 'lunch', [
      'a',
      'b',
      'c',
      'd',
      'e',
      'f'
    ]),
    [`${dates[0]}::dinner`]: makeMenu(dates[0], 'dinner', [])
  })
  const view = buildWeekView({
    week,
    dishes,
    business: makeBusiness(),
    isAdmin: true,
    orders: [],
    specialDays: null,
    nowMinutes: 8 * 60
  })
  const lunch = view.days[0].meals[1]
  assert.equal(lunch.dishes.length, 4)
  assert.equal(lunch.moreCount, 2)
  assert.equal(lunch.stateText, '6 道')
  assert.equal(view.days[0].meals[2].hint, '去排菜单看看')
})

test('buildWeekView 休息日、固定休息、特殊日子与跨年区间', () => {
  const start = '2026-12-29'
  const dates = weekDates(start)
  assert.equal(dates[0], '2026-12-29')
  assert.equal(dates[6], '2027-01-04')
  const closedWeekday = weekdayOf('2027-01-01')
  const week = makeWeek(start, {
    [`${dates[0]}::lunch`]: makeMenu(dates[0], 'lunch', ['d1'])
  })
  const view = buildWeekView({
    week,
    dishes: [makeDish('d1')],
    business: makeBusiness({
      closedNote: '元旦休假',
      closedDates: ['2026-12-30'],
      weeklyClosed: [closedWeekday]
    }),
    isAdmin: false,
    orders: [],
    specialDays: {
      today: dates[0],
      windowDays: 7,
      days: [
        { kind: 'birthday', date: '2027-01-02', days: 4 },
        { kind: 'anniversary', date: '2026-12-31', days: 2 },
        { kind: 'birthday', date: '', days: 0 } as any,
        null as any
      ]
    },
    nowMinutes: 12 * 60
  })
  assert.equal(view.rangeText, '2026-12-29 - 2027-01-04')
  assert.equal(view.days[1].closed, true)
  assert.equal(view.days[1].closedNote, '元旦休假')
  assert.deepEqual(view.days[1].meals, [])
  const weeklyClosedDay = view.days.find(
    day => day.date === '2027-01-01'
  ) as any
  assert.equal(weeklyClosedDay.closed, true)
  assert.equal(view.days[2].specialText, '纪念日')
  assert.equal(view.days[2].specialIcon, '💗')
  assert.equal(view.days[4].specialText, '生日')
  assert.equal(view.days[4].specialIcon, '🎂')
  assert.equal(view.days[0].specialText, '')
})

test('buildBookedKeys：忽略取消单与畸形订单，缺 scheduledDate 按创建当天归属', () => {
  const created = new Date(2026, 11, 17, 12, 0, 0).getTime()
  const orders: any[] = [
    { status: 'pending', meal: 'lunch', scheduledDate: '2026-12-16' },
    { status: 'cancelled', meal: 'lunch', scheduledDate: '2026-12-16' },
    { status: 'cancelled', meal: 'dinner', scheduledDate: '2026-12-16' },
    { status: 'completed', meal: 'dinner', createdAt: created },
    { status: 'pending', meal: 'supper', scheduledDate: '2026-12-16' },
    { status: 'pending', meal: 'breakfast', createdAt: 'bad' },
    { status: 'pending', meal: 'breakfast', scheduledDate: 'not-a-date' },
    null,
    'oops'
  ]
  const keys = buildBookedKeys(orders)
  assert.deepEqual(Object.keys(keys).sort(), [
    '2026-12-16::lunch',
    '2026-12-17::dinner'
  ])
  assert.deepEqual(buildBookedKeys(null), {})
  assert.deepEqual(buildBookedKeys('x' as any), {})

  const start = '2026-12-16'
  const dates = weekDates(start)
  const week = makeWeek(start, {
    [`${dates[0]}::lunch`]: makeMenu(dates[0], 'lunch', ['d1']),
    [`${dates[0]}::dinner`]: makeMenu(dates[0], 'dinner', ['d1']),
    [`${dates[1]}::dinner`]: makeMenu(dates[1], 'dinner', ['d1'])
  })
  const view = buildWeekView({
    week,
    dishes: [makeDish('d1')],
    business: makeBusiness(),
    isAdmin: false,
    orders,
    specialDays: null,
    nowMinutes: 12 * 60
  })
  assert.equal(view.days[0].meals[1].booked, true)
  assert.equal(view.days[0].meals[2].booked, false)
  assert.equal(view.days[1].meals[2].booked, true)
  assert.equal(view.days[0].meals[0].booked, false)
})

test('buildWeekView 畸形数据容错：缺字段/非数组/坏日期不抛错', () => {
  const empty = buildWeekView({
    week: null,
    dishes: null,
    business: null,
    isAdmin: false,
    orders: null,
    specialDays: null,
    nowMinutes: 600
  })
  assert.deepEqual(empty.days, [])
  assert.equal(empty.showEmpty, true)
  assert.equal(empty.emptyTitle, '饭表暂时是空的')
  assert.equal(empty.rangeText, '')

  const broken = buildWeekView({
    week: {
      startDate: 'bad',
      endDate: '',
      days: [
        null,
        {},
        { date: '2026-99-99' },
        { date: '2026-12-16', weekday: 'x', menus: 'oops' },
        {
          date: '2026-12-17',
          weekday: 4,
          menus: [null, { meal: 'lunch', exists: true, dishIds: 'oops' }]
        }
      ]
    } as any,
    dishes: [null, { name: '缺 id' }, makeDish('d1')],
    business: { closedDates: 'oops', weeklyClosed: null } as any,
    isAdmin: false,
    orders: [
      { status: 'pending', meal: 'lunch', scheduledDate: '2026-12-17' }
    ] as any,
    specialDays: { days: 'oops' } as any,
    nowMinutes: 720
  })
  assert.equal(broken.days.length, 2)
  assert.equal(broken.days[0].date, '2026-12-16')
  assert.equal(broken.days[0].closed, false)
  assert.equal(broken.days[0].closedNote, '今天休息，明天见')
  assert.equal(broken.days[1].weekText, '周四')
  const lunch = broken.days[1].meals[1]
  assert.equal(lunch.state, 'zero')
  assert.equal(lunch.booked, true)
  // 坏日期/未知星期不显示周几但保留卡片
  assert.equal(broken.days[0].weekText, '')
  assert.equal(broken.days[0].isToday, false)
  // 整个入参为 null 也不抛错
  const nullInput = buildWeekView(null as any)
  assert.deepEqual(nullInput.days, [])
  assert.equal(nullInput.showEmpty, true)
})

test('buildWeekView 空态：全周休息、全餐停火、未排菜单按身份给不同文案与动作', () => {
  const start = '2026-12-16'
  const dates = weekDates(start)
  const noMenus = makeWeek(start)
  const closedAll = buildWeekView({
    week: noMenus,
    dishes: [makeDish('d1')],
    business: makeBusiness({ closedDates: dates, closedNote: '过年啦' }),
    isAdmin: true,
    orders: [],
    specialDays: null,
    nowMinutes: 720
  })
  assert.equal(closedAll.showEmpty, true)
  assert.equal(closedAll.emptyTitle, '这一周都在休息')
  assert.equal(closedAll.emptyDesc, '过年啦')
  assert.equal(closedAll.emptyAction, '去营业设置')
  assert.equal(closedAll.emptyKind, 'business')
  const closedCustomer = buildWeekView({
    week: noMenus,
    dishes: [],
    business: makeBusiness({ closedDates: dates }),
    isAdmin: false,
    orders: [],
    specialDays: null,
    nowMinutes: 720
  })
  assert.equal(closedCustomer.emptyAction, '')
  assert.equal(closedCustomer.emptyKind, '')

  const allOff = buildWeekView({
    week: noMenus,
    dishes: [],
    business: makeBusiness({
      breakfast: { open: false, deadline: '09:30' },
      lunch: { open: false, deadline: '12:00' },
      dinner: { open: false, deadline: '20:00' }
    }),
    isAdmin: true,
    orders: [],
    specialDays: null,
    nowMinutes: 720
  })
  assert.equal(allOff.showEmpty, true)
  assert.equal(allOff.emptyTitle, '这一周都在休息')

  const adminEmpty = buildWeekView({
    week: noMenus,
    dishes: [makeDish('d1')],
    business: makeBusiness(),
    isAdmin: true,
    orders: [],
    specialDays: null,
    nowMinutes: 720
  })
  assert.equal(adminEmpty.showEmpty, true)
  assert.equal(adminEmpty.emptyTitle, '这一周还没排菜单')
  assert.equal(adminEmpty.emptyAction, '去排菜单')
  assert.equal(adminEmpty.emptyKind, 'menu')
  assert.equal(adminEmpty.days.length, 7)
  const customerEmpty = buildWeekView({
    week: noMenus,
    dishes: [makeDish('d1')],
    business: makeBusiness(),
    isAdmin: false,
    orders: [],
    specialDays: null,
    nowMinutes: 720
  })
  assert.equal(customerEmpty.emptyAction, '去点餐')
  assert.equal(customerEmpty.emptyKind, 'home')
})

test('buildWeekText 文字版：头部、特别日子、休息日、等 N 道与各状态文案', () => {
  const start = '2026-12-16'
  const dates = weekDates(start)
  const dishes = ['a', 'b', 'c', 'd', 'e'].map(id => makeDish(id))
  const week = makeWeek(start, {
    [`${dates[0]}::lunch`]: makeMenu(dates[0], 'lunch', [
      'a',
      'b',
      'c',
      'd',
      'e'
    ]),
    [`${dates[0]}::dinner`]: makeMenu(dates[0], 'dinner', ['a'], false),
    [`${dates[1]}::lunch`]: makeMenu(dates[1], 'lunch', [])
  })
  const view = buildWeekView({
    week,
    dishes,
    business: makeBusiness({ closedDates: [dates[3]] }),
    isAdmin: false,
    orders: [],
    specialDays: {
      today: dates[0],
      windowDays: 7,
      days: [{ kind: 'birthday', date: dates[1], days: 1 }]
    },
    nowMinutes: 12 * 60
  })
  const text = buildWeekText(view.days, view.rangeText)
  const lines = text.split('\n')
  assert.equal(lines.length, 8)
  assert.equal(lines[0], '【张饱饭堂】本周饭表 12月16日 - 12月22日')
  assert.equal(
    lines[1],
    '12月16日 周三：早餐：未排菜单 / 午餐：a、b、c、d 等 5 道 / 晚餐：暂停接单'
  )
  assert.equal(
    lines[2],
    '12月17日 周四（🎂生日）：早餐：未排菜单 / 午餐：0 道菜 / 晚餐：未排菜单'
  )
  assert.equal(lines[4], '12月19日 周六：休息')
  assert.equal(buildWeekText([], ''), '【张饱饭堂】本周饭表')
  assert.equal(buildWeekText(null, 'x'), '【张饱饭堂】本周饭表 x')
})

test('海报文案：超出折叠补「等 N 道」，状态/标题/休息文案与卡片一致', () => {
  const base: any = {
    id: 'lunch',
    name: '午餐',
    state: 'ready',
    stateText: '6 道',
    hint: '',
    isNow: false,
    bookable: true,
    booked: false,
    dishes: [
      { id: 'a', name: '番茄牛腩', icon: '🍅', soldout: false },
      { id: 'b', name: '青椒肉丝', icon: '🌶', soldout: false },
      { id: 'c', name: '土豆丝', icon: '🥔', soldout: false },
      { id: 'd', name: '米饭', icon: '🍚', soldout: false }
    ],
    moreCount: 2
  }
  assert.equal(
    weekPosterMealText(base),
    '番茄牛腩、青椒肉丝、土豆丝、米饭 等 6 道'
  )
  assert.equal(
    weekPosterMealText({ ...base, moreCount: 0 }),
    '番茄牛腩、青椒肉丝、土豆丝、米饭'
  )
  assert.equal(
    weekPosterMealText({
      ...base,
      state: 'empty',
      stateText: '未排菜单',
      dishes: []
    }),
    '未排菜单'
  )
  assert.equal(weekPosterMealText({ ...base, state: 'cutoff', stateText: '已截单', moreCount: 0 }), '已截单')
  assert.equal(weekPosterMealText(null), '—')
  assert.equal(
    weekPosterDayTitle({
      ...base,
      weekText: '周三',
      monthText: '12月',
      dayNum: '16',
      isToday: true
    } as any),
    '周三 12月16日 · 今天'
  )
  assert.equal(
    weekPosterDayTitle({
      ...base,
      weekText: '周四',
      monthText: '12月',
      dayNum: '17',
      isToday: false
    } as any),
    '周四 12月17日'
  )
  assert.equal(
    weekPosterClosedText({ closedNote: '元旦休假' } as any),
    '休息 · 元旦休假'
  )
  assert.equal(weekPosterClosedText({} as any), '休息 · 今天不做饭')
})

test('海报版面：三餐文字留在行框内，落款不压最后一行分隔线与边框', () => {
  const L = WEEK_POSTER
  // 20px 字高按 ±10 估算，22px 落款按 ±11 估算
  const lastMealBottom = L.mealFirstY + 2 * L.mealGap + 10
  assert.ok(lastMealBottom < L.rowHeight, `最后一行餐食底 ${lastMealBottom} 越过行高 ${L.rowHeight}`)
  const titleBottom = L.titleY + 12
  const firstMealTop = L.mealFirstY - 10
  assert.ok(titleBottom <= firstMealTop, `标题底 ${titleBottom} 压到第一行餐食 ${firstMealTop}`)
  const lastRowDivider = L.rowTop + 6 * L.rowPitch + L.rowHeight
  assert.ok(
    lastRowDivider < L.height - L.border,
    '第 7 天行框超出画布边框'
  )
  const footerTop = L.height - L.footerFromBottom - 11
  const footerBottom = L.height - L.footerFromBottom + 11
  const innerBorderBottom = L.height - L.border - 4
  assert.ok(footerTop > lastRowDivider, `落款顶 ${footerTop} 压到最后一行分隔线 ${lastRowDivider}`)
  assert.ok(footerBottom < innerBorderBottom, `落款底 ${footerBottom} 越过内边框 ${innerBorderBottom}`)
})

test('北京时间工具：分钟数换算、时段划分与截单比较', () => {
  assert.equal(beijingMinutesOfDay(Date.UTC(2026, 11, 16, 4, 30)), 12 * 60 + 30)
  assert.equal(beijingMinutesOfDay(Date.UTC(2026, 11, 16, 16, 5)), 5)
  assert.equal(beijingMealAt(9 * 60 + 59), 'breakfast')
  assert.equal(beijingMealAt(10 * 60), 'lunch')
  assert.equal(beijingMealAt(14 * 60 + 59), 'lunch')
  assert.equal(beijingMealAt(15 * 60), 'dinner')
  assert.equal(isPastDeadline('12:00', 12 * 60), false)
  assert.equal(isPastDeadline('12:00', 12 * 60 + 1), true)
  assert.equal(isPastDeadline('9:30', 9 * 60 + 31), true)
  assert.equal(isPastDeadline('', 23 * 60), false)
  assert.equal(isPastDeadline('abc', 23 * 60), false)
})
