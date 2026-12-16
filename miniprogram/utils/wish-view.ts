import { formatDate } from './format'
import type { WishStatus } from '../services/types'

export type WishFilter = 'all' | WishStatus

export interface WishViewItem {
  [key: string]: any
  id: string
  content: string
  status: WishStatus
  statusText: string
  plannedDate: string
  reply: string
  createdAt: number
  dateText: string
  planCountdown: string
}

export interface WishFilterChip {
  key: WishFilter
  label: string
  count: number
}

export interface WishViewResult {
  wishes: WishViewItem[]
  filters: WishFilterChip[]
}

const STATUS_TEXT: Record<WishStatus, string> = {
  pending: '待安排',
  planned: '已安排',
  done: '已吃上'
}

const DAY_MS = 24 * 60 * 60 * 1000

function toText(value: unknown): string {
  if (typeof value === 'string') {
    return value
  }
  if (typeof value === 'number' && isFinite(value)) {
    return String(value)
  }
  return ''
}

function toTimestamp(value: unknown): number {
  if (value === null || value === undefined || value === '') {
    return 0
  }
  const n = Number(value)
  return isFinite(n) && n > 0 ? n : 0
}

function isValidCalendarDate(year: number, month: number, day: number): boolean {
  if (month < 1 || month > 12 || day < 1 || day > 31) {
    return false
  }
  const check = new Date(year, month - 1, day)
  return (
    check.getFullYear() === year &&
    check.getMonth() === month - 1 &&
    check.getDate() === day
  )
}

// 以传入时刻所在本地日历日为「今天」计算安排倒计时；
// 非 YYYY-MM-DD 或被 Date 翻滚的非法日历日期（如 2026-02-31）返回空串，不显示误导性倒计时
export function planCountdownText(dateText: string, now: number): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateText || '').trim())
  if (!match) {
    return ''
  }
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  if (!isValidCalendarDate(year, month, day)) {
    return ''
  }
  const ts = Number(now)
  const today = new Date(isFinite(ts) ? ts : Date.now())
  const todayUtc = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate())
  const target = Date.UTC(year, month - 1, day)
  const diff = Math.round((target - todayUtc) / DAY_MS)
  if (diff === 0) {
    return '今天安排'
  }
  if (diff === 1) {
    return '明天安排'
  }
  if (diff > 1) {
    return `还有 ${diff} 天`
  }
  return `已过 ${-diff} 天`
}

export function buildWishView(
  rawWishes: unknown,
  now: number = Date.now()
): WishViewResult {
  const list = Array.isArray(rawWishes) ? rawWishes : []
  const wishes: WishViewItem[] = []
  list.forEach(raw => {
    if (!raw || typeof raw !== 'object') {
      return
    }
    const source = raw as any
    const id = toText(
      source.id !== undefined && source.id !== null && source.id !== ''
        ? source.id
        : source._id
    ).trim()
    if (!id) {
      return
    }
    const status: WishStatus =
      source.status === 'planned' || source.status === 'done'
        ? source.status
        : 'pending'
    const plannedDate = toText(source.plannedDate).trim()
    const createdAt = toTimestamp(source.createdAt)
    wishes.push(
      Object.assign({}, source, {
        id,
        content: toText(source.content),
        status,
        statusText: STATUS_TEXT[status],
        plannedDate,
        reply: toText(source.reply).trim(),
        createdAt,
        dateText: createdAt ? formatDate(createdAt) : '',
        planCountdown:
          status === 'done' ? '' : planCountdownText(plannedDate, now)
      })
    )
  })
  return {
    wishes,
    filters: [
      { key: 'all', label: '全部', count: wishes.length },
      {
        key: 'pending',
        label: '待安排',
        count: wishes.filter(wish => wish.status === 'pending').length
      },
      {
        key: 'planned',
        label: '已安排',
        count: wishes.filter(wish => wish.status === 'planned').length
      },
      {
        key: 'done',
        label: '已吃上',
        count: wishes.filter(wish => wish.status === 'done').length
      }
    ]
  }
}

export function filterWishView(
  wishes: WishViewItem[],
  filter: string
): WishViewItem[] {
  const list = Array.isArray(wishes) ? wishes : []
  if (filter === 'pending' || filter === 'planned' || filter === 'done') {
    return list.filter(wish => wish.status === filter)
  }
  return list.slice()
}
