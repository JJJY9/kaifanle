import { formatTime, roundMoney } from './format'

export interface ProfileStatsView {
  month: number
  total: number
  monthSpend: number
  favorite: string
}

export const EMPTY_PROFILE_STATS: ProfileStatsView = {
  month: 0,
  total: 0,
  monthSpend: 0,
  favorite: '还没点过'
}

export function formatSyncTime(
  at: number,
  now: number = Date.now()
): string {
  const ts = Number(at)
  if (!ts || !isFinite(ts)) {
    return ''
  }
  const from = new Date(ts)
  if (!isFinite(from.getTime())) {
    return ''
  }
  const current = new Date(now)
  const todayStart = new Date(
    current.getFullYear(),
    current.getMonth(),
    current.getDate()
  ).getTime()
  const fromStart = new Date(
    from.getFullYear(),
    from.getMonth(),
    from.getDate()
  ).getTime()
  const days = Math.round((todayStart - fromStart) / 86400000)
  const hh = String(from.getHours()).padStart(2, '0')
  const mm = String(from.getMinutes()).padStart(2, '0')
  if (days <= 0) {
    return `今天 ${hh}:${mm}`
  }
  if (days === 1) {
    return `昨天 ${hh}:${mm}`
  }
  return `${days} 天前`
}

// 只统计属于自己、未使用且没过期的券，口径与爱心券页一致
export function countMyCoupons(
  coupons: unknown,
  openid: string,
  now: number = Date.now()
): number {
  if (!Array.isArray(coupons) || !openid) {
    return 0
  }
  let count = 0
  coupons.forEach(coupon => {
    if (!coupon || typeof coupon !== 'object') {
      return
    }
    const item = coupon as any
    if (item.owner !== openid || item.status !== 'unused') {
      return
    }
    if (item.expiresAt) {
      const expiresAt = Number(item.expiresAt)
      if (!isFinite(expiresAt) || expiresAt < now) {
        return
      }
    }
    count += 1
  })
  return count
}

// 本地缓存的错误日志可能被旧版本或外部写坏（非数组、含 null），逐条容错
export function formatErrorLogs(
  logs: unknown,
  now: number = Date.now()
): string {
  if (!Array.isArray(logs)) {
    return ''
  }
  const lines: string[] = []
  logs.forEach(log => {
    if (!log || typeof log !== 'object') {
      return
    }
    const item = log as any
    const at = Number(item.time)
    const timeText = formatTime(isFinite(at) && at > 0 ? at : now)
    const msg = String(item.msg || '').trim()
    lines.push(msg ? `${timeText} ${msg}` : timeText)
  })
  return lines.join('\n')
}

// getMyStats 失败或返回畸形时保留上次展示的统计，不清成 0
export function normalizeStatsView(
  myStats: any,
  prev?: Partial<ProfileStatsView> | null
): ProfileStatsView {
  const toCount = (value: unknown) => {
    const n = Number(value)
    return isFinite(n) && n > 0 ? n : 0
  }
  const toFavorite = (value: unknown) =>
    typeof value === 'string' && value ? value : '还没点过'
  const base = prev && typeof prev === 'object' ? prev : EMPTY_PROFILE_STATS
  if (!myStats || typeof myStats !== 'object') {
    return {
      month: toCount(base.month),
      total: toCount(base.total),
      monthSpend: roundMoney(toCount(base.monthSpend)),
      favorite: toFavorite(base.favorite)
    }
  }
  return {
    month: toCount(myStats.month),
    total: toCount(myStats.total),
    monthSpend: roundMoney(toCount(myStats.monthSpend)),
    favorite: toFavorite(myStats.favorite)
  }
}
