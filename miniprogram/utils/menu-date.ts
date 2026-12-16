const MENU_RANGE_MESSAGE = '只能安排今天到 7 天内的菜单'
const DAY_MS = 24 * 60 * 60 * 1000

export function isValidCalendarDateKey(text: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) {
    return false
  }
  const parts = text.split('-').map(Number)
  const year = parts[0]
  const month = parts[1]
  const day = parts[2]
  if (year < 1900 || month < 1 || month > 12 || day < 1) {
    return false
  }
  const check = new Date(Date.UTC(year, month - 1, day))
  return (
    check.getUTCFullYear() === year &&
    check.getUTCMonth() === month - 1 &&
    check.getUTCDate() === day
  )
}

// 菜单排期日期归一化（与云函数 normalizeMenuDate 同口径）：
// 只能安排北京时间今天到今天 +7 天的菜单，格式不对按今天处理。
// JS Date 会把 2 月 31 日、非闰年 2 月 29 日这类非法日期静默翻滚到下月，
// 不校验会被存成一份永远查不到的菜单文档，这里按真实日历回环校验后直接拒绝。
export function normalizeMenuDateKey(value: any, todayKey: string): string {
  let date = String(value || '').slice(0, 10)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    date = todayKey
  } else if (!isValidCalendarDateKey(date)) {
    throw new Error(MENU_RANGE_MESSAGE)
  }
  const todayStart = Date.parse(todayKey + 'T00:00:00+08:00')
  const start = Date.parse(date + 'T00:00:00+08:00')
  if (
    !isFinite(start) ||
    start < todayStart ||
    start > todayStart + 7 * DAY_MS
  ) {
    throw new Error(MENU_RANGE_MESSAGE)
  }
  return date
}
