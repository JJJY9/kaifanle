import type { MealId } from '../../services/types'
import type { WeekDayRow } from '../../utils/week-view'
import {
  getAllOrders,
  getBusiness,
  getDishes,
  getMe,
  getMySpecialDays,
  getOrders,
  getWeekMenus
} from '../../services/api'
import { fitTextByWidth } from '../../utils/canvas-text'
import { getPixelRatio } from '../../utils/system'
import {
  WEEK_POSTER,
  beijingMinutesOfDay,
  buildWeekText,
  buildWeekView,
  weekPosterClosedText,
  weekPosterDayTitle,
  weekPosterMealText
} from '../../utils/week-view'

Page({
  data: {
    loading: true,
    error: '',
    days: [] as WeekDayRow[],
    rangeText: '',
    isAdmin: false,
    showEmpty: false,
    emptyTitle: '',
    emptyDesc: '',
    emptyAction: '',
    emptyKind: '' as '' | 'menu' | 'business' | 'home',
    posterMaking: false,
    posterPath: ''
  },

  _loadSeq: 0,
  _dataRev: 0,

  onShow() {
    this.load()
  },

  onPullDownRefresh() {
    this.load().then(() => wx.stopPullDownRefresh())
  },

  async load() {
    const seq = ++this._loadSeq
    if (!this.data.days.length) {
      this.setData({ loading: true })
    }
    this.setData({ error: '' })
    try {
      const mePromise = getMe().catch(() => null)
      const [week, dishes, business, special] = await Promise.all([
        getWeekMenus(),
        getDishes(),
        getBusiness().catch(() => null),
        getMySpecialDays(false, 7).catch(() => null)
      ])
      const me = await mePromise
      const isAdmin = Boolean(me && me.isAdmin)
      // 掌勺人的 getOrders 只返回自己下的单，看不到顾客的订单，已订标记会整周缺失；
      // 管理员改查全部订单（演示模式下两者同源）
      const orders = await (isAdmin ? getAllOrders() : getOrders()).catch(
        () => []
      )
      if (seq !== this._loadSeq) {
        return
      }
      const view = buildWeekView({
        week,
        dishes,
        business,
        isAdmin,
        orders,
        specialDays: special,
        nowMinutes: beijingMinutesOfDay()
      })
      this._dataRev = (this._dataRev || 0) + 1
      this.setData({
        loading: false,
        days: view.days,
        rangeText: view.rangeText,
        isAdmin,
        showEmpty: view.showEmpty,
        emptyTitle: view.emptyTitle,
        emptyDesc: view.emptyDesc,
        emptyAction: view.emptyAction,
        emptyKind: view.emptyKind,
        posterPath: ''
      })
    } catch (e: any) {
      if (seq !== this._loadSeq) {
        return
      }
      this.setData({ loading: false })
      if (this.data.days.length) {
        wx.showToast({ title: '刷新失败，稍后再试', icon: 'none' })
      } else {
        this.setData({
          error: String((e && e.message) || '饭表加载失败').slice(0, 60)
        })
      }
    }
  },

  onRetry() {
    this.setData({ loading: true, error: '' })
    this.load()
  },

  onEmptyAction() {
    const kind = this.data.emptyKind
    if (kind === 'menu') {
      wx.navigateTo({ url: '/pages/menu-edit/index' })
    } else if (kind === 'business') {
      wx.navigateTo({ url: '/pages/business/index' })
    } else if (kind === 'home') {
      wx.switchTab({ url: '/pages/home/index' })
    }
  },

  onGoHome() {
    wx.switchTab({ url: '/pages/home/index' })
  },

  onTapDish(e: any) {
    const id = String(e.currentTarget.dataset.id || '')
    if (!id) {
      return
    }
    const url = '/pages/recipe/index?id=' + id
    wx.navigateTo({
      url,
      fail: () => {
        wx.redirectTo({ url })
      }
    })
  },

  onBook(e: any) {
    const meal = e.currentTarget.dataset.meal as MealId
    const date = e.currentTarget.dataset.date
    if (!meal || !date) {
      return
    }
    const app: any = getApp()
    if (app && app.globalData) {
      app.globalData.pendingReorder = { meal, date }
    }
    wx.switchTab({ url: '/pages/home/index' })
  },

  onGoMenu() {
    wx.navigateTo({ url: '/pages/menu-edit/index' })
  },

  onDayTap(e: any) {
    const date = String((e.currentTarget && e.currentTarget.dataset.date) || '')
    if (!date) {
      return
    }
    const app: any = getApp()
    if (app && app.globalData) {
      app.globalData.pendingDate = date
    }
    wx.switchTab({ url: '/pages/home/index' })
  },

  onCopyWeekText() {
    const days = (this.data.days || []).slice(0, 7)
    if (!days.length) {
      wx.showToast({ title: '这周还没有饭表', icon: 'none' })
      return
    }
    const text = buildWeekText(days, this.data.rangeText || '')
    wx.setClipboardData({
      data: text,
      success: () => {
        wx.showToast({ title: '饭表文字版已复制', icon: 'none' })
      }
    })
  },

  async onMakeWeekPoster() {
    if (this.data.posterMaking) {
      return
    }
    // 生成期间数据刷新（下拉 / 返回重载）后，按旧快照画出来的图已经过期
    const rev = this._dataRev || 0
    const days = (this.data.days || []).slice(0, 7)
    const rangeText = String(this.data.rangeText || '')
    this.setData({ posterMaking: true })
    try {
      const canvas: any = await new Promise((resolve, reject) => {
        wx.createSelectorQuery()
          .in(this)
          .select('#weekPoster')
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
      const dpr = getPixelRatio()
      const width = WEEK_POSTER.width
      const height = WEEK_POSTER.height
      canvas.width = width * dpr
      canvas.height = height * dpr
      const ctx = canvas.getContext('2d')
      ctx.scale(dpr, dpr)
      // 测量宽度随当前 ctx.font 变化，截断长文案防止画出画布边框
      const measure = (text: string) => ctx.measureText(text).width

      ctx.fillStyle = '#FFFDF6'
      ctx.fillRect(0, 0, width, height)
      ctx.strokeStyle = '#111111'
      ctx.lineWidth = 8
      ctx.strokeRect(
        WEEK_POSTER.border,
        WEEK_POSTER.border,
        width - WEEK_POSTER.border * 2,
        height - WEEK_POSTER.border * 2
      )

      ctx.fillStyle = '#2D9CFF'
      ctx.fillRect(
        WEEK_POSTER.border,
        WEEK_POSTER.border,
        width - WEEK_POSTER.border * 2,
        WEEK_POSTER.headerHeight
      )
      ctx.fillStyle = '#FFFFFF'
      ctx.textAlign = 'left'
      ctx.textBaseline = 'middle'
      ctx.font = 'bold 40px "PingFang SC", sans-serif'
      ctx.fillText('张饱饭堂 · 本周饭表', WEEK_POSTER.padX, 80)
      ctx.font = '24px "PingFang SC", sans-serif'
      ctx.fillText(
        fitTextByWidth(rangeText, width - WEEK_POSTER.padX * 2, measure),
        WEEK_POSTER.padX,
        125
      )

      days.forEach((day, index) => {
        const y = WEEK_POSTER.rowTop + index * WEEK_POSTER.rowPitch
        if (day.isToday) {
          ctx.fillStyle = '#FFF4C2'
          ctx.fillRect(
            WEEK_POSTER.rowPadX,
            y,
            width - WEEK_POSTER.rowPadX * 2,
            WEEK_POSTER.rowHeight
          )
        } else if (index % 2 === 0) {
          ctx.fillStyle = '#F7F4EA'
          ctx.fillRect(
            WEEK_POSTER.rowPadX,
            y,
            width - WEEK_POSTER.rowPadX * 2,
            WEEK_POSTER.rowHeight
          )
        }
        ctx.strokeStyle = 'rgba(17,17,17,0.15)'
        ctx.lineWidth = 2
        ctx.beginPath()
        ctx.moveTo(WEEK_POSTER.padX, y + WEEK_POSTER.rowHeight)
        ctx.lineTo(width - WEEK_POSTER.padX, y + WEEK_POSTER.rowHeight)
        ctx.stroke()

        ctx.fillStyle = '#111111'
        ctx.font = 'bold 24px "PingFang SC", sans-serif'
        ctx.fillText(
          weekPosterDayTitle(day),
          WEEK_POSTER.padX,
          y + WEEK_POSTER.titleY
        )
        if (day.closed) {
          ctx.fillStyle = '#5C5C5C'
          ctx.font = '22px "PingFang SC", sans-serif'
          ctx.fillText(
            fitTextByWidth(
              weekPosterClosedText(day),
              width - WEEK_POSTER.padX * 2,
              measure
            ),
            WEEK_POSTER.padX,
            y + WEEK_POSTER.closedY
          )
          return
        }
        day.meals.forEach((meal, mealIndex) => {
          const lineY =
            y + WEEK_POSTER.mealFirstY + mealIndex * WEEK_POSTER.mealGap
          ctx.fillStyle = '#5C5C5C'
          ctx.font = 'bold 20px "PingFang SC", sans-serif'
          ctx.fillText(`${meal.name}：`, WEEK_POSTER.padX, lineY)
          ctx.fillStyle = '#111111'
          ctx.font = '20px "PingFang SC", sans-serif'
          ctx.fillText(
            fitTextByWidth(
              weekPosterMealText(meal),
              width - WEEK_POSTER.mealValueX - WEEK_POSTER.padX,
              measure
            ),
            WEEK_POSTER.mealValueX,
            lineY
          )
        })
      })

      const footerY = height - WEEK_POSTER.footerFromBottom
      ctx.fillStyle = '#5C5C5C'
      ctx.font = '22px "PingFang SC", sans-serif'
      ctx.textAlign = 'left'
      ctx.fillText('她点单，你掌勺', WEEK_POSTER.padX, footerY)
      ctx.textAlign = 'right'
      ctx.fillText('开饭咯', width - WEEK_POSTER.padX, footerY)

      const path: string = await new Promise((resolve, reject) => {
        wx.canvasToTempFilePath({
          canvas,
          destWidth: canvas.width,
          destHeight: canvas.height,
          success: res => resolve(res.tempFilePath),
          fail: reject
        } as any)
      })
      if (rev !== (this._dataRev || 0)) {
        this.setData({ posterMaking: false })
        wx.showToast({ title: '数据刚刷新，请重新生成', icon: 'none' })
        return
      }
      this.setData({ posterMaking: false, posterPath: path })
      wx.showToast({ title: '饭表图已生成', icon: 'none' })
    } catch (e: any) {
      this.setData({ posterMaking: false })
      wx.showToast({
        title: String((e && e.message) || '生成失败').slice(0, 40),
        icon: 'none'
      })
    }
  },

  onPreviewWeekPoster() {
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
      return
    }
    wx.previewImage({ urls: [path] })
  },

  onShareAppMessage() {
    const range = String(this.data.rangeText || '').trim()
    return {
      title: range ? `本周饭表 · ${range} 吃什么？` : '这周吃什么？开饭咯',
      path: '/pages/week-menus/index'
    }
  },

  onShareTimeline() {
    const range = String(this.data.rangeText || '').trim()
    return {
      title: range ? `本周饭表 · ${range} 吃什么？` : '这周吃什么？开饭咯'
    }
  }
})
