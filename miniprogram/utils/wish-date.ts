import { dateInputString } from './format'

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

// 把掌勺人填写的日期文本归一化为 YYYY-MM-DD。
// JS Date 会把 2月31日、非闰年 2月29日 静默翻滚到下个月，这里回环校验后直接判非法，返回空串让用户重填。
export function normalizePlanDate(input: string, now?: Date): string {
  const text = String(input || '').trim()
  if (!text) {
    return ''
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) {
    const parts = text.split('-').map(Number)
    return isValidCalendarDate(parts[0], parts[1], parts[2]) ? text : ''
  }
  const today = now instanceof Date && !isNaN(now.getTime()) ? now : new Date()
  const shift = (days: number) => {
    const d = new Date(
      today.getFullYear(),
      today.getMonth(),
      today.getDate() + days
    )
    return dateInputString(d)
  }
  if (text.indexOf('今天') === 0) {
    return shift(0)
  }
  if (text.indexOf('明天') === 0) {
    return shift(1)
  }
  if (text.indexOf('后天') === 0) {
    return shift(2)
  }
  const match = text.match(/^(\d{1,2})[月/-](\d{1,2})日?$/)
  if (match) {
    const month = Number(match[1])
    const day = Number(match[2])
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      const todayKey = dateInputString(today)
      let year = today.getFullYear()
      let value = dateInputString(new Date(year, month - 1, day))
      if (value < todayKey) {
        year += 1
        value = dateInputString(new Date(year, month - 1, day))
      }
      if (isValidCalendarDate(year, month, day)) {
        return value
      }
    }
  }
  return ''
}
