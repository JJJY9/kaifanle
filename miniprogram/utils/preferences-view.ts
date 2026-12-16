export const MAX_PROFILE_ITEMS = 8
export const MAX_PROFILE_ITEM_LENGTH = 8

export interface ProfileFormView {
  dislikesText: string
  tastesText: string
  address: string
  birthday: string
  anniversary: string
  specialHint: string
}

// 与服务端 normalizeProfile 对齐：每项最多 8 字、最多 8 项、去重
export function splitProfileList(text: string): string[] {
  const seen: Record<string, boolean> = {}
  const result: string[] = []
  String(text || '')
    .split(/[,，、\s]+/)
    .forEach(raw => {
      const item = raw.trim().slice(0, MAX_PROFILE_ITEM_LENGTH)
      if (!item || seen[item] || result.length >= MAX_PROFILE_ITEMS) {
        return
      }
      seen[item] = true
      result.push(item)
    })
  return result
}

// 与服务端 normalizeDateKey 同口径：必须是真实存在的日历日期
export function isValidDateKey(dateKey: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) {
    return false
  }
  const parts = dateKey.split('-').map(Number)
  const year = parts[0]
  const month = parts[1]
  const day = parts[2]
  if (year < 1900 || year > 2100 || month < 1 || month > 12 || day < 1) {
    return false
  }
  const date = new Date(Date.UTC(year, month - 1, day))
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  )
}

export function occurrencesUntil(
  dateKey: string,
  now: number = Date.now()
): number | null {
  if (!isValidDateKey(dateKey)) {
    return null
  }
  const today = new Date(now + 8 * 60 * 60 * 1000)
  const todayUtc = Date.UTC(
    today.getUTCFullYear(),
    today.getUTCMonth(),
    today.getUTCDate()
  )
  const parts = dateKey.split('-').map(Number)
  const occurrence = (year: number) => {
    const lastDay = new Date(Date.UTC(year, parts[1], 0)).getUTCDate()
    return Date.UTC(year, parts[1] - 1, Math.min(parts[2], lastDay))
  }
  let next = occurrence(today.getUTCFullYear())
  if (next < todayUtc) {
    next = occurrence(today.getUTCFullYear() + 1)
  }
  return Math.round((next - todayUtc) / (24 * 60 * 60 * 1000))
}

export function relativeText(
  dateKey: string,
  now: number = Date.now()
): string {
  const days = occurrencesUntil(dateKey, now)
  if (days === null) {
    return ''
  }
  return days === 0 ? '今天' : days === 1 ? '明天' : `还有 ${days} 天`
}

export function buildSpecialHint(
  birthday: string,
  anniversary: string,
  now: number = Date.now()
): string {
  const parts: string[] = []
  if (birthday) {
    const text = relativeText(birthday, now)
    if (text) {
      parts.push(`生日${text}`)
    }
  }
  if (anniversary) {
    const text = relativeText(anniversary, now)
    if (text) {
      parts.push(`纪念日${text}`)
    }
  }
  return parts.join('，')
}

export function buildProfileForm(
  profile: any,
  now: number = Date.now()
): ProfileFormView {
  const source = profile && typeof profile === 'object' ? profile : {}
  const listText = (list: unknown) =>
    (Array.isArray(list) ? list : [])
      .map(item => String(item || '').trim())
      .filter(Boolean)
      .join('，')
  const rawBirthday = typeof source.birthday === 'string' ? source.birthday : ''
  const rawAnniversary =
    typeof source.anniversary === 'string' ? source.anniversary : ''
  const birthday = isValidDateKey(rawBirthday) ? rawBirthday : ''
  const anniversary = isValidDateKey(rawAnniversary) ? rawAnniversary : ''
  return {
    dislikesText: listText(source.dislikes),
    tastesText: listText(source.tastes),
    address:
      typeof source.address === 'string'
        ? source.address
        : String(source.address || ''),
    birthday,
    anniversary,
    specialHint: buildSpecialHint(birthday, anniversary, now)
  }
}
