import { mealName } from './constants'
import { dishEmoji } from './dish-emoji'
import { dateInputString, dateLabel, formatTime, itemSummary } from './format'

export interface RatingMeta {
  value: number
  emoji: string
  label: string
  tone: string
}

export const REVIEW_RATINGS: RatingMeta[] = [
  { value: 3, emoji: '😋', label: '好吃', tone: 'good' },
  { value: 2, emoji: '🙂', label: '一般', tone: 'normal' },
  { value: 1, emoji: '😵', label: '翻车', tone: 'bad' }
]

export function ratingMeta(value: number): RatingMeta | null {
  return REVIEW_RATINGS.find(item => item.value === value) || null
}

export interface ReviewView {
  id: string
  no: string
  dateText: string
  mealText: string
  meal: string
  timeText: string
  rating: number
  emoji: string
  label: string
  tone: string
  feedback: string
  tags: string[]
  images: string[]
  reply: string
  replyTime: string
  dishes: string
  amount: number
}

export function reviewDishesText(items: any[]): string {
  const list = Array.isArray(items) ? items.filter(Boolean) : []
  if (!list.length) {
    return itemSummary([])
  }
  const shown = list
    .slice(0, 3)
    .map(item => {
      const name = String(item.name || '未命名')
      return `${dishEmoji(name)}${name}`
    })
    .join('、')
  return list.length > 3 ? `${shown} 等 ${list.length} 样` : shown
}

export function buildReviewView(order: any): ReviewView | null {
  if (!order || order.status !== 'completed') {
    return null
  }
  const rating = ratingMeta(Number(order.rating))
  if (!rating) {
    return null
  }
  const created = Number(order.createdAt)
  const fallbackDate =
    Number.isFinite(created) && created > 0
      ? dateInputString(new Date(created))
      : ''
  const date = String(order.scheduledDate || fallbackDate || '')
  const timeTs = Number(order.ratedAt || order.createdAt)
  const replyTs = Number(order.ownerReplyAt)
  const amount = Number(order.amount)
  return {
    id: String(order.id || order._id || ''),
    no: String(order.no || ''),
    dateText: date ? dateLabel(date) : '—',
    mealText: mealName(order.meal),
    meal: order.meal,
    timeText: Number.isFinite(timeTs) && timeTs > 0 ? formatTime(timeTs) : '',
    rating: rating.value,
    emoji: rating.emoji,
    label: rating.label,
    tone: rating.tone,
    feedback: String(order.feedback || '').trim(),
    tags: Array.isArray(order.ratingTags)
      ? order.ratingTags.slice(0, 4).map((tag: any) => String(tag))
      : [],
    images: Array.isArray(order.ratingImages)
      ? order.ratingImages.slice(0, 3).map((src: any) => String(src))
      : [],
    reply: String(order.ownerReply || '').trim(),
    replyTime:
      Number.isFinite(replyTs) && replyTs > 0 ? formatTime(replyTs) : '',
    dishes: reviewDishesText(order.items),
    amount: Number.isFinite(amount) ? amount : 0
  }
}
