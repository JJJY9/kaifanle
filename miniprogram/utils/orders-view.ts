import { STATUS_TEXT, mealName } from './constants'
import { sameDayWaitText } from './wait'
import {
  formatTime,
  itemSummary,
  dateLabel,
  dateInputString
} from './format'

export type OrderFilter = 'all' | 'active' | 'done' | 'rate' | 'preorder'

export interface OrderCounts {
  all: number
  active: number
  done: number
  rate: number
  preorder: number
}

function asItems(order: any): any[] {
  const raw = order && order.items
  if (!Array.isArray(raw)) {
    return []
  }
  return raw.filter(item => item && typeof item === 'object')
}

// 用餐日期：优先 scheduledDate；老订单无该字段时按 createdAt 的本地日期
export function orderEffectiveDate(order: any): string {
  const scheduled = String((order && order.scheduledDate) || '')
  if (scheduled) {
    return scheduled
  }
  const ts = Number(order && order.createdAt)
  if (!Number.isFinite(ts) || ts <= 0) {
    return ''
  }
  return dateInputString(new Date(ts))
}

export function buildOrdersView(
  orders: any,
  dishMap: Record<string, any>,
  today: string
): { view: any[]; counts: OrderCounts } {
  const list = Array.isArray(orders) ? orders : []
  const dishes = dishMap || {}
  const view = list.map(raw => {
    const order = raw && typeof raw === 'object' ? raw : {}
    const items = asItems(order)
    const createdAt = Number(order.createdAt)
    const validCreatedAt = Number.isFinite(createdAt) && createdAt > 0
    const groupKey = orderEffectiveDate(order)
    const activeStatus =
      ['pending', 'accepted', 'cooking', 'ready'].indexOf(order.status) > -1
    const messages = Array.isArray(order.messages) ? order.messages : []
    const last = messages[messages.length - 1]
    const first = items[0]
    const dish = first ? dishes[first.dishId] : null
    const note = String(order.note || '').trim()
    const rating = Number(order.rating)
    return {
      ...order,
      statusText: STATUS_TEXT[order.status],
      waitedText:
        activeStatus && groupKey && groupKey === today && validCreatedAt
          ? sameDayWaitText(createdAt)
          : '',
      mealText: mealName(order.meal),
      timeText: validCreatedAt ? formatTime(createdAt) : '—',
      thumb: dish ? dish.image || dish.cartoon || '' : '',
      lastMessageText: (() => {
        if (!last || typeof last !== 'object') {
          return ''
        }
        const prefix = last.role === 'admin' ? '掌勺人' : '她'
        const content = String(last.content || '')
        return `${prefix}：${
          content.length > 24 ? content.slice(0, 24) + '…' : content
        }`
      })(),
      messageBadge: Math.max(0, Math.floor(Number(order.customerUnread) || 0)),
      noteText: note.length > 40 ? note.slice(0, 40) + '…' : note,
      groupKey,
      groupDateText: groupKey ? groupKey.slice(5) : '',
      // 相对日期与 isPreorder / waitedText 统一使用调用方传入的 today，
      // 不直接读系统时钟：页面跨零点仍按同一基准展示，单测也不会随日期漂移
      dateText: groupKey ? dateLabel(groupKey, today || dateInputString()) : '—',
      isPreorder: Boolean(groupKey) && groupKey > today,
      summary: itemSummary(
        items.map(item => String(item.name || '')).filter(Boolean)
      ),
      totalQty: items.reduce(
        (sum, item) => sum + (Number(item.qty) || 0),
        0
      ),
      rated: Boolean(order.rating),
      ratingEmoji:
        rating === 3 ? '😋' : rating === 2 ? '🙂' : rating === 1 ? '😵' : '',
      replied: Boolean(order.ownerReply)
    }
  })
  const counts: OrderCounts = {
    all: view.length,
    active: view.filter(
      order =>
        order.status !== 'completed' && order.status !== 'cancelled'
    ).length,
    done: view.filter(
      order => order.status === 'completed' || order.status === 'cancelled'
    ).length,
    rate: view.filter(
      order => order.status === 'completed' && !order.rating
    ).length,
    preorder: view.filter(
      order => order.isPreorder && order.status !== 'cancelled'
    ).length
  }
  return { view, counts }
}

export function filterOrdersView(
  orders: any,
  filter: OrderFilter,
  meal: string,
  keyword: string
): any[] {
  const list = Array.isArray(orders) ? orders : []
  const kw = String(keyword || '').trim().toLowerCase()
  return list.filter(order => {
    if (!order || typeof order !== 'object') {
      return false
    }
    if (meal && meal !== 'all' && order.meal !== meal) {
      return false
    }
    const finished =
      order.status === 'completed' || order.status === 'cancelled'
    if (filter === 'active' && finished) {
      return false
    }
    if (filter === 'done' && !finished) {
      return false
    }
    if (
      filter === 'rate' &&
      !(order.status === 'completed' && !order.rating)
    ) {
      return false
    }
    if (
      filter === 'preorder' &&
      !(order.isPreorder && order.status !== 'cancelled')
    ) {
      return false
    }
    if (kw) {
      const items = asItems(order)
      const tags = Array.isArray(order.ratingTags) ? order.ratingTags : []
      const rawDate = String(order.groupKey || order.scheduledDate || '')
      const haystack = [
        order.no,
        order.summary,
        order.dateText,
        rawDate,
        order.note,
        order.address,
        order.feedback,
        tags.join(' '),
        items.map(item => item.note || '').join(' ')
      ]
        .map(part => String(part || ''))
        .join(' ')
        .toLowerCase()
      if (haystack.indexOf(kw) === -1) {
        return false
      }
    }
    return true
  })
}

export function groupOrdersView(
  list: any,
  collapsedDates: Record<string, boolean>
): any[] {
  const orders = Array.isArray(list) ? list : []
  const collapsed = collapsedDates || {}
  const groupCounts: Record<string, number> = {}
  orders.forEach(order => {
    const key = String(order.groupKey || '')
    groupCounts[key] = (groupCounts[key] || 0) + 1
  })
  const seenGroups: Record<string, boolean> = {}
  let lastLabel: string | null = null
  return orders
    .slice()
    .sort((a, b) => {
      const ka = String(a.groupKey || '')
      const kb = String(b.groupKey || '')
      if (ka !== kb) {
        return ka < kb ? 1 : -1
      }
      return Number(b.createdAt || 0) - Number(a.createdAt || 0)
    })
    .map(order => {
      const label = String(order.groupKey || '')
      const showHeader = label !== lastLabel
      lastLabel = label
      const firstInGroup = !seenGroups[label]
      seenGroups[label] = true
      const isCollapsed = Boolean(collapsed[label])
      if (isCollapsed && !firstInGroup) {
        return null
      }
      return {
        ...order,
        showHeader,
        collapsed: isCollapsed && firstInGroup,
        groupCount: groupCounts[label] || 1
      }
    })
    .filter(Boolean)
}
