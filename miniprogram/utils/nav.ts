// 延迟返回上一页：页面在延迟期间被卸载/切走时不再误退别的页面
export function backAfter(delay = 500): void {
  const page = getCurrentPages().slice(-1)[0]
  setTimeout(() => {
    const pages = getCurrentPages()
    const top = pages.slice(-1)[0]
    if (!top || top !== page) {
      return
    }
    if (pages.length <= 1) {
      // 直接打开该页（如分享/编译直达）时没有上一页，退回首页而不是静默失败
      wx.switchTab({ url: '/pages/home/index' })
      return
    }
    wx.navigateBack({ delta: 1 })
  }, delay)
}
