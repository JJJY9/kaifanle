// CSV 单元格通用处理：统一转义并防表格公式注入。
// orders / report / kitchen 导出的 CSV 会带上顾客可填写的备注、地址、评价等文本，
// 以 = + - @ 开头（或制表符/回车开头、含前导空白的公式前缀）的单元格被 Excel/WPS
// 打开时会当公式执行，这里给这类文本加单引号前缀使其保持纯文本。
const FORMULA_RISK = /^(?:[\t\r]|\s*[=+\-@])/
// 纯数值文本（如 -20%、+3.5）在表格里按数字显示，加单引号反而破坏数值类型
const PLAIN_NUMBER = /^[+-](?:\d+\.?\d*|\.\d+)%?$/

export function csvCellText(value: any): string {
  if (value === null || value === undefined) {
    return ''
  }
  if (typeof value === 'number') {
    return String(value)
  }
  const text = String(value)
  if (FORMULA_RISK.test(text) && !PLAIN_NUMBER.test(text)) {
    return `'${text}`
  }
  return text
}

export function csvQuote(value: any): string {
  return `"${csvCellText(value).replace(/"/g, '""')}"`
}
