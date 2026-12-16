import type { Category, MealId, MenuTemplate } from '../services/types'

export const MAX_TEMPLATES_PER_MEAL = 5

export interface BusinessNumberResult {
  ok: boolean
  value: number
}

// 营业设置里的整数输入框：空值按默认处理，非空但非法（小数/负号/超范围）明确报错，
// 不再静默保存成默认值
export function parseBusinessNumber(
  raw: string | number | null | undefined,
  min: number,
  max: number,
  fallback: number
): BusinessNumberResult {
  const text = String(raw === undefined || raw === null ? '' : raw).trim()
  if (!text) {
    return { ok: true, value: fallback }
  }
  const value = Number(text)
  if (
    !isFinite(value) ||
    !Number.isInteger(value) ||
    value < min ||
    value > max
  ) {
    return { ok: false, value: fallback }
  }
  return { ok: true, value }
}

// 截单时间必须是合法 HH:mm（00:00-23:59）。只校验两位数字会让 25:61 这类
// 损坏数据通过，页面按 hour*60+minute 比较后该餐次永远不截单
export function sanitizeDeadline(value: any, fallback: string): string {
  const text = String(value === undefined || value === null ? '' : value)
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(text) ? text : fallback
}

// 营业设置页只展示「今天起 8 天」的休息日开关。保存时合并：
// 窗口内的按开关取值；窗口外已经过去的日期丢弃，窗口外的未来休息日保留，
// 避免改其他设置时把之前设好的远期休息日悄悄删掉
export function mergeClosedDates(
  previous: string[],
  options: Array<{ value: string; closed: boolean }>,
  today: string
): string[] {
  const result: string[] = []
  const push = (value: string) => {
    if (result.indexOf(value) === -1) {
      result.push(value)
    }
  }
  const inOptions: Record<string, boolean> = {}
  options.forEach(option => {
    inOptions[option.value] = true
    if (option.closed) {
      push(option.value)
    }
  })
  ;(Array.isArray(previous) ? previous : []).forEach(date => {
    if (
      /^\d{4}-\d{2}-\d{2}$/.test(date) &&
      !inOptions[date] &&
      date > today
    ) {
      push(date)
    }
  })
  return result.sort()
}

// 营业设置页停留跨零点后重建日期选项前，先汇总当前以勾选为准的休息日：
// 旧窗口内的日期按页面上的开关状态覆盖加载时的旧值，窗口外的旧休息日继续保留
export function collectClosedDates(
  previousOptions: Array<{ value: string; closed: boolean }>,
  previousClosedDates: string[]
): string[] {
  const set: Record<string, boolean> = {}
  ;(Array.isArray(previousClosedDates) ? previousClosedDates : []).forEach(
    date => {
      if (typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date)) {
        set[date] = true
      }
    }
  )
  ;(Array.isArray(previousOptions) ? previousOptions : []).forEach(option => {
    if (!option || typeof option.value !== 'string' || !option.value) {
      return
    }
    if (option.closed) {
      set[option.value] = true
    } else {
      delete set[option.value]
    }
  })
  return Object.keys(set).sort()
}

function nextTemplateId(
  list: MenuTemplate[],
  base: string
): string {
  let id = base
  let n = 1
  while (list.some(template => template.id === id)) {
    id = `${base}-${n}`
    n++
  }
  return id
}

const VALID_MEALS: MealId[] = ['breakfast', 'lunch', 'dinner']

// 菜单模板可能来自被写坏的本地存储或旧云端数据（非数组、null 条目、
// dishIds 非数组、时间非数值），读取时统一清洗，避免排序/套用直接抛错
export function sanitizeTemplateList(raw: any): MenuTemplate[] {
  if (!Array.isArray(raw)) {
    return []
  }
  const result: MenuTemplate[] = []
  raw.forEach((item: any, index: number) => {
    if (!item || typeof item !== 'object') {
      return
    }
    const name = String(item.name === undefined || item.name === null ? '' : item.name)
      .trim()
      .slice(0, 12)
    const meal: MealId =
      VALID_MEALS.indexOf(item.meal) > -1 ? item.meal : 'lunch'
    const dishIds: string[] = []
    if (Array.isArray(item.dishIds)) {
      item.dishIds.forEach((id: any) => {
        if (typeof id === 'string' && id && dishIds.indexOf(id) === -1) {
          dishIds.push(id)
        }
      })
    }
    if (!name || !dishIds.length) {
      return
    }
    const updatedAt = Number(item.updatedAt)
    result.push({
      id: String(item.id || `tpl-${index}`).slice(0, 40),
      name,
      meal,
      dishIds: dishIds.slice(0, 50),
      updatedAt: isFinite(updatedAt) && updatedAt > 0 ? updatedAt : 0
    })
  })
  return result
}

// 存菜单模板：同餐次同名覆盖，否则新增；每餐最多保留 max 个（最新优先），
// 其他餐次的模板原样保留
export function nextTemplateList(
  list: MenuTemplate[],
  input: {
    name: string
    meal: MealId
    dishIds: string[]
    now: number
    max?: number
  }
): MenuTemplate[] {
  const max = input.max || MAX_TEMPLATES_PER_MEAL
  const source = sanitizeTemplateList(list)
  const same = source.find(
    template =>
      template.meal === input.meal && template.name === input.name
  )
  const updated = same
    ? source.map(template =>
        template.id === same.id
          ? {
              ...template,
              name: input.name,
              dishIds: input.dishIds.slice(),
              updatedAt: input.now
            }
          : template
      )
    : source.concat({
        id: nextTemplateId(source, `tpl-${input.now}`),
        name: input.name,
        meal: input.meal,
        dishIds: input.dishIds.slice(),
        updatedAt: input.now
      })
  const mine = updated
    .filter(template => template.meal === input.meal)
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, max)
  const keep: Record<string, boolean> = {}
  mine.forEach(template => {
    keep[template.id] = true
  })
  return updated.filter(
    template => template.meal !== input.meal || keep[template.id]
  )
}

// 与服务端 saveCategory 口径一致：去空白后 1~8 个字
export function normalizeCategoryName(
  raw: any,
  maxLength = 8
): { ok: boolean; name: string } {
  const name = String(raw === undefined || raw === null ? '' : raw).trim()
  return { ok: name.length > 0 && name.length <= maxLength, name }
}

export const DEFAULT_CATEGORY_COLOR = '#FFD23F'

// 分类列表来自被写坏的缓存或旧云端数据（非数组、null 条目、缺 id/名称、
// 非法颜色）时统一清洗：跳过坏条目、id 去重（避免 wx:key 冲突）、
// 非法颜色回落默认色（避免拼进 style 背景）
export function sanitizeCategoryList(raw: any): Category[] {
  if (!Array.isArray(raw)) {
    return []
  }
  const result: Category[] = []
  const seen: Record<string, boolean> = {}
  raw.forEach((item: any) => {
    if (!item || typeof item !== 'object') {
      return
    }
    const idRaw =
      item.id !== undefined && item.id !== null ? item.id : item._id
    const id =
      idRaw === undefined || idRaw === null ? '' : String(idRaw).trim()
    if (!id || seen[id]) {
      return
    }
    const name = String(
      item.name === undefined || item.name === null ? '' : item.name
    ).trim()
    if (!name) {
      return
    }
    const color = /^#[0-9a-fA-F]{6}$/.test(item.color || '')
      ? item.color
      : DEFAULT_CATEGORY_COLOR
    seen[id] = true
    result.push({ id, name, color })
  })
  return result
}
