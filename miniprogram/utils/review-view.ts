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

export type ReviewFilterKey = 'all' | '3' | '2' | '1'
export type ReviewMealKey = 'all' | 'breakfast' | 'lunch' | 'dinner'
export type ReviewSortKey = 'new' | 'rating'

export const REVIEW_FILTER_KEYS: ReviewFilterKey[] = ['all', '3', '2', '1']
export const REVIEW_MEAL_KEYS: ReviewMealKey[] = [
  'all',
  'breakfast',
  'lunch',
  'dinner'
]

export function parseReviewFilter(value: any): ReviewFilterKey | null {
  const key = String(value == null ? '' : value)
  return (REVIEW_FILTER_KEYS as string[]).indexOf(key) > -1
    ? (key as ReviewFilterKey)
    : null
}

export function parseReviewMeal(value: any): ReviewMealKey | null {
  const key = String(value == null ? '' : value)
  return (REVIEW_MEAL_KEYS as string[]).indexOf(key) > -1
    ? (key as ReviewMealKey)
    : null
}

export function parseReviewSort(value: any): ReviewSortKey | null {
  const key = String(value == null ? '' : value)
  return key === 'new' || key === 'rating' ? key : null
}

export interface ReviewSummary {
  reviews: ReviewView[]
  stats: { count: number; goodRate: number; replies: number }
  filters: { key: ReviewFilterKey; label: string; count: number }[]
  imageCount: number
  replyCount: number
}

export function buildReviewList(orders: any[]): ReviewSummary {
  const list = Array.isArray(orders) ? orders : []
  const reviews: ReviewView[] = list
    .filter(
      order =>
        order &&
        order.status === 'completed' &&
        [1, 2, 3].indexOf(Number(order.rating)) > -1
    )
    .sort(
      (a, b) =>
        (Number(b.ratedAt || b.createdAt) || 0) -
        (Number(a.ratedAt || a.createdAt) || 0)
    )
    .map(order => buildReviewView(order))
    .filter((view): view is ReviewView => Boolean(view))
  const good = reviews.filter(review => review.rating === 3).length
  const replies = reviews.filter(review => review.reply).length
  const countOf = (rating: number) =>
    reviews.filter(review => review.rating === rating).length
  return {
    reviews,
    stats: {
      count: reviews.length,
      goodRate: reviews.length
        ? Math.round((good / reviews.length) * 100)
        : 0,
      replies
    },
    filters: [
      { key: 'all', label: '全部', count: reviews.length },
      { key: '3', label: '好吃', count: countOf(3) },
      { key: '2', label: '一般', count: countOf(2) },
      { key: '1', label: '翻车', count: countOf(1) }
    ],
    imageCount: reviews.filter(review => review.images.length).length,
    replyCount: replies
  }
}

export interface ReviewFilterState {
  filter: ReviewFilterKey
  meal: ReviewMealKey
  sort: ReviewSortKey
  onlyImages: boolean
  onlyReplied: boolean
}

export function filterReviews(
  reviews: ReviewView[],
  state: Partial<ReviewFilterState>
): { display: ReviewView[]; emptyText: string } {
  const filter = parseReviewFilter(state.filter) || 'all'
  const meal = parseReviewMeal(state.meal) || 'all'
  const sort = parseReviewSort(state.sort) || 'new'
  const onlyImages = Boolean(state.onlyImages)
  const onlyReplied = Boolean(state.onlyReplied)
  const list = (Array.isArray(reviews) ? reviews : []).filter(Boolean)
  const base = list
    .filter(
      review =>
        !onlyImages ||
        (Array.isArray(review.images) && review.images.length > 0)
    )
    .filter(review => !onlyReplied || Boolean(review.reply))
  const withMeal =
    meal === 'all' ? base : base.filter(review => review.meal === meal)
  const matched =
    filter === 'all'
      ? withMeal.slice()
      : withMeal.filter(review => String(review.rating) === filter)
  const display =
    sort === 'rating'
      ? matched.sort((a, b) => b.rating - a.rating)
      : matched
  const matchedMeta = filter === 'all' ? null : ratingMeta(Number(filter))
  const label = matchedMeta ? matchedMeta.label : ''
  const imageSuffix = onlyImages ? '带图的' : ''
  const replySuffix = onlyReplied ? '有回复的' : ''
  const mealPrefix = meal === 'all' ? '' : mealName(meal)
  const scoped = meal !== 'all' || onlyImages || onlyReplied
  const emptyText =
    filter === 'all'
      ? scoped
        ? `还没有${mealPrefix}${replySuffix}${imageSuffix}评价`
        : '还没有评价'
      : `还没有${mealPrefix}${replySuffix}${imageSuffix}「${label}」的评价`
  return { display, emptyText }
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
