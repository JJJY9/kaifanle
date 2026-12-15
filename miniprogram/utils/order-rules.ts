import type { Dish } from '../services/types'

// 与服务端 createOrder 的限制保持一致：单道菜 1~20 份、一单最多 20 道
export const MAX_LINE_QTY = 20
export const MAX_ORDER_LINES = 20

export function clampLineQty(value: any): number {
  const qty = Math.floor(Number(value))
  if (!Number.isFinite(qty) || qty < 1) {
    return 1
  }
  return Math.min(MAX_LINE_QTY, qty)
}

// 期望时间：空值回退「尽快」；指定今天的单如果所选时刻已经到点/过点，也回退「尽快」，
// 与服务端 updateOrderSlot 的处理保持一致
export function resolveExpectedTime(
  date: string,
  today: string,
  time: string,
  nowMinutes: number
): string {
  const value = String(time || '').trim()
  if (!value) {
    return '尽快'
  }
  if (!date || date !== today) {
    return value
  }
  const match = /^(\d{1,2}):(\d{2})$/.exec(value)
  if (!match) {
    return value
  }
  const expectedMinutes = Number(match[1]) * 60 + Number(match[2])
  if (!Number.isFinite(expectedMinutes) || !Number.isFinite(nowMinutes)) {
    return value
  }
  return nowMinutes >= expectedMinutes ? '尽快' : value
}

// 首页点餐前的准入判断：下架/售罄/菜单还在刷新/当前餐次不供应都拦下，返回原因或空串
export function addBlockedReason(
  dish: Dish | null,
  available: Dish[] | null,
  loadedSlot: string,
  slot: string
): string {
  if (!dish || !dish.id) {
    return '这道菜不存在'
  }
  if (dish.status === 'off') {
    return '这道菜已经下架'
  }
  if (dish.status === 'soldout' || dish.stock === 0) {
    return '今天卖完啦'
  }
  if (!loadedSlot || loadedSlot !== slot) {
    return '菜单更新中，稍等一下'
  }
  const current = (available || []).find(item => item.id === dish.id)
  if (!current) {
    return '这一餐暂时不供应这道菜'
  }
  if (current.status === 'off') {
    return '这道菜已经下架'
  }
  if (current.status === 'soldout' || current.stock === 0) {
    return '今天卖完啦'
  }
  return ''
}
