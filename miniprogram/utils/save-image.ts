function errText(err: any): string {
  return String((err && (err.errMsg || err.message)) || err || '')
}

function isCancelError(err: any): boolean {
  return /cancel/i.test(errText(err))
}

function isAuthDenyError(err: any): boolean {
  return /auth deny|auth denied|authorize:fail|authorize no response|permission denied/i.test(
    errText(err)
  )
}

export function saveImageToAlbum(
  filePath: string,
  successText = '已保存到相册'
): Promise<boolean> {
  return new Promise(resolve => {
    if (!filePath) {
      resolve(false)
      return
    }
    wx.saveImageToPhotosAlbum({
      filePath,
      success: () => {
        wx.showToast({ title: successText, icon: 'none' })
        resolve(true)
      },
      fail: (err: any) => {
        if (isCancelError(err)) {
          // 用户自己取消，不提示失败
          resolve(false)
          return
        }
        if (isAuthDenyError(err)) {
          // 之前拒绝过相册权限，直接再调接口不会弹授权框，引导去设置页打开
          wx.showModal({
            title: '需要相册权限',
            content: '在设置里打开「添加到相册」后就能保存图片啦',
            confirmText: '去设置',
            cancelText: '算了',
            success: (res: any) => {
              if (res && res.confirm) {
                wx.openSetting({
                  fail: () => {
                    wx.showToast({
                      title: '请在右上角「···」→设置里开启相册',
                      icon: 'none'
                    })
                  }
                })
              }
            },
            complete: () => resolve(false)
          })
          return
        }
        wx.showToast({ title: '保存失败，请允许相册权限', icon: 'none' })
        resolve(false)
      }
    })
  })
}
