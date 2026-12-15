import { getMyStats, getOrdersPage } from '../../services/api'
import { fitTextByWidth } from '../../utils/canvas-text'
import { summarizeFootprint } from '../../utils/footprint'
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

  onShow() {
    this.load()
  },

  onPullDownRefresh() {
    this.load().then(() => wx.stopPullDownRefresh())
  },

  async load() {
    const seq = ++this._loadSeq
    this.setData(
      this.data.monthText ? { error: '' } : { loading: true, error: '' }
    )
    try {
      const statsPromise = getMyStats()
      // 分页提前返回或失败时，避免 stats 请求的拒绝变成未处理异常
      statsPromise.catch(() => {})
      const orders: any[] = []
      const seen: Record<string, boolean> = {}
      let before: number | undefined
      for (let page = 0; page < 10; page++) {
        const res = await getOrdersPage(before, 50)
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
        if (!res || !res.hasMore || !nextBefore || nextBefore === before) {
          break
        }
        before = nextBefore
      }
      const stats = await statsPromise
      if (seq !== this._loadSeq) {
        return
      }
      const summary = summarizeFootprint(
        orders,
        new Date(),
        Number(this.data.monthOffset) === 1 ? 1 : 0
      )
      const totalOrders = Number((stats && stats.total) || 0)
      const statsFavorite = stats && stats.favorite ? String(stats.favorite) : ''
      const hasStatsFavorite =
        Boolean(statsFavorite) && statsFavorite !== '还没点过'
      const achievements = [
        {
          key: 'first',
          icon: '🍚',
          label: '第一顿干饭',
          desc: '累计 1 单',
          progress: `${Math.min(totalOrders, 1)}/1`,
          earned: totalOrders >= 1
        },
        {
          key: 'regular',
          icon: '🥢',
          label: '干饭常客',
          desc: '累计 10 单',
          progress: `${Math.min(totalOrders, 10)}/10`,
          earned: totalOrders >= 10
        },
        {
          key: 'month',
          icon: '📅',
          label: '当月常客',
          desc: '当月 3 单',
          progress: `${Math.min(summary.currentOrders, 3)}/3`,
          earned: summary.currentOrders >= 3
        },
        {
          key: 'streak',
          icon: '🔥',
          label: '连吃三天',
          desc: '连吃 3 天',
          progress: `${Math.min(summary.currentStreakDays, 3)}/3`,
          earned: summary.currentStreakDays >= 3
        },
        {
          key: 'rater',
          icon: '⭐',
          label: '爱夸厨子',
          desc: '评价 1 次',
          progress: `${Math.min(summary.currentRatedCount, 1)}/1`,
          earned: summary.currentRatedCount >= 1
        },
        {
          key: 'king',
          icon: '👑',
          label: '当月干饭王',
          desc: '当月 10 单',
          progress: `${Math.min(summary.currentOrders, 10)}/10`,
          earned: summary.currentOrders >= 10
        },
        {
          key: 'favorite',
          icon: '💗',
          label: '有偏爱',
          desc: '点出最常吃',
          progress: hasStatsFavorite ? '1/1' : '0/1',
          earned: hasStatsFavorite
        }
      ]
      const achievementDone = achievements.filter(item => item.earned).length
      this.setData({
        loading: false,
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
      this.setData({
        loading: false,
        error: String((e && e.message) || '足迹加载失败').slice(0, 60)
      })
    }
  },

  onRetry() {
    this.load()
  },

  onSelectMonth(e: any) {
    const offset = Number(e.currentTarget.dataset.offset) === 1 ? 1 : 0
    if (offset === Number(this.data.monthOffset || 0)) {
      return
    }
    this.setData({ monthOffset: offset }, () => this.load())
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
      const width = 600
      const height = 800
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
      ctx.lineWidth = 8
      ctx.strokeRect(24, 24, width - 48, height - 48)

      ctx.fillStyle = '#FF5C8A'
      ctx.fillRect(24, 24, width - 48, 130)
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

      const top = (this.data.topDishes || []).slice(0, 3)
      ctx.fillStyle = '#5C5C5C'
      ctx.font = '24px "PingFang SC", sans-serif'
      ctx.fillText(`${monthLabel} C 位菜`, 48, 590)
      ctx.fillStyle = '#111111'
      ctx.font = 'bold 26px "PingFang SC", sans-serif'
      top.forEach((dish, index) => {
        ctx.fillText(
          fitTextByWidth(
            `${index + 1}. ${dish.name} ×${dish.qty}`,
            width - 96,
            measure
          ),
          48,
          635 + index * 40
        )
      })

      ctx.fillStyle = '#5C5C5C'
      ctx.font = '22px "PingFang SC", sans-serif'
      ctx.textAlign = 'left'
      ctx.fillText('她点单，你掌勺', 48, height - 70)
      ctx.textAlign = 'right'
      ctx.fillText('开饭咯', width - 48, height - 70)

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
