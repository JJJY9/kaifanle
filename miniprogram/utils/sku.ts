import { roundMoney } from './format'
import { clampLineQty } from './order-rules'

// 与云函数 createOrder 对单品备注的截断口径一致
export const SKU_NOTE_MAX_LENGTH = 50

export interface SkuAddon {
  id: string
  name: string
  price: number
}

export function normalizeSpicyLevels(raw: any): string[] {
  if (!Array.isArray(raw)) {
    return []
  }
  const out: string[] = []
  raw.forEach((item: any) => {
    const text = typeof item === 'string' ? item.trim() : ''
    if (text && out.indexOf(text) === -1) {
      out.push(text)
    }
  })
  return out
}

// 字段兜底都要做：老数据/手工录入的加料可能缺 id、价格是字符串或非法值。
// 服务端按加料名称匹配计价，这里用兜底 id 保证勾选状态不会互相串。
export function normalizeSkuAddons(raw: any): SkuAddon[] {
  if (!Array.isArray(raw)) {
    return []
  }
  const out: SkuAddon[] = []
  const seen: Record<string, boolean> = {}
  raw.forEach((item: any, index: number) => {
    if (!item || typeof item !== 'object') {
      return
    }
    const name = String(item.name || '').trim()
    if (!name) {
      return
    }
    let id =
      item.id === undefined || item.id === null || item.id === ''
        ? `addon-${index}`
        : String(item.id)
    while (seen[id]) {
      id = `${id}-${index}`
    }
    seen[id] = true
    const price = Number(item.price)
    out.push({
      id,
      name,
      price: roundMoney(Number.isFinite(price) && price > 0 ? price : 0)
    })
  })
  return out
}

export function normalizeSkuBasePrice(raw: any): number {
  const price = Number(raw)
  return roundMoney(Number.isFinite(price) && price > 0 ? price : 0)
}

export function computeSkuPrice(
  basePrice: number,
  addons: SkuAddon[],
  checked: Record<string, boolean>,
  qty: number
): { unitPrice: number; totalPrice: number } {
  const addonSum = (addons || []).reduce((sum, addon) => {
    return checked && checked[addon.id] ? sum + addon.price : sum
  }, 0)
  const unitPrice = roundMoney(normalizeSkuBasePrice(basePrice) + addonSum)
  return {
    unitPrice,
    totalPrice: roundMoney(unitPrice * clampLineQty(qty))
  }
}

export function buildSkuSpecs(
  spicyLevels: string[],
  spicyIndex: number,
  addons: SkuAddon[],
  checked: Record<string, boolean>
): string[] {
  const specs: string[] = []
  const levels = Array.isArray(spicyLevels) ? spicyLevels : []
  const index = Number(spicyIndex)
  if (
    levels.length &&
    Number.isInteger(index) &&
    index >= 0 &&
    index < levels.length &&
    levels[index]
  ) {
    specs.push(levels[index])
  }
  ;(addons || []).forEach(addon => {
    if (checked && checked[addon.id]) {
      specs.push(addon.name)
    }
  })
  return specs
}

export function normalizeSkuNote(raw: any): string {
  return String(raw || '')
    .trim()
    .slice(0, SKU_NOTE_MAX_LENGTH)
}
