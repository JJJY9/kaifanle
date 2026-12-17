import { MEALS, NEXT_ACTION, STATUS_TEXT, mealName } from './constants'
import {
  clipText,
  formatTime,
  itemSummary,
  dateLabel,
  dateInputString
} from './format'

function asQty(value: any): number {
  const n = Number(value)
  return Number.isFinite(n) ? n : 0
}

// 订单条目：非数组/含 null 条目一律跳过，避免一条脏单拖垮整个厨房页
export function kitchenOrderItems(order: any): any[] {
  const raw = order && order.items
  if (!Array.isArray(raw)) {
    return []
  }
  return raw.filter(item => item && typeof item === 'object')
}

// 有效用餐日期（YYYY-MM-DD）：优先 scheduledDate，非法/缺失时间兜底空串
export function kitchenOrderDate(order: any): string {
  if (!order || typeof order !== 'object') {
    return ''
  }
  const scheduled = String(order.scheduledDate || '').trim()
  if (scheduled) {
    return scheduled
  }
  const ts = Number(order.createdAt)
  if (!Number.isFinite(ts) || ts <= 0) {
    return ''
  }
  return dateInputString(new Date(ts))
}

// 订单搜索文本：在单号/摘要/整单备注/地址/方式之外，把单品规格与单品备注也纳入
export function kitchenOrderSearchText(order: any): string {
  if (!order || typeof order !== 'object') {
    return ''
  }
  const parts: string[] = []
  const push = (value: any) => {
    if (value !== null && value !== undefined && value !== '') {
      parts.push(String(value))
    }
  }
  push(order.no)
  push(order.summary)
  push(order.note)
  push(order.address)
  push(order.mode)
  kitchenOrderItems(order).forEach(item => {
    push(item.name)
    if (Array.isArray(item.specs)) {
      item.specs.forEach(push)
    } else {
      push(item.specs)
    }
    push(item.note)
  })
  return parts.join(' ').toLowerCase()
}

// 历史订单搜索文本：额外包含评价、回复与评价标签
export function kitchenHistorySearchText(order: any): string {
  if (!order || typeof order !== 'object') {
    return ''
  }
  const extra: string[] = []
  const push = (value: any) => {
    if (value !== null && value !== undefined && value !== '') {
      extra.push(String(value))
    }
  }
  push(order.feedback)
  push(order.ownerReply)
  if (Array.isArray(order.ratingTags)) {
    order.ratingTags.forEach(push)
  }
  return [kitchenOrderSearchText(order), extra.join(' ').toLowerCase()]
    .filter(Boolean)
    .join(' ')
}

export function buildKitchenOrderView(
  order: any,
  dishById: Record<string, any>,
  now: number,
  todayKey: string
): any {
  const src = order && typeof order === 'object' ? order : {}
  const dishes = dishById || {}
  const items = kitchenOrderItems(src)
  const createdTs = Number(src.createdAt)
  const validCreated = Number.isFinite(createdTs) && createdTs > 0
  const createdDate = validCreated ? dateInputString(new Date(createdTs)) : ''
  const createdToday = Boolean(createdDate) && createdDate === todayKey
  const effectiveDate = kitchenOrderDate(src)
  // 提前下的预订单不算「已等」，避免凌晨把今天的预订标成超时
  const trackWait =
    createdToday && (String(src.scheduledDate || '') || createdDate) === todayKey
  const totalQty = items.reduce((sum: number, item: any) => sum + asQty(item.qty), 0)
  const urgeCount = Math.max(0, Math.floor(asQty(src.urgeCount)))
  const rating = Number(src.rating)
  const profile =
    src.profile && typeof src.profile === 'object' ? src.profile : null
  const dislikes =
    profile && Array.isArray(profile.dislikes)
      ? profile.dislikes.filter((name: any) => Boolean(name))
      : []
  const tastes =
    profile && Array.isArray(profile.tastes)
      ? profile.tastes.filter((name: any) => Boolean(name))
      : []
  const minutesWaited =
    trackWait && validCreated ? Math.floor((now - createdTs) / 60000) : 0
  return {
    ...src,
    statusText: STATUS_TEXT[src.status] || '',
    mealText: mealName(src.meal),
    timeText: validCreated ? formatTime(createdTs) : '—',
    dateText: effectiveDate ? dateLabel(effectiveDate, todayKey) : '—',
    groupKey: effectiveDate,
    summary:
      itemSummary(items.map((item: any) => String(item.name || ''))) +
      ` · 共 ${totalQty} 份`,
    urged: Boolean(
      Number(src.urgedAt) > 0 && now - Number(src.urgedAt) < 30 * 60 * 1000
    ),
    urgeCount,
    urgeText: urgeCount > 1 ? ` · 催了 ${urgeCount} 次` : '',
    ratingText:
      rating === 3
        ? '😋 好吃'
        : rating === 2
        ? '🙂 一般'
        : rating === 1
        ? '😵 翻车'
        : '',
    feedback: src.feedback || '',
    noteUpdated: Boolean(src.noteUpdatedAt),
    slotUpdated: Boolean(src.slotUpdatedAt),
    ratingTags: Array.isArray(src.ratingTags) ? src.ratingTags.slice(0, 4) : [],
    ratingImages: Array.isArray(src.ratingImages)
      ? src.ratingImages.slice(0, 3)
      : [],
    canReply: src.status === 'completed' && [1, 2, 3].indexOf(rating) > -1,
    waitText:
      trackWait && validCreated && minutesWaited >= 10
        ? `等了 ${minutesWaited} 分钟`
        : '',
    urgent:
      trackWait &&
      validCreated &&
      minutesWaited >= 15 &&
      ['pending', 'accepted', 'cooking'].indexOf(src.status) > -1,
    totalQty,
    lastMessageText: (() => {
      const messages = Array.isArray(src.messages) ? src.messages : []
      const last = messages[messages.length - 1]
      if (!last || typeof last !== 'object') {
        return ''
      }
      const prefix = last.role === 'admin' ? '掌勺人' : '她'
      const content = String(last.content || '')
      return `${prefix}：${clipText(content, 30)}`
    })(),
    messageBadge: Math.max(0, Math.floor(asQty(src.adminUnread))),
    allergyText: (() => {
      const seen: Record<string, boolean> = {}
      const list: string[] = []
      items.forEach((item: any) => {
        const dish = dishes[item.dishId]
        const itemAllergens = Array.isArray(item.allergens)
          ? item.allergens
          : []
        const allergens = itemAllergens.length
          ? itemAllergens
          : dish && Array.isArray(dish.allergens)
          ? dish.allergens
          : []
        allergens.forEach((value: any) => {
          const name = String(value || '').trim()
          if (name && !seen[name]) {
            seen[name] = true
            list.push(name)
          }
        })
      })
      return list.join('、')
    })(),
    itemLines: items.map((item: any, index: number) => ({
      key: `${src.id}-${index}`,
      dishId: item.dishId,
      hasRecipe: Boolean(
        dishes[item.dishId] && dishes[item.dishId].recipe
      ),
      name: String(item.name || ''),
      qty: asQty(item.qty),
      specText: Array.isArray(item.specs)
        ? item.specs.join(' / ')
        : typeof item.specs === 'string'
        ? item.specs
        : '',
      note: item.note
    })),
    profileText:
      dislikes.length || tastes.length
        ? [
            dislikes.length ? `忌口：${dislikes.join('、')}` : '',
            tastes.length ? `口味：${tastes.join('、')}` : ''
          ]
            .filter(Boolean)
            .join(' · ')
        : '',
    actionText: NEXT_ACTION[src.status] || '',
    actionLabel: (NEXT_ACTION[src.status] || '') + ' →'
  }
}

export interface KitchenPrepSummary {
  prepItems: Array<{ name: string; qty: number }>
  prepGroups: Array<{
    meal: string
    mealText: string
    items: Array<{ name: string; qty: number }>
    total: number
    allergyText: string
  }>
  prepIngredients: Array<{ key: string; name: string; text: string }>
  prepTotal: number
}

// 今日备菜 / 采购食材汇总：按用餐日期等于今天汇总，畸形条目跳过
export function buildKitchenPrep(
  orders: any,
  dishById: Record<string, any>,
  todayKey: string
): KitchenPrepSummary {
  const dishes = dishById || {}
  const todayOrders = (Array.isArray(orders) ? orders : []).filter(
    order =>
      order &&
      typeof order === 'object' &&
      kitchenOrderDate(order) === todayKey
  )
  const prepMap: Record<string, number> = {}
  const prepMealMap: Record<string, Record<string, number>> = {
    breakfast: {},
    lunch: {},
    dinner: {}
  }
  const prepMealAllergens: Record<string, Record<string, boolean>> = {
    breakfast: {},
    lunch: {},
    dinner: {}
  }
  todayOrders.forEach(order => {
    const bucket = prepMealMap[order.meal] || prepMealMap.lunch
    const allergenBucket =
      prepMealAllergens[order.meal] || prepMealAllergens.lunch
    kitchenOrderItems(order).forEach(item => {
      const name = String(item.name || '')
      const qty = asQty(item.qty)
      if (name) {
        prepMap[name] = (prepMap[name] || 0) + qty
        bucket[name] = (bucket[name] || 0) + qty
      }
      const dish = dishes[item.dishId]
      const itemAllergens = Array.isArray(item.allergens)
        ? item.allergens
        : []
      const allergens = itemAllergens.length
        ? itemAllergens
        : dish && Array.isArray(dish.allergens)
        ? dish.allergens
        : []
      allergens.forEach((value: any) => {
        const label = String(value || '').trim()
        if (label) {
          allergenBucket[label] = true
        }
      })
    })
  })
  const prepItems = Object.keys(prepMap)
    .map(name => ({ name, qty: prepMap[name] }))
    .sort((a, b) => b.qty - a.qty)
  const prepGroups = MEALS.map(meal => {
    const items = Object.keys(prepMealMap[meal.id] || {})
      .map(name => ({ name, qty: prepMealMap[meal.id][name] }))
      .sort((a, b) => b.qty - a.qty)
    return {
      meal: meal.id,
      mealText: mealName(meal.id),
      items,
      total: items.reduce((sum, item) => sum + item.qty, 0),
      allergyText: Object.keys(prepMealAllergens[meal.id] || {}).join('、')
    }
  }).filter(group => group.items.length)
  const prepTotal = prepItems.reduce((sum, item) => sum + item.qty, 0)

  const ingNum: Record<string, number> = {}
  const ingText: Record<
    string,
    { name: string; amount: string; portions: number }
  > = {}
  todayOrders.forEach(order => {
    kitchenOrderItems(order).forEach(item => {
      const dish = dishes[item.dishId]
      if (!dish || !Array.isArray(dish.ingredients)) {
        return
      }
      const qty = asQty(item.qty)
      dish.ingredients.forEach((line: string) => {
        const match = String(line || '').match(/^(\S+)\s*(.*)$/)
        if (!match) {
          return
        }
        const name = match[1]
        const amount = String(match[2] || '').trim()
        const num = amount.match(/^(\d+(?:\.\d+)?)\s*(.*)$/)
        if (num) {
          const key = `${name}|${num[2]}`
          ingNum[key] = (ingNum[key] || 0) + Number(num[1]) * qty
        } else {
          const key = `${name}|${amount || '适量'}`
          if (!ingText[key]) {
            ingText[key] = {
              name,
              amount: amount || '适量',
              portions: 0
            }
          }
          ingText[key].portions += qty
        }
      })
    })
  })
  const formatAmount = (value: number) =>
    String(Math.round(value * 10) / 10)
  const prepIngredients = Object.keys(ingNum)
    .map(key => {
      const parts = key.split('|')
      return {
        key,
        name: parts[0],
        text: `${formatAmount(ingNum[key])}${parts[1] || ''}`
      }
    })
    .concat(
      Object.keys(ingText).map(key => ({
        key,
        name: ingText[key].name,
        text: `${ingText[key].amount}（${ingText[key].portions} 份）`
      }))
    )
    .sort((a, b) => a.name.localeCompare(b.name))

  return { prepItems, prepGroups, prepIngredients, prepTotal }
}

// 重要日子展示：天数数值化，避免字符串 "0" 被显示成「还有 0 天」
export function decorateKitchenSpecialDays(days: any): any[] {
  return (Array.isArray(days) ? days : [])
    .filter(day => day && typeof day === 'object')
    .map((day, index) => {
      const dateParts = String(day.date || '').split('-')
      const daysNum = Number(day.days)
      const validDays = day.days !== null && day.days !== '' && Number.isFinite(daysNum)
      return {
        key: `${day.kind}-${day.date}-${index}`,
        kind: day.kind,
        days: validDays ? daysNum : null,
        emoji: day.kind === 'birthday' ? '🎂' : '💗',
        label: day.kind === 'birthday' ? '生日' : '纪念日',
        dateText:
          dateParts.length === 2
            ? `${Number(dateParts[0])}月${Number(dateParts[1])}日`
            : String(day.date || ''),
        daysText: validDays
          ? daysNum === 0
            ? '今天'
            : daysNum === 1
            ? '明天'
            : `还有 ${daysNum} 天`
          : '',
        urgent: validDays && daysNum <= 3
      }
    })
}

export interface KitchenDishViewOptions {
  keyword?: any
  filter?: any
  category?: any
  lowStockLimit?: any
}

const DISH_FILTER_KEYS = ['all', 'low', 'soldout', 'off', 'missing', 'cost']

export function normalizeKitchenLowStockLimit(value: any): number {
  const n = Number(value)
  return Number.isFinite(n) && n >= 0 && n <= 99 ? Math.floor(n) : 3
}

export function isKitchenDishFilterKey(value: any): boolean {
  return DISH_FILTER_KEYS.indexOf(String(value || '')) > -1
}

function joinDishText(value: any): string {
  if (Array.isArray(value)) {
    return value
      .filter(item => item !== null && item !== undefined && item !== '')
      .map(item => String(item))
      .join(' ')
  }
  return typeof value === 'string' ? value : ''
}

// 厨房菜品管理视图：搜索/分类/状态筛选与计数。
// 对畸形菜品/分类数据容错（null 条目、tags/ingredients 非数组），避免整块列表渲染抛错。
export function buildKitchenDishView(
  dishesInput: any,
  categoriesInput: any,
  options: KitchenDishViewOptions
) {
  const dishes = (Array.isArray(dishesInput) ? dishesInput : []).filter(
    dish => dish && typeof dish === 'object'
  )
  const seenCategory: Record<string, boolean> = {}
  const categories: Array<{ id: string; name: string }> = []
  ;(Array.isArray(categoriesInput) ? categoriesInput : []).forEach(cat => {
    if (!cat || typeof cat !== 'object' || !cat.id) {
      return
    }
    const id = String(cat.id)
    if (seenCategory[id]) {
      return
    }
    seenCategory[id] = true
    categories.push({ id, name: String(cat.name || cat.id) })
  })
  const opts = options || {}
  const keyword = String(
    opts.keyword === undefined || opts.keyword === null ? '' : opts.keyword
  )
    .trim()
    .toLowerCase()
  const filter = String(opts.filter || 'all')
  const category = String(opts.category || 'all')
  const limit = normalizeKitchenLowStockLimit(opts.lowStockLimit)
  const low = (dish: any) =>
    dish.status === 'on' &&
    typeof dish.stock === 'number' &&
    dish.stock >= 0 &&
    dish.stock <= limit
  const soldout = (dish: any) => dish.status === 'soldout' || dish.stock === 0
  const noCost = (dish: any) => !(Number(dish.cost) > 0)
  const categoryName = (categoryId: any) => {
    const found = categories.find(item => item.id === categoryId)
    return found ? found.name : ''
  }
  const displayDishes = dishes.filter(dish => {
    if (category !== 'all' && dish.categoryId !== category) {
      return false
    }
    if (keyword) {
      const haystack = `${dish.name || ''} ${dish.desc || ''} ${categoryName(
        dish.categoryId
      )} ${joinDishText(dish.tags)} ${joinDishText(
        dish.ingredients
      )}`.toLowerCase()
      if (haystack.indexOf(keyword) === -1) {
        return false
      }
    }
    if (filter === 'low') {
      return low(dish)
    }
    if (filter === 'soldout') {
      return soldout(dish)
    }
    if (filter === 'off') {
      return dish.status === 'off'
    }
    if (filter === 'missing') {
      return !dish.recipe
    }
    if (filter === 'cost') {
      return noCost(dish)
    }
    return true
  })
  const categoryOptions: Array<{ id: string; name: string }> = [
    { id: 'all', name: '全部分类' }
  ].concat(categories)
  return {
    displayDishes,
    dishCategoryOptions: categoryOptions,
    dishFilters: [
      { key: 'all', label: '全部', count: dishes.length },
      { key: 'low', label: '低库存', count: dishes.filter(low).length },
      {
        key: 'soldout',
        label: '售罄',
        count: dishes.filter(soldout).length
      },
      {
        key: 'off',
        label: '已下架',
        count: dishes.filter(dish => dish.status === 'off').length
      },
      {
        key: 'missing',
        label: '缺做法',
        count: dishes.filter(dish => !dish.recipe).length
      },
      { key: 'cost', label: '缺成本', count: dishes.filter(noCost).length }
    ]
  }
}

// 微信 wx.showActionSheet 的 itemList 最多 6 项，超出时整个调用直接失败。
// 分类数量没有上限，按页切分：本页放不下时最后一项让位给「更多分类」。
export const ACTION_SHEET_MAX_ITEMS = 6
export const CATEGORY_SHEET_MORE_TEXT = '更多分类'

export function categorySheetPage(
  namesInput: any,
  offsetInput: any
): { items: string[]; nextOffset: number; hasMore: boolean } {
  const names = (Array.isArray(namesInput) ? namesInput : []).map(item =>
    String(item === null || item === undefined ? '' : item)
  )
  const offset = Math.min(
    Math.max(0, Math.floor(Number(offsetInput) || 0)),
    names.length
  )
  const remaining = names.length - offset
  if (remaining <= ACTION_SHEET_MAX_ITEMS) {
    return {
      items: names.slice(offset),
      nextOffset: names.length,
      hasMore: false
    }
  }
  const take = ACTION_SHEET_MAX_ITEMS - 1
  return {
    items: names.slice(offset, offset + take).concat(CATEGORY_SHEET_MORE_TEXT),
    nextOffset: offset + take,
    hasMore: true
  }
}
