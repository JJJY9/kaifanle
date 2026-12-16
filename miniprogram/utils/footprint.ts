import { dateInputString, roundMoney } from './format'

export interface FootprintDish {
  name: string
  qty: number
  amount: number
  // 相对榜首份数的进度条百分比（整数，0~100），在视图层算好避免 WXML 除零
  barPercent: number
}

export interface FootprintSummary {
  monthOffset: 0 | 1
  monthText: string
  monthLabel: '本月' | '上月'
  monthOrders: number
  monthSpend: number
  favorite: string
  topDishes: FootprintDish[]
  ratedCount: number
  avgRating: number
  streakDays: number
  currentOrders: number
  currentRatedCount: number
  currentStreakDays: number
}

export interface FootprintAchievement {
  key: string
  icon: string
  label: string
  desc: string
  progress: string
  earned: boolean
}

// 600×800 足迹海报版式：C 位菜三行与落款留出间距，落款不越过内边框（24 + 8/2 = 28）
export const FOOTPRINT_POSTER = {
  width: 600,
  height: 800,
  padding: 48,
  border: 24,
  borderWidth: 8,
  rowLabelY: 590,
  rowStartY: 630,
  rowGap: 34,
  rowFontSize: 26,
  maxRows: 3,
  // 落款中心距画布底：底边 800 - 46 + 11 = 765 < 内边框 772
  footerOffsetY: 46,
  footerFontSize: 22
}

function itemsOf(order: any): any[] {
  return Array.isArray(order && order.items) ? order.items.filter(Boolean) : []
}

// 校验真实存在的日历日期，避免 2026-02-31 / 2026-99-99 被 Date 静默翻滚后混进统计与连吃天数
function validDateKey(value: any): string {
  const text = value === null || value === undefined ? '' : String(value)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) {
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

export function effectiveOrderDate(order: any): string {
  if (order && order.scheduledDate) {
    const scheduled = validDateKey(order.scheduledDate)
    if (scheduled) {
      return scheduled
    }
  }
  const ts = Number(order && order.createdAt)
  if (!Number.isFinite(ts) || ts <= 0) {
    return ''
  }
  return dateInputString(new Date(ts))
}

function streakOf(list: any[]): number {
  const dayNumbers = Array.from(new Set(list.map(effectiveOrderDate)))
    .filter(date => /^\d{4}-\d{2}-\d{2}$/.test(date))
    .map(date => {
      const parts = date.split('-').map(Number)
      return Date.UTC(parts[0], parts[1] - 1, parts[2]) / 86400000
    })
    .filter(day => Number.isFinite(day))
    .sort((a, b) => a - b)
  let best = 0
  let run = 0
  let previous = -2
  dayNumbers.forEach(day => {
    run = day === previous + 1 ? run + 1 : 1
    previous = day
    best = Math.max(best, run)
  })
  return best
}

// 非负整数计数：字符串数字可接受，NaN/负数/放大值回落 0 或向下取整
export function normalizeOrderCount(value: any): number {
  const n = Number(value)
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0
}

// 干饭足迹汇总：按用餐日期归月，统计口径与云端 getMyStats 保持一致
export function summarizeFootprint(
  orders: any[],
  now: Date = new Date(),
  offset: number = 0
): FootprintSummary {
  const list = Array.isArray(orders) ? orders.filter(Boolean) : []
  const safeOffset: 0 | 1 = Number(offset) === 1 ? 1 : 0
  const todayKey = dateInputString(now)
  const monthRef = new Date(
    now.getFullYear(),
    now.getMonth() - safeOffset,
    1
  )
  const monthPrefix = `${monthRef.getFullYear()}-${String(
    monthRef.getMonth() + 1
  ).padStart(2, '0')}`
  const currentPrefix = `${now.getFullYear()}-${String(
    now.getMonth() + 1
  ).padStart(2, '0')}`
  const inMonth = (order: any, prefix: string) => {
    const date = effectiveOrderDate(order)
    return date.indexOf(prefix + '-') === 0 && date <= todayKey
  }
  const monthly = list.filter(order => inMonth(order, monthPrefix))
  const active = monthly.filter(order => order.status !== 'cancelled')
  const spend = active.reduce((sum, order) => {
    const amount = Number(order.amount)
    return sum + (Number.isFinite(amount) ? amount : 0)
  }, 0)
  const dishMap: Record<string, FootprintDish> = {}
  active.forEach(order => {
    itemsOf(order).forEach(item => {
      const name = String(item.name || '未命名')
      if (!dishMap[name]) {
        dishMap[name] = { name, qty: 0, amount: 0, barPercent: 0 }
      }
      const qty = Number(item.qty)
      const price = Number(item.price)
      const safeQty = Number.isFinite(qty) && qty > 0 ? qty : 0
      const safePrice = Number.isFinite(price) && price > 0 ? price : 0
      dishMap[name].qty += safeQty
      dishMap[name].amount += safePrice * safeQty
    })
  })
  const sortedDishes = Object.keys(dishMap)
    .map(name => ({
      ...dishMap[name],
      amount: roundMoney(dishMap[name].amount)
    }))
    .sort((a, b) => b.qty - a.qty || b.amount - a.amount)
  const maxQty = sortedDishes.length ? sortedDishes[0].qty : 0
  const topDishes = sortedDishes.slice(0, 5).map(dish => ({
    ...dish,
    barPercent:
      maxQty > 0
        ? Math.min(100, Math.max(0, Math.round((dish.qty / maxQty) * 100)))
        : 0
  }))
  // 成就进度始终按「当前自然月」统计，不随用户切换查看上月而跳动
  const currentActive = list.filter(
    order => order.status !== 'cancelled' && inMonth(order, currentPrefix)
  )
  const rated = active.filter(order => Number(order.rating) > 0)
  const avgRating = rated.length
    ? Number(
        (
          rated.reduce((sum, order) => sum + Number(order.rating), 0) /
          rated.length
        ).toFixed(1)
      )
    : 0
  const currentRatedCount = currentActive.filter(
    order => Number(order.rating) > 0
  ).length
  return {
    monthOffset: safeOffset,
    monthText: `${monthRef.getFullYear()} 年 ${monthRef.getMonth() + 1} 月`,
    monthLabel: safeOffset === 1 ? '上月' : '本月',
    monthOrders: active.length,
    monthSpend: roundMoney(spend),
    favorite: topDishes.length ? topDishes[0].name : '',
    topDishes,
    ratedCount: rated.length,
    avgRating,
    streakDays: streakOf(active),
    currentOrders: currentActive.length,
    currentRatedCount,
    currentStreakDays: streakOf(currentActive)
  }
}

// 7 枚成就：累计单量来自 getMyStats.total，当月三项来自汇总结果，有偏爱看本月最常点
export function buildFootprintAchievements(input: {
  totalOrders?: any
  summary?: Partial<FootprintSummary> | null
  statsFavorite?: any
}): FootprintAchievement[] {
  const totalOrders = normalizeOrderCount(input && input.totalOrders)
  const summary = (input && input.summary) || {}
  const currentOrders = normalizeOrderCount(summary.currentOrders)
  const currentStreakDays = normalizeOrderCount(summary.currentStreakDays)
  const currentRatedCount = normalizeOrderCount(summary.currentRatedCount)
  const favoriteText =
    input && input.statsFavorite !== null && input.statsFavorite !== undefined
      ? String(input.statsFavorite).trim()
      : ''
  const hasStatsFavorite =
    Boolean(favoriteText) && favoriteText !== '还没点过'
  return [
    {
      key: 'first',
      icon: '🍚',
      label: '第一顿干饭',
      desc: '累计 1 单',
      progress: `${Math.min(totalOrders, 1)}/1`,
      earned: totalOrders >= 1
    },
    {
      key: 'regular',
      icon: '🥢',
      label: '干饭常客',
      desc: '累计 10 单',
      progress: `${Math.min(totalOrders, 10)}/10`,
      earned: totalOrders >= 10
    },
    {
      key: 'month',
      icon: '📅',
      label: '当月常客',
      desc: '当月 3 单',
      progress: `${Math.min(currentOrders, 3)}/3`,
      earned: currentOrders >= 3
    },
    {
      key: 'streak',
      icon: '🔥',
      label: '连吃三天',
      desc: '连吃 3 天',
      progress: `${Math.min(currentStreakDays, 3)}/3`,
      earned: currentStreakDays >= 3
    },
    {
      key: 'rater',
      icon: '⭐',
      label: '爱夸厨子',
      desc: '评价 1 次',
      progress: `${Math.min(currentRatedCount, 1)}/1`,
      earned: currentRatedCount >= 1
    },
    {
      key: 'king',
      icon: '👑',
      label: '当月干饭王',
      desc: '当月 10 单',
      progress: `${Math.min(currentOrders, 10)}/10`,
      earned: currentOrders >= 10
    },
    {
      key: 'favorite',
      icon: '💗',
      label: '有偏爱',
      desc: '点出最常吃',
      progress: hasStatsFavorite ? '1/1' : '0/1',
      earned: hasStatsFavorite
    }
  ]
}
