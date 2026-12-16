import type { KitchenReport } from '../services/types'

export type ReportCategorySort = 'revenue' | 'qty'
export type ReportHealthFilter = 'missing' | 'low' | 'soldout' | 'off' | 'cost'

export interface ReportHealth {
  total: number
  lowStockThreshold: number
  noRecipe: number
  soldout: number
  off: number
  lowStock: number
  noCost: number
}

export interface ReportBarView {
  date: string
  label: string
  amount: number
  height: number
  showLabel: boolean
}

export interface ReportCategoryStat {
  id: string
  name: string
  qty: number
  revenue: number
  cost: number | null
  profit: number | null
  margin: number | null
}

export interface ReportCompare {
  thisRevenue: number
  prevRevenue: number
  thisCount: number
  prevCount: number
  revenueDelta: number | null
  countDelta: number | null
  revenueText: string
  countText: string
  trend: 'up' | 'down' | 'flat'
}

export interface ReportMonthCompare {
  revenue: number
  orders: number
  rangeText: string
  text: string
  trend: 'up' | 'down' | 'flat'
}

export interface ReportMonthGoal {
  monthlyGoal: number
  monthGoalPercent: number
  monthGoalText: string
}

const REPORT_MEALS = ['breakfast', 'lunch', 'dinner']
const REPORT_HEALTH_FILTERS: ReportHealthFilter[] = [
  'missing',
  'low',
  'soldout',
  'off',
  'cost'
]

function isPlainObject(value: any): boolean {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function asText(value: any): string {
  return value === null || value === undefined ? '' : String(value)
}

function finiteNumber(value: any, fallback = 0): number {
  const num = Number(value)
  return isFinite(num) ? num : fallback
}

function nonNegative(value: any): number {
  return Math.max(0, finiteNumber(value, 0))
}

function nullableNumber(value: any): number | null {
  if (value === null || value === undefined || value === '') {
    return null
  }
  const num = Number(value)
  return isFinite(num) ? num : null
}

export function parseReportHealthFilter(value: any): ReportHealthFilter | null {
  const key = asText(value)
  return REPORT_HEALTH_FILTERS.indexOf(key as ReportHealthFilter) > -1
    ? (key as ReportHealthFilter)
    : null
}

export function normalizeReportCategories(
  categories: any
): Record<string, string> {
  const map: Record<string, string> = {}
  ;(Array.isArray(categories) ? categories : []).forEach((item: any) => {
    if (!isPlainObject(item)) {
      return
    }
    const id = asText(item.id).trim()
    const name = asText(item.name).trim()
    if (!id || !name) {
      return
    }
    map[id] = name
  })
  return map
}

export function normalizeReportDishes(dishes: any): any[] {
  return (Array.isArray(dishes) ? dishes : []).filter(isPlainObject)
}

export function normalizeLowStockThreshold(business: any): number {
  if (!isPlainObject(business)) {
    return 3
  }
  const value = Number(business.lowStockThreshold)
  return isFinite(value) && value >= 0 && value <= 99
    ? Math.floor(value)
    : 3
}

export function buildReportHealth(
  dishesInput: any,
  business: any
): ReportHealth {
  const dishes = normalizeReportDishes(dishesInput)
  const lowStockThreshold = normalizeLowStockThreshold(business)
  return {
    total: dishes.length,
    lowStockThreshold,
    noRecipe: dishes.filter(dish => !dish.recipe).length,
    soldout: dishes.filter(
      dish => dish.status === 'soldout' || dish.stock === 0
    ).length,
    off: dishes.filter(dish => dish.status === 'off').length,
    lowStock: dishes.filter(
      dish =>
        dish.status === 'on' &&
        typeof dish.stock === 'number' &&
        isFinite(dish.stock) &&
        dish.stock >= 0 &&
        dish.stock <= lowStockThreshold
    ).length,
    noCost: dishes.filter(dish => !(Number(dish.cost) > 0)).length
  }
}

export function normalizeReportPayload(
  report: any,
  fallbackDays = 30
): KitchenReport {
  if (!isPlainObject(report)) {
    throw new Error('月报数据异常')
  }
  const daily = (Array.isArray(report.daily) ? report.daily : [])
    .filter(isPlainObject)
    .map((day: any) => ({
      date: asText(day.date),
      label: asText(day.label),
      amount: nonNegative(day.amount),
      count: nonNegative(day.count)
    }))
  const dishRows = (Array.isArray(report.dishRows) ? report.dishRows : [])
    .filter(isPlainObject)
    .map((row: any) => ({
      id: asText(row.id),
      name: asText(row.name),
      categoryId: asText(row.categoryId),
      status: asText(row.status),
      qty: nonNegative(row.qty),
      revenue: finiteNumber(row.revenue, 0),
      cost: nullableNumber(row.cost),
      profit: nullableNumber(row.profit),
      margin: nullableNumber(row.margin)
    }))
  const topDishes = (Array.isArray(report.topDishes) ? report.topDishes : [])
    .filter(isPlainObject)
    .map((item: any) => ({
      id: asText(item.id),
      name: asText(item.name),
      qty: nonNegative(item.qty),
      revenue: finiteNumber(item.revenue, 0)
    }))
  const slowDishes = (Array.isArray(report.slowDishes) ? report.slowDishes : [])
    .filter(isPlainObject)
    .map((item: any) => ({
      id: asText(item.id),
      name: asText(item.name),
      status: asText(item.status),
      stock:
        typeof item.stock === 'number' && isFinite(item.stock)
          ? item.stock
          : null,
      qty: nonNegative(item.qty),
      revenue: finiteNumber(item.revenue, 0)
    }))
  const seenMeals: Record<string, boolean> = {}
  const mealStats: { meal: any; count: number; revenue: number }[] = []
  ;(Array.isArray(report.mealStats) ? report.mealStats : []).forEach(
    (item: any) => {
      if (!isPlainObject(item) || REPORT_MEALS.indexOf(item.meal) === -1) {
        return
      }
      if (seenMeals[item.meal]) {
        return
      }
      seenMeals[item.meal] = true
      mealStats.push({
        meal: item.meal,
        count: nonNegative(item.count),
        revenue: finiteNumber(item.revenue, 0)
      })
    }
  )
  const topTags: { name: string; count: number }[] = []
  ;(Array.isArray(report.topTags) ? report.topTags : []).forEach(
    (item: any) => {
      if (!isPlainObject(item)) {
        return
      }
      const name = asText(item.name)
      if (!name.trim()) {
        return
      }
      topTags.push({ name, count: nonNegative(item.count) })
    }
  )
  const topRatedDishes = (
    Array.isArray(report.topRatedDishes) ? report.topRatedDishes : []
  )
    .filter(isPlainObject)
    .map((item: any) => ({
      name: asText(item.name),
      avgRating: finiteNumber(item.avgRating, 0),
      ratedCount: nonNegative(item.ratedCount)
    }))
  const rawCost: any = isPlainObject(report.costStats) ? report.costStats : {}
  const costNumber = (value: any) => finiteNumber(value, 0)
  const costStats = {
    qty: costNumber(rawCost.qty),
    revenue: costNumber(rawCost.revenue),
    cost: costNumber(rawCost.cost),
    profit: costNumber(rawCost.profit),
    margin: costNumber(rawCost.margin)
  }
  const daysValue = Number(report.days)
  const days =
    Number.isInteger(daysValue) && daysValue > 0 ? daysValue : fallbackDays
  const previousMonth = isPlainObject(report.previousMonth)
    ? {
        revenue: nonNegative(report.previousMonth.revenue),
        orders: nonNegative(report.previousMonth.orders),
        startDate: asText(report.previousMonth.startDate),
        endDate: asText(report.previousMonth.endDate)
      }
    : null
  const minRatedValue = Number(report.minRatedOrders)
  return {
    days,
    startDate: asText(report.startDate),
    endDate: asText(report.endDate),
    totalOrders: nonNegative(report.totalOrders),
    cancelled: nonNegative(report.cancelled),
    completed: nonNegative(report.completed),
    revenue: finiteNumber(report.revenue, 0),
    monthRevenue: nonNegative(report.monthRevenue),
    monthOrders: nonNegative(report.monthOrders),
    previousMonth,
    avgOrder: finiteNumber(report.avgOrder, 0),
    daily,
    topDishes,
    slowDishes,
    costStats,
    dishRows,
    ratedCount: nonNegative(report.ratedCount),
    avgRating: finiteNumber(report.avgRating, 0),
    goodRate: finiteNumber(report.goodRate, 0),
    repliedRatings: nonNegative(report.repliedRatings),
    replyRate: finiteNumber(report.replyRate, 0),
    topTags,
    mealStats,
    topRatedDishes,
    minRatedOrders:
      Number.isInteger(minRatedValue) && minRatedValue > 0
        ? minRatedValue
        : 2
  }
}

export function buildCategoryStats(
  dishRowsInput: any,
  categoriesInput: any,
  sortInput: any
): ReportCategoryStat[] {
  const categoryName = normalizeReportCategories(categoriesInput)
  const rows = (Array.isArray(dishRowsInput) ? dishRowsInput : []).filter(
    isPlainObject
  )
  const sort: ReportCategorySort = sortInput === 'qty' ? 'qty' : 'revenue'
  const categoryMap: Record<string, any> = {}
  rows.forEach((row: any) => {
    const id = asText(row.categoryId)
    if (!id || !categoryName[id]) {
      return
    }
    if (!categoryMap[id]) {
      categoryMap[id] = {
        id,
        name: categoryName[id],
        qty: 0,
        revenue: 0,
        cost: 0,
        profit: 0,
        costQty: 0,
        costComplete: true
      }
    }
    const item = categoryMap[id]
    const qty = nonNegative(row.qty)
    item.qty += qty
    item.revenue += finiteNumber(row.revenue, 0)
    if (qty > 0) {
      const cost = nullableNumber(row.cost)
      if (cost === null) {
        item.costComplete = false
      } else {
        item.cost += cost
        item.profit += finiteNumber(row.profit, 0)
        item.costQty += qty
      }
    }
  })
  return Object.keys(categoryMap)
    .map(id => {
      const item = categoryMap[id]
      const revenue = Number(item.revenue.toFixed(2))
      const hasCost = item.costComplete && item.costQty > 0 && item.cost > 0
      const cost = hasCost ? Number(item.cost.toFixed(2)) : null
      const profit = hasCost ? Number(item.profit.toFixed(2)) : null
      return {
        id: item.id,
        name: item.name,
        qty: item.qty,
        revenue,
        cost,
        profit,
        margin:
          hasCost && revenue > 0
            ? Math.round((profit / revenue) * 100)
            : null
      }
    })
    .filter(item => item.qty > 0)
    .sort((a, b) =>
      sort === 'qty'
        ? b.qty - a.qty || b.revenue - a.revenue
        : b.revenue - a.revenue || b.qty - a.qty
    )
}

export function buildDailyBars(
  dailyInput: any
): { bars: ReportBarView[]; maxAmount: number } {
  const daily = (Array.isArray(dailyInput) ? dailyInput : []).filter(
    isPlainObject
  )
  const maxAmount = Math.max(
    0,
    ...daily.map((day: any) => nonNegative(day.amount))
  )
  const scale = Math.max(1, maxAmount)
  const bars = daily.map((day: any, index: number) => {
    const amount = nonNegative(day.amount)
    return {
      date: asText(day.date),
      label: asText(day.label),
      amount,
      height: amount > 0 ? Math.max(6, Math.round((amount / scale) * 100)) : 3,
      showLabel: index % 5 === 0 || index === daily.length - 1
    }
  })
  return { bars, maxAmount }
}

export function buildReportCompare(
  dailyInput: any,
  daysInput: any
): ReportCompare | null {
  const days = Number(daysInput)
  if (days === 7) {
    return null
  }
  const daily = (Array.isArray(dailyInput) ? dailyInput : [])
    .filter(isPlainObject)
    .map((day: any) => ({
      amount: finiteNumber(day.amount, 0),
      count: nonNegative(day.count)
    }))
  const lastWeek = daily.slice(-7)
  const prevWeek = daily.slice(-14, -7)
  const sumAmount = (list: any[]) =>
    Number(
      list
        .reduce((sum, day) => sum + finiteNumber(day.amount, 0), 0)
        .toFixed(2)
    )
  const sumCount = (list: any[]) =>
    list.reduce((sum, day) => sum + nonNegative(day.count), 0)
  const thisRevenue = sumAmount(lastWeek)
  const prevRevenue = sumAmount(prevWeek)
  const thisCount = sumCount(lastWeek)
  const prevCount = sumCount(prevWeek)
  const percent = (now: number, before: number) =>
    before > 0 ? Math.round(((now - before) / before) * 100) : null
  const revenueDelta = percent(thisRevenue, prevRevenue)
  const countDelta = percent(thisCount, prevCount)
  const trend = (delta: number | null): 'up' | 'down' | 'flat' =>
    delta === null ? 'flat' : delta > 0 ? 'up' : delta < 0 ? 'down' : 'flat'
  return {
    thisRevenue,
    prevRevenue,
    thisCount,
    prevCount,
    revenueDelta,
    countDelta,
    revenueText:
      revenueDelta === null
        ? prevRevenue > 0 || thisRevenue === 0
          ? '持平'
          : '上周还没有营收'
        : `比上周 ${revenueDelta > 0 ? '+' : ''}${revenueDelta}%`,
    countText:
      countDelta === null
        ? prevCount > 0 || thisCount === 0
          ? '持平'
          : '上周还没有订单'
        : `比上周 ${countDelta > 0 ? '+' : ''}${countDelta}%`,
    trend: trend(revenueDelta)
  }
}

export function buildMonthGoal(
  business: any,
  monthRevenueInput: any
): ReportMonthGoal {
  const goalValue = Number(
    isPlainObject(business) ? business.monthlyGoal : undefined
  )
  const monthlyGoal =
    isFinite(goalValue) && goalValue >= 0 && goalValue <= 999999
      ? Math.floor(goalValue)
      : 0
  const monthRevenue = nonNegative(monthRevenueInput)
  const monthGoalPercent =
    monthlyGoal > 0
      ? Math.max(
          0,
          Math.min(100, Math.round((monthRevenue / monthlyGoal) * 100))
        )
      : 0
  const monthGoalText =
    monthlyGoal > 0
      ? monthRevenue >= monthlyGoal
        ? '本月达标啦 🎉'
        : `还差 ¥${Number((monthlyGoal - monthRevenue).toFixed(2))}`
      : ''
  return { monthlyGoal, monthGoalPercent, monthGoalText }
}

export function buildMonthCompare(
  previousMonthInput: any,
  monthRevenueInput: any
): ReportMonthCompare | null {
  if (!isPlainObject(previousMonthInput)) {
    return null
  }
  const monthRevenue = nonNegative(monthRevenueInput)
  const prevRevenue = nonNegative(previousMonthInput.revenue)
  const delta =
    prevRevenue > 0
      ? Math.round(((monthRevenue - prevRevenue) / prevRevenue) * 100)
      : null
  const rangeText = `${asText(previousMonthInput.startDate).slice(
    5
  )} - ${asText(previousMonthInput.endDate).slice(5)}`
  return {
    revenue: prevRevenue,
    orders: nonNegative(previousMonthInput.orders),
    rangeText,
    text:
      delta === null
        ? prevRevenue === 0 && monthRevenue === 0
          ? '持平'
          : '上月同期还没有营收'
        : `较上月同期 ${delta > 0 ? '+' : ''}${delta}%`,
    trend: delta === null ? 'flat' : delta > 0 ? 'up' : delta < 0 ? 'down' : 'flat'
  }
}
