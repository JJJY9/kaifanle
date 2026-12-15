export type TextMeasurer = (text: string) => number

// 按实际测量宽度截断并加省略号，中英文/emoji 混排时不会像按字数截断那样超出画布边框
export function fitTextByWidth(
  text: any,
  maxWidth: number,
  measure: TextMeasurer
): string {
  const value = text === null || text === undefined ? '' : String(text)
  const limit = Number(maxWidth)
  if (!value || !(limit > 0) || !isFinite(limit)) {
    return ''
  }
  if (typeof measure !== 'function') {
    return value
  }
  if (measure(value) <= limit) {
    return value
  }
  const ellipsis = '…'
  if (measure(ellipsis) > limit) {
    return ''
  }
  let low = 0
  let high = value.length
  while (low < high) {
    const mid = Math.ceil((low + high) / 2)
    const candidate = trimLoneSurrogate(value.slice(0, mid)) + ellipsis
    if (measure(candidate) <= limit) {
      low = mid
    } else {
      high = mid - 1
    }
  }
  if (low <= 0) {
    return ellipsis
  }
  return trimLoneSurrogate(value.slice(0, low)) + ellipsis
}

// 截断位置落在 emoji 等代理对中间时退一格，避免输出半个字符
function trimLoneSurrogate(prefix: string): string {
  if (!prefix) {
    return prefix
  }
  const code = prefix.charCodeAt(prefix.length - 1)
  if (code >= 0xd800 && code <= 0xdbff) {
    return prefix.slice(0, -1)
  }
  return prefix
}
