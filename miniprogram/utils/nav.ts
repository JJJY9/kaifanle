// 打开新页面：页面栈已满（最多 10 层）等情况下 navigateTo 会失败，没有 fail
// 兜底时点击没有任何反应——失败时改用 redirectTo 替换当前页打开
export function navTo(url: string): void {
  wx.navigateTo({
    url,
    fail: () => {
      wx.redirectTo({
        url,
        fail: () => {
          wx.showToast({ title: '页面打开失败', icon: 'none' })
        }
      })
    }
  })
}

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
