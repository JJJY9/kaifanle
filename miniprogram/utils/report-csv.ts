import { csvQuote } from './csv'

// 月报 CSV 导出：分类表现与菜品销量，字段全部加引号、转义内部引号并防公式注入
function quote(value: any): string {
  return csvQuote(value)
}

function rowOf(row: any): any {
  return row && typeof row === 'object' ? row : {}
}

export function categoryStatsToCsv(rows: any[]): string {
  const list = Array.isArray(rows) ? rows : []
  if (!list.length) {
    return ''
  }
  const header = ['分类', '份数', '营收', '成本', '毛利', '毛利率']
  const lines = list.map((raw: any) => {
    const row = rowOf(raw)
    return [
      row.name,
      row.qty,
      row.revenue,
      row.cost === null || row.cost === undefined ? '' : row.cost,
      row.profit === null || row.profit === undefined ? '' : row.profit,
      row.margin === null || row.margin === undefined ? '' : `${row.margin}%`
    ]
      .map(quote)
      .join(',')
  })
  return '﻿' + [header.join(','), ...lines].join('\n')
}

function dishStatusText(status: string): string {
  return status === 'off' ? '已下架' : status === 'soldout' ? '售罄' : '供应中'
}

export function dishRowsToCsv(rows: any[]): string {
  const list = Array.isArray(rows) ? rows : []
  if (!list.length) {
    return ''
  }
  const header = ['菜品', '状态', '销量', '营收', '成本', '毛利', '毛利率']
  const lines = list.map((raw: any) => {
    const row = rowOf(raw)
    return [
      row.name,
      dishStatusText(row.status),
      row.qty,
      row.revenue,
      row.cost === null || row.cost === undefined ? '' : row.cost,
      row.profit === null || row.profit === undefined ? '' : row.profit,
      row.margin === null || row.margin === undefined ? '' : `${row.margin}%`
    ]
      .map(quote)
      .join(',')
  })
  return '﻿' + [header.join(','), ...lines].join('\n')
}
