import type { CartLine, MealId } from '../services/types'
import { currentMeal, dateInputString, roundMoney } from '../utils/format'
import { MAX_LINE_QTY, clampLineQty } from '../utils/order-rules'

type Listener = (lines: CartLine[]) => void

const CART_KEY = 'kfl_cart_v1'
const MEALS: MealId[] = ['breakfast', 'lunch', 'dinner']

function normalizeMeal(value: any): MealId {
  return MEALS.indexOf(value) > -1 ? value : currentMeal()
}

function normalizeDate(value: any): string {
  return /^\d{4}-\d{2}-\d{2}$/.test(String(value || ''))
    ? String(value)
    : dateInputString()
}

export function cartLineKey(
  line: Pick<CartLine, 'date' | 'meal' | 'dishId' | 'specs' | 'note'>
): string {
  return [line.date, line.meal, line.dishId, line.specs.join('|'), line.note].join('::')
}

function lineKey(line: CartLine): string {
  return cartLineKey(line)
}

// 只统计今天及以后的分组：过期分组在购物车页只能清掉，不应继续挂在 tabBar 角标上
export function countActiveCartLines(lines: CartLine[], today: string): number {
  if (!Array.isArray(lines)) {
    return 0
  }
  return lines.reduce((sum, line) => {
    if (!line || (line.date && String(line.date) < today)) {
      return sum
    }
    const qty = Math.floor(Number(line.qty))
    return sum + (Number.isFinite(qty) && qty > 0 ? qty : 0)
  }, 0)
}

export class CartStore {
  private lines: CartLine[] = []
  private listeners: Listener[] = []

  constructor() {
    try {
      const raw = wx.getStorageSync(CART_KEY)
      if (raw) {
        const lines = JSON.parse(raw)
        if (Array.isArray(lines)) {
          // 旧版购物车没有 meal，按打开时的餐次迁移，并重算包含餐次的 key
          const migrated = lines
            .filter(line => line && line.dishId)
            .map(line => {
              const next: CartLine = {
                ...line,
                meal: normalizeMeal(line.meal),
                date: normalizeDate(line.date),
                specs: Array.isArray(line.specs) ? line.specs.map(String) : [],
                note: typeof line.note === 'string' ? line.note : '',
                price: roundMoney(line.price),
                qty: clampLineQty(line.qty)
              }
              next.key = lineKey(next)
              return next
            })
          // 迁移后可能撞 key（例如旧数据同一道菜多条），按 key 合并数量
          const merged: CartLine[] = []
          migrated.forEach(line => {
            const found = merged.find(item => item.key === line.key)
            if (found) {
              found.qty = clampLineQty(found.qty + line.qty)
            } else {
              merged.push(line)
            }
          })
          this.lines = merged
        }
      }
    } catch (e) {
      // 本地购物车损坏时从空开始
    }
  }

  subscribe(fn: Listener): () => void {
    this.listeners.push(fn)
    fn(this.snapshot())
    return () => {
      this.listeners = this.listeners.filter(item => item !== fn)
    }
  }

  // 返回实际加入的数量：同 key 合并后单道菜上限 MAX_LINE_QTY，超出部分不再累加
  add(line: CartLine): number {
    const next: CartLine = {
      ...line,
      specs: Array.isArray(line.specs) ? line.specs.map(String) : [],
      note: typeof line.note === 'string' ? line.note : '',
      price: roundMoney(line.price),
      qty: clampLineQty(line.qty)
    }
    const key = lineKey(next)
    next.key = key
    const found = this.lines.find(item => item.key === key)
    let added = 0
    if (found) {
      added = Math.min(next.qty, MAX_LINE_QTY - found.qty)
      if (added > 0) {
        found.qty += added
      }
      found.price = next.price
      found.name = next.name
      found.color = next.color
    } else {
      added = next.qty
      this.lines.push(next)
    }
    this.persist()
    this.emit()
    return added
  }

  changeQty(key: string, delta: number): void {
    const line = this.lines.find(item => item.key === key)
    const step = Number(delta)
    if (!line || !Number.isInteger(step) || step === 0) {
      return
    }
    const nextQty = line.qty + step
    if (!Number.isFinite(nextQty) || nextQty <= 0) {
      this.lines = this.lines.filter(item => item.key !== key)
    } else {
      line.qty = Math.min(MAX_LINE_QTY, nextQty)
    }
    this.persist()
    this.emit()
  }

  updatePrice(key: string, price: number): void {
    const line = this.lines.find(item => item.key === key)
    const next = roundMoney(price)
    if (!line || line.price === next) {
      return
    }
    line.price = next
    this.persist()
    this.emit()
  }

  remove(key: string): void {
    this.lines = this.lines.filter(item => item.key !== key)
    this.persist()
    this.emit()
  }

  clear(): void {
    this.lines = []
    this.persist()
    this.emit()
  }

  clearMeal(meal: MealId): void {
    this.lines = this.lines.filter(line => line.meal !== meal)
    this.persist()
    this.emit()
  }

  clearSlot(meal: MealId, date: string): void {
    this.lines = this.lines.filter(
      line => !(line.meal === meal && line.date === date)
    )
    this.persist()
    this.emit()
  }

  getLines(): CartLine[] {
    return this.snapshot()
  }

  getCount(): number {
    return this.lines.reduce((sum, line) => sum + line.qty, 0)
  }

  getTotal(): number {
    return roundMoney(
      this.lines.reduce((sum, line) => sum + line.qty * line.price, 0)
    )
  }

  private snapshot(): CartLine[] {
    return this.lines.map(line => ({ ...line, specs: [...line.specs] }))
  }

  private persist(): void {
    try {
      wx.setStorageSync(CART_KEY, JSON.stringify(this.lines))
    } catch (e) {
      // 忽略存储失败
    }
  }

  private emit(): void {
    const lines = this.snapshot()
    this.listeners.forEach(fn => fn(lines))
  }
}

export const cart = new CartStore()
