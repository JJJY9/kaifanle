import { formatDate } from './format'

const DAY_MS = 24 * 60 * 60 * 1000
const SOON_MS = 3 * DAY_MS

export interface CouponItem {
  [key: string]: any
  id: string
  title: string
  note: string
  status: string
  owner: string
  createdAt: number
  expiresAt: number
  expired: boolean
  expiringSoon: boolean
  expiringText: string
  statusText: string
  canClaim: boolean
  canUse: boolean
  dateText: string
  expiryText: string
}

export interface CouponViewResult {
  coupons: CouponItem[]
  expiringCount: number
}

// 按北京时间取日期，判断券是不是「今天」到期
export function chinaDateKey(value: number): string {
  const ts = Number(value)
  if (!isFinite(ts)) {
    return ''
  }
  const d = new Date(ts + 8 * 60 * 60 * 1000)
  return `${d.getUTCFullYear()}-${d.getUTCMonth() + 1}-${d.getUTCDate()}`
}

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

function rankOf(item: CouponItem): number {
  if (item.expiringSoon) {
    return 0
  }
  if (item.canClaim || item.canUse) {
    return 1
  }
  return item.expired ? 3 : 2
}

function expirySortKey(item: CouponItem): number {
  return item.expiresAt > 0 ? item.expiresAt : Number.MAX_SAFE_INTEGER
}

export function buildCouponView(
  rawCoupons: unknown,
  openid: string,
  now: number
): CouponViewResult {
  const list = Array.isArray(rawCoupons) ? rawCoupons : []
  const coupons: CouponItem[] = []
  list.forEach(raw => {
    if (!raw || typeof raw !== 'object') {
      return
    }
    const source = raw as any
    const id = toText(
      source.id !== undefined && source.id !== null && source.id !== ''
        ? source.id
        : source._id
    )
    const title = toText(source.title)
    const note = toText(source.note)
    const owner = toText(source.owner)
    const status = source.status === 'used' ? 'used' : 'unused'
    const createdAt = toTimestamp(source.createdAt)
    const expiresAt = toTimestamp(source.expiresAt)
    const mine = Boolean(owner && openid && owner === openid)
    // 已用掉的券过了有效期仍然算「已用掉」，不能改判成「已过期」
    const expired = Boolean(status === 'unused' && expiresAt && expiresAt < now)
    const expiringSoon = Boolean(
      mine && !expired && status === 'unused' && expiresAt && expiresAt - now <= SOON_MS
    )
    const expiringToday = Boolean(
      expiringSoon && chinaDateKey(expiresAt) === chinaDateKey(now)
    )
    const expiringText = expiringSoon
      ? expiringToday
        ? '今天到期'
        : `还剩 ${Math.max(1, Math.ceil((expiresAt - now) / DAY_MS))} 天`
      : ''
    const statusText = expired
      ? '已过期'
      : status === 'used'
      ? '已用掉'
      : owner
      ? mine
        ? '我的'
        : '已领取'
      : '待领取'
    coupons.push(
      Object.assign({}, source, {
        id,
        title,
        note,
        status,
        owner,
        createdAt,
        expiresAt,
        expired,
        expiringSoon,
        expiringText,
        statusText,
        canClaim: !expired && !owner && status === 'unused',
        canUse: !expired && mine && status === 'unused',
        dateText: createdAt ? formatDate(createdAt) : '',
        expiryText: expiresAt ? `${formatDate(expiresAt)} 到期` : ''
      })
    )
  })
  coupons.sort(
    (a, b) =>
      rankOf(a) - rankOf(b) ||
      expirySortKey(a) - expirySortKey(b) ||
      b.createdAt - a.createdAt
  )
  return {
    coupons,
    expiringCount: coupons.filter(item => item.expiringSoon).length
  }
}
