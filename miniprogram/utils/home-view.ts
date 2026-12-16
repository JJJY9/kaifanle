import type { MealId } from '../services/types'
import { STATUS_TEXT, mealName } from './constants'
import { dateInputString, dateLabel, itemSummary } from './format'
import { sameDayWaitText } from './wait'

// 首页「今天这单」卡片视图
export interface ActiveOrderView {
  id: string
  no: string
  status: string
  statusText: string
  waitedText: string
  mealText: string
  lastMessageText: string
  expectedText: string
  expectedTime: string
  etaCountdown: string
  messageBadge: number
  urgeUntil: number
  urgeCooling: boolean
  canUrge: boolean
  summary: string
}

// 首页「上次吃」入口视图
export interface LastOrderView {
  id: string
  meal: MealId
  mealText: string
  summary: string
  dateText: string
}

export interface HeroPick<T> {
  hero: T | null
  heroTag: string
  heroCandidates: T[]
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/
const URGED_POOL_MS = 5 * 60 * 1000

// 菜品字段（标签/食材/过敏原/辣度/忌口）容错：非数组一律当空
export function toTextList(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return []
  }
  const list: string[] = []
  value.forEach(item => {
    if (item === null || item === undefined) {
      return
    }
    const text = String(item).trim()
    if (text) {
      list.push(text)
    }
  })
  return list
}

export function dishMatchesDislikes(dish: any, dislikes: unknown): boolean {
  const wanted = toTextList(dislikes).map(item => item.toLowerCase())
  if (!wanted.length || !dish || typeof dish !== 'object') {
    return false
  }
  const text = [String(dish.name || '')]
    .concat(toTextList(dish.ingredients))
    .concat(toTextList(dish.allergens))
    .join(' ')
    .toLowerCase()
  return wanted.some(item => item && text.indexOf(item) > -1)
}

interface HeroDishLike {
  id?: string
  status?: string
  stock?: number
  isRecommended?: boolean
}

// 首页推荐位：只从能点的菜里选收藏/招牌/按天轮换，卖完的菜不再占推荐位
export function selectHero<T extends HeroDishLike>(
  pool: T[],
  isFavorite: (id: string) => boolean,
  dayIndex: number,
  recommendText: string
): HeroPick<T> {
  const list = Array.isArray(pool) ? pool : []
  const available = list.filter(
    dish => dish && dish.status !== 'soldout' && dish.stock !== 0
  )
  const favoriteHero = available.find(dish => isFavorite(String(dish.id || '')))
  const recommended = available.filter(dish => dish.isRecommended)
  const rotatingPool = recommended.length ? recommended : available
  const size = rotatingPool.length
  const seed = Math.floor(Number(dayIndex) || 0)
  const rotatingHero = size
    ? rotatingPool[((seed % size) + size) % size]
    : null
  const hero =
    favoriteHero ||
    (recommended.length === 1 ? recommended[0] : rotatingHero) ||
    list[0] ||
    null
  const heroTag =
    favoriteHero && hero === favoriteHero
      ? '你收藏的'
      : String(recommendText || '').trim() || '今日推荐'
  return {
    hero: hero || null,
    heroTag,
    heroCandidates: available
  }
}

function summarizeItems(items: unknown): string {
  const list = Array.isArray(items)
    ? items.filter(item => item && typeof item === 'object')
    : []
  const names: string[] = []
  let totalQty = 0
  list.forEach((item: any) => {
    const name = String(item.name || '').trim()
    if (name) {
      names.push(name)
    }
    const qty = Number(item.qty)
    if (isFinite(qty) && qty > 0) {
      totalQty += Math.floor(qty)
    }
  })
  return names.length
    ? `${itemSummary(names)} · 共 ${totalQty} 份`
    : `共 ${totalQty} 份`
}

export function buildActiveOrderView(
  order: any,
  now: number = Date.now()
): ActiveOrderView | null {
  if (!order || typeof order !== 'object' || !order.id) {
    return null
  }
  const status = String(order.status || '')
  const messages = Array.isArray(order.messages) ? order.messages : []
  const lastMessage = messages.length ? messages[messages.length - 1] : null
  let lastMessageText = ''
  if (lastMessage && typeof lastMessage === 'object') {
    const content = String(lastMessage.content || '')
    if (content) {
      lastMessageText = `${
        lastMessage.role === 'admin' ? '掌勺人' : '她'
      }：${content.slice(0, 24)}${content.length > 24 ? '…' : ''}`
    }
  }
  const expectedRaw = String(order.expectedTime || '').trim()
  const eta =
    status === 'ready'
      ? ''
      : expectedRaw === '尽快'
        ? '尽快出锅'
        : expectedRaw
          ? `预计 ${expectedRaw} 出锅`
          : ''
  const urgedAt = Number(order.urgedAt)
  const urgeUntil =
    isFinite(urgedAt) && urgedAt > 0 ? urgedAt + URGED_POOL_MS : 0
  const unread = Number(order.customerUnread)
  return {
    id: String(order.id),
    no: String(order.no || ''),
    status,
    statusText: (STATUS_TEXT as Record<string, string>)[status] || '处理中',
    waitedText: sameDayWaitText(Number(order.createdAt), now),
    mealText: mealName(order.meal as MealId),
    lastMessageText,
    expectedText: eta,
    expectedTime: String(order.expectedTime || ''),
    etaCountdown: '',
    messageBadge: isFinite(unread) && unread > 0 ? Math.floor(unread) : 0,
    urgeUntil,
    urgeCooling: urgeUntil > now,
    canUrge: ['pending', 'accepted', 'cooking'].indexOf(status) > -1,
    summary: summarizeItems(order.items)
  }
}

export function buildLastOrderView(
  order: any,
  today?: string,
  now: number = Date.now()
): LastOrderView | null {
  if (!order || typeof order !== 'object' || !order.id) {
    return null
  }
  const baseToday =
    today && DATE_RE.test(today) ? today : dateInputString(new Date(now))
  const scheduled = String(order.scheduledDate || '')
  let dateString = ''
  if (DATE_RE.test(scheduled)) {
    dateString = scheduled
  } else {
    const created = Number(order.createdAt)
    if (isFinite(created) && created > 0) {
      dateString = dateInputString(new Date(created))
    }
  }
  return {
    id: String(order.id),
    meal: order.meal,
    mealText: mealName(order.meal as MealId),
    summary: summarizeItems(order.items),
    dateText: dateString ? dateLabel(dateString, baseToday) : '—'
  }
}
