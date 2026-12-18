import { getMyStats, getOrdersPage } from '../../services/api'
import { fitTextByWidth } from '../../utils/canvas-text'
import {
  buildFootprintAchievements,
  FOOTPRINT_POSTER,
  normalizeOrderCount,
  summarizeFootprint
} from '../../utils/footprint'
import type { FootprintDish } from '../../utils/footprint'
import { saveImageToAlbum } from '../../utils/save-image'
import { getPixelRatio } from '../../utils/system'

Page({
  data: {
    loading: true,
    error: '',
    monthOffset: 0,
    monthText: '',
    monthLabel: '本月',
    monthOrders: 0,
    monthSpend: 0,
    totalOrders: 0,
    favorite: '',
    topDishes: [] as FootprintDish[],
    ratedCount: 0,
    avgRating: 0,
    streakDays: 0,
    achievements: [] as Array<{
      key: string
      icon: string
      label: string
      desc: string
      progress: string
      earned: boolean
    }>,
    achievementDone: 0,
    posterMaking: false,
    posterPath: ''
  },

  _loadSeq: 0,
  // 最近一次成功加载的月份：切换月份/静默刷新失败时把 chip 退回这里
  _loadedOffset: 0,

  onShow() {
    this.load({ silent: true })
  },

  onPullDownRefresh() {
    this.load({ silent: true }).catch(() => {}).then(() => wx.stopPullDownRefresh())
  },

  async load(options?: { silent?: boolean; offset?: number }) {
    const seq = ++this._loadSeq
    const hasData = Boolean(this.data.monthText)
    // 已有数据时的刷新失败不清空统计，只 toast 提示
    const silent = Boolean(options && options.silent && hasData)
    const offset =
      options && options.offset !== undefined
        ? Number(options.offset) === 1
          ? 1
          : 0
        : Number(this.data.monthOffset) === 1
          ? 1
          : 0
    if (!silent) {
      this.setData(
        hasData ? { error: '' } : { loading: true, error: '' }
      )
    }
    try {
      const statsPromise = getMyStats()
      // 分页提前返回或失败时，避免 stats 请求的拒绝变成未处理异常
      statsPromise.catch(() => {})
      const orders: any[] = []
      const seen: Record<string, boolean> = {}
      let before: number | undefined
      let beforeId: string | undefined
      for (let page = 0; page < 10; page++) {
        const res = await getOrdersPage(before, 50, beforeId)
        if (seq !== this._loadSeq) {
          return
        }
        const list = Array.isArray(res && res.orders) ? res.orders : []
        list.forEach(order => {
          if (!order) {
            return
          }
          const key = String(order.id || (order as any)._id || '')
          if (key && seen[key]) {
            return
          }
          if (key) {
            seen[key] = true
          }
          orders.push(order)
        })
        const nextBefore = Number(res && res.nextBefore)
        const nextBeforeId =
          String((res && res.nextBeforeId) || '') || undefined
        if (!res || !res.hasMore || !nextBefore) {
          break
        }
        if (nextBefore === before && nextBeforeId === beforeId) {
          break
        }
        before = nextBefore
        beforeId = nextBeforeId
      }
      const stats = await statsPromise
      if (seq !== this._loadSeq) {
        return
      }
      const summary = summarizeFootprint(orders, new Date(), offset)
      const totalOrders = normalizeOrderCount(stats && (stats as any).total)
      const achievements = buildFootprintAchievements({
        totalOrders,
        summary,
        statsFavorite: stats && (stats as any).favorite
      })
      const achievementDone = achievements.filter(item => item.earned).length
      this._loadedOffset = summary.monthOffset
      this.setData({
        loading: false,
        error: '',
        posterPath: '',
        monthOffset: summary.monthOffset,
        monthText: summary.monthText,
        monthLabel: summary.monthLabel,
        monthOrders: summary.monthOrders,
        monthSpend: summary.monthSpend,
        totalOrders,
        favorite: summary.favorite,
        topDishes: summary.topDishes,
        ratedCount: summary.ratedCount,
        avgRating: summary.avgRating,
        streakDays: summary.streakDays,
        achievements,
        achievementDone
      })
    } catch (e: any) {
      if (seq !== this._loadSeq) {
        return
      }
      const message = String((e && e.message) || '足迹加载失败').slice(0, 60)
      // 失败时把高亮的 chip 退回当前展示的月份（首次加载失败时即默认本月）
      const loadedOffset = this._loadedOffset === 1 ? 1 : 0
      if (silent) {
        // 返回页面/下拉刷新/切月份失败：保留已加载足迹，只提示错误
        this.setData({ monthOffset: loadedOffset })
        wx.showToast({ title: message, icon: 'none' })
        return
      }
      this.setData({
        loading: false,
        monthOffset: loadedOffset,
        error: message
      })
    }
  },

  onRetry() {
    this.load()
  },

  onSelectMonth(e: any) {
    const raw =
      e && e.currentTarget && e.currentTarget.dataset
        ? e.currentTarget.dataset.offset
        : 0
    const offset = Number(raw) === 1 ? 1 : 0
    if (offset === Number(this.data.monthOffset || 0)) {
      return
    }
    this.setData({ monthOffset: offset }, () =>
      this.load({ silent: true, offset })
    )
  },

  async onSharePoster() {
    if (this.data.posterMaking) {
      return
    }
    // 记录本轮加载序号：生成期间切换月份/重新加载后，旧海报作废不再展示
    const seq = this._loadSeq
    this.setData({ posterMaking: true })
    try {
      const canvas: any = await new Promise((resolve, reject) => {
        wx.createSelectorQuery()
          .in(this)
          .select('#footprintPoster')
          .fields({ node: true, size: true })
          .exec(res => {
            const node = res && res[0] && res[0].node
            if (node) {
              resolve(node)
            } else {
              reject(new Error('画布还没准备好'))
            }
          })
      })
      if (seq !== this._loadSeq) {
        this.setData({ posterMaking: false })
        return
      }
      const dpr = getPixelRatio()
      const poster = FOOTPRINT_POSTER
      const width = poster.width
      const height = poster.height
      canvas.width = width * dpr
      canvas.height = height * dpr
      const ctx = canvas.getContext('2d')
      ctx.scale(dpr, dpr)
      // 测量宽度随当前 ctx.font 变化，截断长菜名防止画出画布边框
      const measure = (text: string) => ctx.measureText(text).width
      const monthLabel = this.data.monthLabel || '本月'

      ctx.fillStyle = '#FFFDF6'
      ctx.fillRect(0, 0, width, height)
      ctx.strokeStyle = '#111111'
      ctx.lineWidth = poster.borderWidth
      ctx.strokeRect(
        poster.border,
        poster.border,
        width - poster.border * 2,
        height - poster.border * 2
      )

      ctx.fillStyle = '#FF5C8A'
      ctx.fillRect(poster.border, poster.border, width - poster.border * 2, 130)
      ctx.fillStyle = '#FFFFFF'
      ctx.textAlign = 'left'
      ctx.textBaseline = 'middle'
      ctx.font = 'bold 40px "PingFang SC", sans-serif'
      ctx.fillText('我的干饭足迹', 48, 80)
      ctx.font = '24px "PingFang SC", sans-serif'
      ctx.fillText(fitTextByWidth(this.data.monthText || '', width - 96, measure), 48, 125)

      ctx.fillStyle = '#111111'
      ctx.font = '24px "PingFang SC", sans-serif'
      ctx.fillText(`${monthLabel}干饭`, 48, 215)
      ctx.fillStyle = '#FF6B35'
      ctx.font = 'bold 78px "PingFang SC", sans-serif'
      ctx.fillText(`${this.data.monthOrders} 单`, 48, 285)

      ctx.fillStyle = '#111111'
      ctx.font = 'bold 30px "PingFang SC", sans-serif'
      ctx.fillText(`花费 ¥${this.data.monthSpend}`, 48, 370)
      ctx.font = '26px "PingFang SC", sans-serif'
      ctx.fillStyle = '#5C5C5C'
      ctx.fillText(`累计干饭 ${this.data.totalOrders} 单`, 48, 420)

      if (this.data.favorite) {
        ctx.fillStyle = '#FFD23F'
        ctx.fillRect(48, 470, width - 96, 70)
        ctx.fillStyle = '#111111'
        ctx.font = 'bold 26px "PingFang SC", sans-serif'
        ctx.fillText(
          fitTextByWidth(`最常点：${this.data.favorite}`, width - 96 - 40, measure),
          68,
          505
        )
      }

      const top = (this.data.topDishes || []).slice(0, poster.maxRows)
      ctx.fillStyle = '#5C5C5C'
      ctx.font = '24px "PingFang SC", sans-serif'
      ctx.fillText(`${monthLabel} C 位菜`, poster.padding, poster.rowLabelY)
      ctx.fillStyle = '#111111'
      ctx.font = `bold ${poster.rowFontSize}px "PingFang SC", sans-serif`
      top.forEach((dish, index) => {
        ctx.fillText(
          fitTextByWidth(
            `${index + 1}. ${dish.name} ×${dish.qty}`,
            width - poster.padding * 2,
            measure
          ),
          poster.padding,
          poster.rowStartY + index * poster.rowGap
        )
      })

      ctx.fillStyle = '#5C5C5C'
      ctx.font = `${poster.footerFontSize}px "PingFang SC", sans-serif`
      ctx.textAlign = 'left'
      ctx.fillText(
        '她点单，你掌勺',
        poster.padding,
        height - poster.footerOffsetY
      )
      ctx.textAlign = 'right'
      ctx.fillText('开饭咯', width - poster.padding, height - poster.footerOffsetY)

      const path: string = await new Promise((resolve, reject) => {
        wx.canvasToTempFilePath({
          canvas,
          destWidth: canvas.width,
          destHeight: canvas.height,
          success: res => resolve(res.tempFilePath),
          fail: reject
        } as any)
      })
      if (seq !== this._loadSeq) {
        this.setData({ posterMaking: false })
        return
      }
      this.setData({ posterMaking: false, posterPath: path })
      wx.showToast({ title: '足迹图已生成', icon: 'none' })
    } catch (e: any) {
      this.setData({ posterMaking: false })
      if (seq === this._loadSeq) {
        wx.showToast({
          title: String((e && e.message) || '生成失败').slice(0, 40),
          icon: 'none'
        })
      }
    }
  },

  onPreviewPoster() {
    const path = this.data.posterPath
    if (!path) {
      return
    }
    if (typeof (wx as any).showShareImageMenu === 'function') {
      ;(wx as any).showShareImageMenu({
        path,
        fail: () => {
          wx.previewImage({ urls: [path] })
        }
      })
    } else {
      wx.previewImage({ urls: [path] })
    }
  },

  onSavePoster() {
    const path = this.data.posterPath
    if (path) {
      saveImageToAlbum(path, '足迹图已保存')
    }
  },

  onGoOrders() {
    wx.switchTab({ url: '/pages/orders/index' })
  },

  onShareAppMessage() {
    return {
      title: `我的干饭足迹 · ${this.data.monthLabel || '本月'} ${Number(
        this.data.monthOrders || 0
      )} 单`,
      path: '/pages/my-report/index'
    }
  },

  onShareTimeline() {
    return {
      title: `我的干饭足迹 · ${this.data.monthLabel || '本月'} ${Number(
        this.data.monthOrders || 0
      )} 单`,
      query: ''
    }
  }
})
