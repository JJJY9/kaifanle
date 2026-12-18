import type { DishInput, MealId } from '../services/types'
import { formatDate, roundMoney } from './format'
import { splitDishList } from './dish-parse'

export const DISH_COLORS = ['#FFD23F', '#2D9CFF', '#FF6B35', '#FF5C8A', '#2FBF71']
const MEAL_IDS: MealId[] = ['breakfast', 'lunch', 'dinner']
const DISH_STATUSES: Array<DishInput['status']> = ['on', 'soldout', 'off']

function asArray(value: any): any[] {
  return Array.isArray(value) ? value : []
}

function finiteNumber(value: any): number | null {
  if (value === null || value === undefined || value === '') {
    return null
  }
  const n = Number(value)
  return isFinite(n) ? n : null
}

function dateText(value: any): string {
  const ts = finiteNumber(value)
  return ts !== null && ts > 0 ? formatDate(ts) : '—'
}

export interface StockLogView {
  id: string
  text: string
  timeText: string
}

// 库存变动记录视图：缺字段/坏时间不再渲染出「undefined」或 NaN 日期
export function buildStockLogView(log: any, fallbackIndex = 0): StockLogView {
  const item = log && typeof log === 'object' ? log : {}
  const label =
    item.source === 'order'
      ? '下单扣减'
      : item.source === 'cancel'
      ? '取消回补'
      : '手动调整'
  const delta = finiteNumber(item.delta)
  const after = finiteNumber(item.after)
  const deltaText =
    delta !== null
      ? `${delta > 0 ? '+' : ''}${delta}`
      : after !== null
      ? `改为 ${after}`
      : '—'
  const rawId = item.id === undefined || item.id === null ? '' : String(item.id)
  return {
    id: rawId || `log-${fallbackIndex}`,
    text: `${deltaText} · ${label}${item.orderNo ? ` #${item.orderNo}` : ''}`,
    timeText: dateText(item.createdAt)
  }
}

export interface PriceHistoryView {
  key: string
  text: string
  timeText: string
}

// 最近 3 次调价，新到旧；缺 at 时不能退化成「今天」（formatDate 默认取当前时间）
export function buildPriceHistoryView(list: any): PriceHistoryView[] {
  return asArray(list)
    .map((item, index) => ({ item, index }))
    .filter(entry => entry.item && typeof entry.item === 'object')
    .slice(-3)
    .reverse()
    .map(entry => {
      const item = entry.item
      const from = finiteNumber(item.from)
      const to = finiteNumber(item.to)
      return {
        // wx:key 只能取 item 的属性名，带源数组下标避免同价记录 key 重复
        key: `price-${entry.index}`,
        text: `${from !== null ? `¥${from}` : '¥—'} → ${
          to !== null ? `¥${to}` : '¥—'
        }`,
        timeText: dateText(item.at)
      }
    })
}

export interface SalesDayView {
  date: string
  label: string
  qty: number
  height: number
}

export interface SalesView {
  salesText: string
  salesDaily: SalesDayView[]
}

// 近 30 天销量与近 7 天趋势：非数组/坏数量容错，负数量按 0
export function buildSalesView(sales: any): SalesView {
  const data = sales && typeof sales === 'object' ? sales : {}
  const qtyRaw = Number(data.qty)
  const qty = isFinite(qtyRaw) && qtyRaw > 0 ? Math.floor(qtyRaw) : 0
  const ordersRaw = Number(data.orders)
  const orders = isFinite(ordersRaw) && ordersRaw > 0 ? Math.floor(ordersRaw) : 0
  const salesText = qty
    ? `近 30 天卖出 ${qty} 份 · ${orders} 单`
    : '近 30 天还没卖过'
  const days = asArray(data.daily).map(day => {
    const item = day && typeof day === 'object' ? day : {}
    const dayQtyRaw = Number(item.qty)
    return {
      date: String(item.date || ''),
      label: String(item.label || ''),
      qty: isFinite(dayQtyRaw) && dayQtyRaw > 0 ? Math.floor(dayQtyRaw) : 0
    }
  })
  const max = Math.max(1, ...days.map(day => day.qty))
  return {
    salesText,
    salesDaily: days.map(day => ({
      ...day,
      height: day.qty ? Math.max(8, Math.round((day.qty / max) * 100)) : 3
    }))
  }
}

// 单份毛利提示：价格/成本按分取整后再算（与服务端保存时的成本口径一致）
export function buildMarginText(priceInput: any, costInput: any): string {
  const priceText = String(
    priceInput === undefined || priceInput === null ? '' : priceInput
  ).trim()
  const costText = String(
    costInput === undefined || costInput === null ? '' : costInput
  ).trim()
  if (!priceText || !costText) {
    return ''
  }
  const priceValue = Number(priceText)
  const costValue = Number(costText)
  if (
    !isFinite(priceValue) ||
    priceValue <= 0 ||
    !isFinite(costValue) ||
    costValue < 0
  ) {
    return ''
  }
  const price = roundMoney(priceValue)
  const cost = roundMoney(costValue)
  const profit = roundMoney(price - cost)
  const rate = Math.round((profit / price) * 100)
  return `¥${profit.toFixed(2)} · ${rate}%`
}

export function normalizeAddonRows(addons: any): Array<{
  key: string
  id: string
  name: string
  price: string
}> {
  return asArray(addons)
    .filter(addon => addon && typeof addon === 'object')
    .map((addon, index) => {
      const id = addon.id === undefined || addon.id === null ? '' : String(addon.id)
      const price = finiteNumber(addon.price)
      return {
        key: id || `k${index}`,
        id,
        name: String(addon.name || ''),
        price: price !== null ? String(price) : ''
      }
    })
}

export interface DishFormSnapshot {
  id?: string
  name?: any
  desc?: any
  price?: any
  priceBase?: any
  cost?: any
  stock?: any
  stockBase?: any
  categoryId?: any
  selectedMeals?: any
  status?: any
  isRecommended?: any
  image?: any
  recipe?: any
  ingredientsText?: any
  tagsText?: any
  spicyText?: any
  allergensText?: any
  colorIndex?: any
  addons?: any
}

export const MAX_ADDON_ROWS = 10

// 表单 → 保存入参；校验口径与云函数 saveDish 对齐，非法颜色/状态/下标回落默认值
export function buildDishPayload(
  form: DishFormSnapshot | null | undefined
): { error: string; payload: DishInput | null } {
  const data = form && typeof form === 'object' ? form : {}
  const fail = (error: string) => ({ error, payload: null })

  const name = String(data.name === undefined || data.name === null ? '' : data.name).trim()
  if (!name) {
    return fail('给菜起个名字吧')
  }
  if (name.length > 20) {
    return fail('菜名最多 20 个字')
  }
  const priceText = String(
    data.price === undefined || data.price === null ? '' : data.price
  ).trim()
  const price = Number(priceText)
  if (!priceText || !isFinite(price) || price < 0 || price > 999) {
    return fail('价格需要是 0-999 的数字')
  }
  const costText = String(
    data.cost === undefined || data.cost === null ? '' : data.cost
  ).trim()
  const cost = costText ? Number(costText) : 0
  if (!isFinite(cost) || cost < 0 || cost > 999) {
    return fail('成本需要是 0-999 的数字')
  }
  const categoryId = String(
    data.categoryId === undefined || data.categoryId === null ? '' : data.categoryId
  )
  if (!categoryId) {
    return fail('先选一个分类')
  }
  const stockText = String(
    data.stock === undefined || data.stock === null ? '' : data.stock
  ).trim()
  const stock = Number(stockText)
  if (!/^-?\d+$/.test(stockText) || stock < -1 || stock > 9999) {
    return fail('库存填 -1 或 0-9999 的整数')
  }
  const meals: MealId[] = []
  asArray(data.selectedMeals).forEach(meal => {
    if (MEAL_IDS.indexOf(meal) > -1 && meals.indexOf(meal) === -1) {
      meals.push(meal)
    }
  })
  if (!meals.length) {
    return fail('至少选择一个餐次')
  }

  const addons = asArray(data.addons)
    .filter(addon => addon && typeof addon === 'object' && String(addon.name || '').trim())
    .slice(0, MAX_ADDON_ROWS)
    .map((addon, index) => ({
      // 重新编号，避免删掉再加后 id 重复
      id: `a${index + 1}`,
      name: String(addon.name).trim().slice(0, 10),
      price: Math.min(999, Math.max(0, Number(addon.price) || 0))
    }))

  const colorIndexRaw = Number(data.colorIndex)
  const colorIndex =
    Number.isInteger(colorIndexRaw) && colorIndexRaw >= 0 && colorIndexRaw < DISH_COLORS.length
      ? colorIndexRaw
      : 0
  const status = DISH_STATUSES.indexOf(data.status) > -1 ? data.status : 'on'
  const id = data.id === undefined || data.id === null ? '' : String(data.id)
  const priceBaseRaw = Number(data.priceBase)
  const stockBaseRaw = Number(data.stockBase)

  const payload: DishInput = {
    id: id || undefined,
    name,
    desc: String(data.desc === undefined || data.desc === null ? '' : data.desc).trim(),
    price,
    cost,
    priceBase: isFinite(priceBaseRaw) ? priceBaseRaw : 0,
    categoryId,
    tags: splitDishList(String(data.tagsText || ''), 5, 8),
    spicyLevels: splitDishList(String(data.spicyText || ''), 5, 4),
    addons,
    color: DISH_COLORS[colorIndex],
    meals,
    status: status as DishInput['status'],
    stock,
    stockBase: isFinite(stockBaseRaw) ? stockBaseRaw : -1,
    isRecommended: Boolean(data.isRecommended),
    image: data.image === undefined || data.image === null ? '' : String(data.image),
    recipe: String(data.recipe === undefined || data.recipe === null ? '' : data.recipe).trim(),
    ingredients: String(
      data.ingredientsText === undefined || data.ingredientsText === null
        ? ''
        : data.ingredientsText
    )
      .split('\n')
      .map(line => line.trim().slice(0, 30))
      .filter(Boolean)
      .slice(0, 15),
    allergens: splitDishList(String(data.allergensText || ''), 6, 10)
  }
  return { error: '', payload }
}
