// 打开新页面：页面栈已满（最多 10 层）等情况下 navigateTo 会失败，没有 fail
// 兜底时点击没有任何反应——失败时改用 redirectTo 替换当前页打开
export function navTo(url: string): void {
  wx.navigateTo({
    url,
    fail: () => {
      navRedirect(url)
    }
  })
}

// 替换当前页：redirectTo 失败（页面路径异常、webview 数超限等）时同样静默
// 无反应——改用 reLaunch 重开同一 url 兜底，仍失败再提示用户
export function navRedirect(url: string): void {
  wx.redirectTo({
    url,
    fail: () => {
      wx.reLaunch({
        url,
        fail: () => {
          wx.showToast({ title: '页面打开失败', icon: 'none' })
        }
      })
    }
  })
}

// 返回上一页：没有上一页（分享/编译直达，页面栈只有一页）或 navigateBack
// 失败时改用 switchTab 退回首页，避免点击没有任何反应
export function navBack(): void {
  if (getCurrentPages().length <= 1) {
    wx.switchTab({ url: '/pages/home/index' })
    return
  }
  wx.navigateBack({
    delta: 1,
    fail: () => {
      wx.switchTab({ url: '/pages/home/index' })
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
    navBack()
  }, delay)
}
