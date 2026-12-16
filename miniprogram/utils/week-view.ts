import type {
  Business,
  Dish,
  MealId,
  Order,
  SpecialDays,
  WeekMenus
} from '../services/types'
import { MEALS } from './constants'
import { dateInputString, dateLabel } from './format'
import { pickMealDishes } from './week-menu'

export interface WeekDishChip {
  id: string
  name: string
  icon: string
  soldout: boolean
}

export type WeekMealState =
  | 'ready'
  | 'empty'
  | 'zero'
  | 'unavailable'
  | 'unopened'
  | 'off'
  | 'cutoff'

export interface WeekMealRow {
  id: MealId
  name: string
  state: WeekMealState
  stateText: string
  hint: string
  isNow: boolean
  bookable: boolean
  booked: boolean
  dishes: WeekDishChip[]
  moreCount: number
}

export interface WeekDayRow {
  date: string
  weekText: string
  monthText: string
  dayNum: string
  relativeTag: string
  specialText: string
  specialIcon: string
  isToday: boolean
  closed: boolean
  closedNote: string
  meals: WeekMealRow[]
}

export type WeekEmptyKind = '' | 'menu' | 'business' | 'home'

export interface WeekViewInput {
  week: WeekMenus | null | undefined
  dishes: Dish[] | null | undefined
  business: Business | null | undefined
  isAdmin: boolean
  orders: Order[] | null | undefined
  specialDays: SpecialDays | null | undefined
  // 北京时间当日分钟数，测试可注入
  nowMinutes?: number
}

export interface WeekView {
  days: WeekDayRow[]
  rangeText: string
  showEmpty: boolean
  emptyTitle: string
  emptyDesc: string
  emptyAction: string
  emptyKind: WeekEmptyKind
}

const WEEK = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']
const MAX_CHIPS = 4
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/
const MEAL_NAME: Record<MealId, string> = {
  breakfast: '早餐',
  lunch: '午餐',
  dinner: '晚餐'
}

// 一周饭表海报固定版面（600 × 1120）：页面绘制与单测共用，防止文案越出行框/压线
export const WEEK_POSTER = {
  width: 600,
  height: 1120,
  border: 24,
  padX: 48,
  headerHeight: 130,
  rowTop: 184,
  rowPitch: 126,
  rowHeight: 118,
  rowPadX: 40,
  titleY: 28,
  closedY: 72,
  // 三餐文字中心相对行顶：最后一行 54 + 2×25 = 104，20px 字底 114 < 行高 118
  mealFirstY: 54,
  mealGap: 25,
  mealValueX: 148,
  footerFromBottom: 44
}

export function beijingMinutesOfDay(now: number = Date.now()): number {
  const d = new Date(now + 8 * 60 * 60 * 1000)
  return d.getUTCHours() * 60 + d.getUTCMinutes()
}

export function beijingMealAt(minutes: number): MealId {
  if (minutes < 10 * 60) {
    return 'breakfast'
  }
  if (minutes < 15 * 60) {
    return 'lunch'
  }
  return 'dinner'
}

export function isPastDeadline(deadline: string, minutes: number): boolean {
  const parts = String(deadline || '').split(':')
  const hour = Number(parts[0])
  const minute = Number(parts[1])
  if (!isFinite(hour) || !isFinite(minute)) {
    return false
  }
  return minutes > hour * 60 + minute
}

function monthDayText(date: string): string {
  const parts = String(date || '').split('-')
  if (parts.length !== 3) {
    return date
  }
  return `${Number(parts[1])}月${Number(parts[2])}日`
}

// 校验真实存在的日历日期，避免 2026-02-31 / 2026-99-99 被 Date 静默翻滚
function validDateKey(value: any): string {
  const text = String(value || '')
  if (!DATE_RE.test(text)) {
    return ''
  }
  const year = Number(text.slice(0, 4))
  const month = Number(text.slice(5, 7))
  const day = Number(text.slice(8, 10))
  const probe = new Date(Date.UTC(year, month - 1, day))
  if (
    probe.getUTCFullYear() !== year ||
    probe.getUTCMonth() !== month - 1 ||
    probe.getUTCDate() !== day
  ) {
    return ''
  }
  return text
}

// 已订标记：取消单不算；缺 scheduledDate 的老单按创建当天归属，畸形订单跳过
export function buildBookedKeys(
  orders: Order[] | null | undefined
): Record<string, boolean> {
  const bookedKeys: Record<string, boolean> = {}
  ;(Array.isArray(orders) ? orders : []).forEach((order: any) => {
    if (!order || typeof order !== 'object' || order.status === 'cancelled') {
      return
    }
    if (!MEALS.some(item => item.id === order.meal)) {
      return
    }
    let date = validDateKey(order.scheduledDate)
    if (!date) {
      const ts = Number(order.createdAt)
      if (!isFinite(ts) || ts <= 0) {
        return
      }
      date = dateInputString(new Date(ts))
    }
    bookedKeys[`${date}::${order.meal}`] = true
  })
  return bookedKeys
}

function buildSpecialMap(
  specialDays: SpecialDays | null | undefined
): Record<string, { text: string; icon: string }> {
  const map: Record<string, { text: string; icon: string }> = {}
  const list =
    specialDays && Array.isArray(specialDays.days) ? specialDays.days : []
  list.forEach((day: any) => {
    if (!day || typeof day !== 'object' || !day.date) {
      return
    }
    map[String(day.date).slice(-5)] = {
      text: day.kind === 'birthday' ? '生日' : '纪念日',
      icon: day.kind === 'birthday' ? '🎂' : '💗'
    }
  })
  return map
}

function buildMeal(
  menu: any,
  meal: MealId,
  dishMap: Record<string, Dish>,
  dishList: Dish[],
  setting: any,
  isToday: boolean,
  nowMeal: MealId,
  nowMinutes: number,
  isAdmin: boolean,
  date: string,
  bookedKeys: Record<string, boolean>
): WeekMealRow {
  const exists = Boolean(menu && menu.exists)
  const dishIds = exists && Array.isArray(menu.dishIds) ? menu.dishIds : []
  const { picked, missing } = pickMealDishes(dishIds, dishMap, meal)
  const eligibleCount = dishList.filter(
    dish =>
      dish.status !== 'off' &&
      Array.isArray(dish.meals) &&
      dish.meals.indexOf(meal) > -1
  ).length

  let state: WeekMealState = 'ready'
  let stateText = `${picked.length} 道`
  let hint = missing ? `${missing} 道暂不可用` : ''

  if (setting && setting.open === false) {
    state = 'off'
    stateText = '休息'
    hint = '这一餐不开火'
  } else if (!exists) {
    state = 'empty'
    stateText = '未排菜单'
    hint = eligibleCount ? `默认 ${eligibleCount} 道可选` : '暂无菜品'
  } else if (menu.open === false) {
    state = 'unopened'
    stateText = '暂停接单'
    hint = '这一餐还没开火'
  } else if (
    isToday &&
    setting &&
    isPastDeadline(setting.deadline, nowMinutes)
  ) {
    state = 'cutoff'
    stateText = '已截单'
    hint = '下次早点来'
  } else if (!picked.length) {
    state = missing ? 'unavailable' : 'zero'
    stateText = missing ? '暂不可用' : '0 道菜'
    hint = missing
      ? `${missing} 道菜暂不可用`
      : isAdmin
      ? '去排菜单看看'
      : '这一餐还没安排'
  }

  const showDishes =
    state === 'ready' || state === 'unopened' || state === 'cutoff'
  const chips: WeekDishChip[] = showDishes
    ? picked.map(dish => ({
        id: dish.id,
        name: dish.name,
        icon: dish.emoji || dish.char || '🍽',
        soldout: isToday && (dish.status === 'soldout' || dish.stock === 0)
      }))
    : []

  return {
    id: meal,
    name: MEAL_NAME[meal],
    state,
    stateText,
    hint,
    isNow: isToday && state === 'ready' && meal === nowMeal,
    bookable: state === 'ready',
    booked: Boolean(bookedKeys[`${date}::${meal}`]),
    dishes: chips.slice(0, MAX_CHIPS),
    moreCount: Math.max(0, chips.length - MAX_CHIPS)
  }
}

function buildDays(
  rawDays: any[],
  startDate: string,
  dishes: Dish[],
  business: Business | null,
  nowMeal: MealId,
  nowMinutes: number,
  isAdmin: boolean,
  bookedKeys: Record<string, boolean>,
  specialMap: Record<string, { text: string; icon: string }>
): WeekDayRow[] {
  const dishMap: Record<string, Dish> = {}
  dishes.forEach(dish => {
    dishMap[dish.id] = dish
  })
  const closedDates = Array.isArray(business && business.closedDates)
    ? business!.closedDates
    : []
  const weeklyClosed = Array.isArray(business && business.weeklyClosed)
    ? business!.weeklyClosed
    : []
  const rows: WeekDayRow[] = []
  rawDays.forEach((day: any) => {
    if (!day || typeof day !== 'object') {
      return
    }
    const date = validDateKey(day.date)
    if (!date) {
      return
    }
    const weekday = Number(day.weekday)
    const weekdayValid =
      Number.isInteger(weekday) && weekday >= 0 && weekday <= 6
    const closed =
      closedDates.indexOf(date) > -1 ||
      (weekdayValid && weeklyClosed.indexOf(weekday) > -1)
    const isToday = Boolean(startDate) && date === startDate
    const relative = dateLabel(date, startDate || undefined)
    const menus = Array.isArray(day.menus) ? day.menus : []
    const meals = closed
      ? []
      : MEALS.map(item =>
          buildMeal(
            menus.find((menu: any) => menu && menu.meal === item.id),
            item.id,
            dishMap,
            dishes,
            business ? (business as any)[item.id] : null,
            isToday,
            nowMeal,
            nowMinutes,
            isAdmin,
            date,
            bookedKeys
          )
        )
    const special = specialMap[date.slice(-5)]
    rows.push({
      date,
      weekText: weekdayValid ? WEEK[weekday] : '',
      monthText: `${Number(date.slice(5, 7))}月`,
      dayNum: String(Number(date.slice(8, 10))),
      relativeTag: relative === '明天' || relative === '后天' ? relative : '',
      specialText: special ? special.text : '',
      specialIcon: special ? special.icon : '',
      isToday,
      closed,
      closedNote: (business && business.closedNote) || '今天休息，明天见',
      meals
    })
  })
  return rows
}

export function buildWeekView(input: WeekViewInput): WeekView {
  const source: any =
    input && typeof input === 'object'
      ? input
      : ({} as WeekViewInput)
  const week: any =
    source.week && typeof source.week === 'object' ? source.week : null
  const rawDays: any[] = week && Array.isArray(week.days) ? week.days : []
  const startDate = validDateKey(week && week.startDate)
  const endDate = validDateKey(week && week.endDate)
  const dishList: Dish[] = (
    Array.isArray(source.dishes) ? source.dishes : []
  ).filter((dish: any) => dish && typeof dish === 'object' && dish.id)
  const business: Business | null =
    source.business && typeof source.business === 'object'
      ? source.business
      : null
  const isAdmin = Boolean(source.isAdmin)
  const nowMinutes =
    typeof source.nowMinutes === 'number' && isFinite(source.nowMinutes)
      ? source.nowMinutes
      : beijingMinutesOfDay()
  const nowMeal = beijingMealAt(nowMinutes)
  const bookedKeys = buildBookedKeys(source.orders)
  const specialMap = buildSpecialMap(source.specialDays)
  const days = buildDays(
    rawDays,
    startDate,
    dishList,
    business,
    nowMeal,
    nowMinutes,
    isAdmin,
    bookedKeys,
    specialMap
  )

  const allClosed = days.length > 0 && days.every(day => day.closed)
  const allRest =
    days.length > 0 &&
    days.every(
      day => day.closed || day.meals.every(meal => meal.state === 'off')
    )
  const anyMenu = rawDays.some(
    (day: any) =>
      day &&
      Array.isArray(day.menus) &&
      day.menus.some((menu: any) => menu && menu.exists)
  )
  const showEmpty = !days.length || allClosed || allRest || !anyMenu
  let emptyTitle = ''
  let emptyDesc = ''
  let emptyAction = ''
  let emptyKind: WeekEmptyKind = ''
  if (showEmpty) {
    if (allClosed || allRest) {
      emptyTitle = '这一周都在休息'
      emptyDesc = (business && business.closedNote) || '掌勺人给自己放个假'
      if (isAdmin) {
        emptyAction = '去营业设置'
        emptyKind = 'business'
      }
    } else if (!days.length) {
      emptyTitle = '饭表暂时是空的'
      emptyDesc = '下拉刷新看看'
    } else {
      emptyTitle = '这一周还没排菜单'
      emptyDesc = isAdmin
        ? '排好菜单，她就能提前看到这周吃什么'
        : '等掌勺人排好，就知道这周吃什么啦'
      emptyAction = isAdmin ? '去排菜单' : '去点餐'
      emptyKind = isAdmin ? 'menu' : 'home'
    }
  }
  let rangeText = ''
  if (startDate && endDate) {
    rangeText =
      startDate.slice(0, 4) === endDate.slice(0, 4)
        ? `${monthDayText(startDate)} - ${monthDayText(endDate)}`
        : `${startDate} - ${endDate}`
  }
  return {
    days,
    rangeText,
    showEmpty,
    emptyTitle,
    emptyDesc,
    emptyAction,
    emptyKind
  }
}

// 复制文字版：与页面卡片同一份视图数据
export function buildWeekText(
  days: WeekDayRow[] | null | undefined,
  rangeText: string
): string {
  const list = (Array.isArray(days) ? days : []).slice(0, 7)
  const range = String(rangeText || '').trim()
  const lines = [`【张饱饭堂】本周饭表${range ? ' ' + range : ''}`]
  list.forEach(day => {
    const head = `${day.monthText}${day.dayNum}日 ${day.weekText}${
      day.specialText ? `（${day.specialIcon}${day.specialText}）` : ''
    }`
    if (day.closed) {
      lines.push(`${head}：休息`)
      return
    }
    const mealParts = (day.meals || []).map(meal => {
      if (meal.state === 'ready' && (meal.dishes || []).length) {
        const names = meal.dishes.map(dish => dish.name).join('、')
        const more = meal.moreCount
          ? ` 等 ${meal.dishes.length + meal.moreCount} 道`
          : ''
        return `${meal.name}：${names}${more}`
      }
      return `${meal.name}：${meal.stateText || meal.hint || '未排'}`
    })
    lines.push(`${head}：${mealParts.join(' / ')}`)
  })
  return lines.join('\n')
}

// 海报里的一餐文案：卡片只带前 4 道菜，超出部分补「等 N 道」，不能看起来只有 4 道
export function weekPosterMealText(meal: WeekMealRow | null | undefined): string {
  if (!meal) {
    return '—'
  }
  const dishes = Array.isArray(meal.dishes) ? meal.dishes : []
  if (meal.state === 'ready' && dishes.length) {
    const names = dishes
      .map(dish => (dish && dish.name) || '')
      .filter(Boolean)
      .join('、')
    if (names) {
      const moreCount = Math.max(0, Number(meal.moreCount) || 0)
      return moreCount > 0
        ? `${names} 等 ${dishes.length + moreCount} 道`
        : names
    }
  }
  return meal.stateText || meal.hint || '—'
}

export function weekPosterDayTitle(day: WeekDayRow): string {
  return `${day.weekText} ${day.monthText}${day.dayNum}日${
    day.isToday ? ' · 今天' : ''
  }`
}

export function weekPosterClosedText(day: WeekDayRow): string {
  return `休息 · ${day.closedNote || '今天不做饭'}`
}
