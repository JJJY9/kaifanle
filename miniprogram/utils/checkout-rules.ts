// 结算页的纯规则：失效原因判定与备注快捷短语拼接，便于单测覆盖

export interface SlotMenuLike {
  exists?: boolean
  open?: boolean
  dishIds?: string[]
}

export interface SlotLineLike {
  key: string
  dishId: string
  qty: number
}

// 与云函数 createOrder 的校验原因保持一致；金额/库存等异常字段按「不拦截」交给服务端兜底
export function validateSlotLines(
  lines: SlotLineLike[],
  dishMap: Record<string, any>,
  menu: SlotMenuLike | null,
  meal: string
): Record<string, string> {
  const invalid: Record<string, string> = {}
  const paused = Boolean(menu && menu.exists && menu.open === false)
  const menuDishIds =
    menu && Array.isArray(menu.dishIds) ? menu.dishIds : []
  ;(lines || []).forEach(line => {
    const dish = dishMap[line.dishId]
    const qty = Number(line.qty)
    let reason = ''
    if (paused) {
      reason = '这一餐暂停接单'
    } else if (!dish || dish.status === 'off') {
      reason = '这道菜已经下架'
    } else if (dish.status === 'soldout' || dish.stock === 0) {
      reason = '这一餐卖完了'
    } else if (
      typeof dish.stock === 'number' &&
      dish.stock >= 0 &&
      Number.isFinite(qty) &&
      qty > dish.stock
    ) {
      reason = `只剩 ${dish.stock} 份`
    } else if (
      !Array.isArray(dish.meals) ||
      dish.meals.indexOf(meal) === -1
    ) {
      reason = '这一餐不供应'
    } else if (
      menu &&
      menu.exists &&
      menuDishIds.indexOf(line.dishId) === -1
    ) {
      reason = '不在这一餐的菜单里'
    }
    if (reason) {
      invalid[line.key] = reason
    }
  })
  return invalid
}

// 追加备注快捷短语：已有不重复追加；合并后超过 maxLength 时不截半短语，原样保留并标记 full
export function appendNotePreset(
  note: string,
  phrase: string,
  maxLength: number = 100
): { note: string; full: boolean } {
  const base = String(note || '').trim()
  const text = String(phrase || '').trim()
  if (!text || base.indexOf(text) > -1) {
    return { note: base, full: false }
  }
  const next = base ? base + '，' + text : text
  if (maxLength > 0 && next.length > maxLength) {
    return { note: base, full: true }
  }
  return { note: next, full: false }
}
