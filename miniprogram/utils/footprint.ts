import { dateInputString, roundMoney } from './format'

export interface FootprintDish {
  name: string
  qty: number
  amount: number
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

function itemsOf(order: any): any[] {
  return Array.isArray(order && order.items) ? order.items.filter(Boolean) : []
}

export function effectiveOrderDate(order: any): string {
  if (order && order.scheduledDate) {
    return String(order.scheduledDate)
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
        dishMap[name] = { name, qty: 0, amount: 0 }
      }
      const qty = Number(item.qty)
      const price = Number(item.price)
      const safeQty = Number.isFinite(qty) ? qty : 0
      const safePrice = Number.isFinite(price) ? price : 0
      dishMap[name].qty += safeQty
      dishMap[name].amount += safePrice * safeQty
    })
  })
  const topDishes = Object.keys(dishMap)
    .map(name => ({
      ...dishMap[name],
      amount: roundMoney(dishMap[name].amount)
    }))
    .sort((a, b) => b.qty - a.qty || b.amount - a.amount)
    .slice(0, 5)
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
