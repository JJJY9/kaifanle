// 基础库兼容：wx.getWindowInfo 需要 2.20.1+，老基础库退到 wx.getSystemInfoSync。
export function getWindowInfoSafe(): any {
  try {
    if (typeof wx !== 'undefined' && wx) {
      if (typeof wx.getWindowInfo === 'function') {
        return wx.getWindowInfo() || {}
      }
      if (typeof wx.getSystemInfoSync === 'function') {
        return wx.getSystemInfoSync() || {}
      }
    }
  } catch (e) {
    // 取不到就用默认值
  }
  return {}
}

export function getPixelRatio(): number {
  const info = getWindowInfoSafe()
  const ratio = Number(info && info.pixelRatio)
  return isFinite(ratio) && ratio > 0 ? ratio : 2
}
