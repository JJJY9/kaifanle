import { roundMoney } from './format'

export function orderReceiptLines(order: any): any[] {
  const items = order && Array.isArray(order.items) ? order.items : []
  return items
    .filter((item: any) => item && typeof item === 'object')
    .map((item: any, index: number) => ({
      key: `${index}-${item.dishId || item.name}`,
      name: String(item.name || ''),
      qty: Number(item.qty) || 0,
      lineTotal: roundMoney(
        (Number(item.price) || 0) * (Number(item.qty) || 0)
      ),
      specText: Array.isArray(item.specs)
        ? item.specs.join(' / ')
        : typeof item.specs === 'string'
        ? item.specs
        : '',
      allergenText: Array.isArray(item.allergens)
        ? item.allergens
            .filter((name: any) => name !== null && name !== undefined && name !== '')
            .join('、')
        : '',
      note: item.note || ''
    }))
}

// 汇总整单过敏原（去重、保持出现顺序），畸形条目（非数组/空值）直接跳过
export function orderAllergenText(items: any): string {
  const list: string[] = []
  ;(Array.isArray(items) ? items : []).forEach((item: any) => {
    const allergens =
      item && Array.isArray(item.allergens) ? item.allergens : []
    allergens.forEach((value: any) => {
      const name = String(value || '').trim()
      if (name && list.indexOf(name) === -1) {
        list.push(name)
      }
    })
  })
  return list.length ? `含：${list.join('、')}` : ''
}

export function receiptText(order: any, lines: any[]): string {
  const head = [`【张饱饭堂】#${order.no || ''}`]
  const meta = [order.dateText, order.mealText, order.mode, order.expectedTime]
    .filter(Boolean)
    .join(' · ')
  if (meta) {
    head.push(meta)
  }
  lines.forEach(line => {
    head.push(`${line.name} ×${line.qty}  ¥${line.lineTotal}`)
    if (line.specText) {
      head.push(`  规格：${line.specText}`)
    }
    if (line.allergenText) {
      head.push(`  含：${line.allergenText}`)
    }
    if (line.note) {
      head.push(`  备注：${line.note}`)
    }
  })
  head.push(
    `合计 ¥${order.amount} · 共 ${
      order.totalQty || lines.reduce((sum, line) => sum + line.qty, 0)
    } 份`
  )
  if (order.address) {
    head.push(`送到：${order.address}`)
  }
  if (order.note) {
    head.push(`整单备注：${order.note}`)
  }
  const rating = Number(order.rating)
  if ([1, 2, 3].indexOf(rating) > -1) {
    const emoji = rating === 3 ? '😋' : rating === 2 ? '🙂' : '😵'
    const label = rating === 3 ? '好吃' : rating === 2 ? '一般' : '翻车'
    const feedback = String(order.feedback || '').trim()
    head.push(`评价：${emoji} ${label}${feedback ? ` · ${feedback}` : ''}`)
  }
  if (order.ownerReply) {
    head.push(`掌勺人：${order.ownerReply}`)
  }
  return head.join('\n')
}
