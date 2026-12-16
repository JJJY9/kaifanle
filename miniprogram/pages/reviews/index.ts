import { getOrdersPage } from '../../services/api'
import {
  buildReviewList,
  filterReviews,
  parseReviewFilter,
  parseReviewMeal,
  parseReviewSort
} from '../../utils/review-view'
import type { ReviewView, ReviewSortKey } from '../../utils/review-view'

Page({
  data: {
    loading: true,
    error: '',
    reviews: [] as ReviewView[],
    display: [] as ReviewView[],
    filter: 'all' as 'all' | '3' | '2' | '1',
    meal: 'all' as 'all' | 'breakfast' | 'lunch' | 'dinner',
    filters: [] as any[],
    sort: 'new' as ReviewSortKey,
    onlyImages: false,
    onlyReplied: false,
    imageCount: 0,
    replyCount: 0,
    stats: { count: 0, goodRate: 0, replies: 0 },
    emptyText: ''
  },

  _loadSeq: 0,
  _loadedOnce: false,

  onShow() {
    this.load(this._loadedOnce)
  },

  onPullDownRefresh() {
    this.load(this._loadedOnce).then(() => wx.stopPullDownRefresh())
  },

  async load(silent = false) {
    const isSilent = Boolean(silent)
    const seq = ++this._loadSeq
    if (!isSilent) {
      this.setData({ loading: true, error: '' })
    }
    try {
      // 云端 getOrders 只返回最近 50 单，评价汇总改走分页（最多 10 页 500 单）避免老评价丢失
      const orders: any[] = []
      const seen: Record<string, boolean> = {}
      let before: number | undefined
      let beforeId: string | undefined
      for (let pageIndex = 0; pageIndex < 10; pageIndex++) {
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
      const summary = buildReviewList(orders)
      this._loadedOnce = true
      this.setData(
        {
          reviews: summary.reviews,
          stats: summary.stats,
          filters: summary.filters,
          imageCount: summary.imageCount,
          replyCount: summary.replyCount,
          loading: false,
          error: ''
        },
        () => this.applyFilter()
      )
    } catch (e: any) {
      if (seq !== this._loadSeq) {
        return
      }
      if (isSilent) {
        // 刷新失败保留已有评价列表，只轻提示，不把页面切成错误态
        wx.showToast({
          title: String((e && e.message) || '评价加载失败').slice(0, 40),
          icon: 'none'
        })
        return
      }
      this.setData({
        loading: false,
        error: String((e && e.message) || '评价加载失败').slice(0, 60)
      })
    }
  },

  onSelectFilter(e: any) {
    const filter = parseReviewFilter(
      e && e.currentTarget && e.currentTarget.dataset
        ? e.currentTarget.dataset.filter
        : ''
    )
    if (!filter || filter === this.data.filter) {
      return
    }
    this.setData({ filter }, () => this.applyFilter())
  },

  onSelectMeal(e: any) {
    const meal = parseReviewMeal(
      e && e.currentTarget && e.currentTarget.dataset
        ? e.currentTarget.dataset.meal
        : ''
    )
    if (!meal || meal === this.data.meal) {
      return
    }
    this.setData({ meal }, () => this.applyFilter())
  },

  onSort(e: any) {
    const sort = parseReviewSort(
      e && e.currentTarget && e.currentTarget.dataset
        ? e.currentTarget.dataset.sort
        : ''
    )
    if (!sort || sort === this.data.sort) {
      return
    }
    this.setData({ sort }, () => this.applyFilter())
  },

  applyFilter() {
    const result = filterReviews(this.data.reviews, {
      filter: this.data.filter,
      meal: this.data.meal,
      sort: this.data.sort,
      onlyImages: this.data.onlyImages,
      onlyReplied: this.data.onlyReplied
    })
    this.setData({ display: result.display, emptyText: result.emptyText })
  },

  onToggleReplied() {
    this.setData({ onlyReplied: !this.data.onlyReplied }, () =>
      this.applyFilter()
    )
  },

  onCopyStats() {
    const stats = this.data.stats || {}
    const lines = [
      '【我的评价】',
      `已评价 ${Number(stats.count || 0)} 单 · 好评率 ${Number(
        stats.goodRate || 0
      )}%`,
      `掌勺人回复 ${Number(stats.replies || 0)} 条 · 带图 ${Number(
        this.data.imageCount || 0
      )} 条`
    ]
    wx.setClipboardData({
      data: lines.join('\n'),
      success: () => wx.showToast({ title: '评价统计已复制', icon: 'none' }),
      fail: () => wx.showToast({ title: '复制失败，再试一次', icon: 'none' })
    })
  },

  onToggleImages() {
    this.setData({ onlyImages: !this.data.onlyImages }, () =>
      this.applyFilter()
    )
  },

  onPreviewImage(e: any) {
    const dataset =
      (e && e.currentTarget && e.currentTarget.dataset) || ({} as any)
    const index = Number(dataset.index)
    const src = String(dataset.src || '')
    const list = Array.isArray(this.data.display) ? this.data.display : []
    const review = Number.isInteger(index) ? list[index] : null
    if (!review || !src || !(review.images || []).length) {
      return
    }
    wx.previewImage({ current: src, urls: review.images })
  },

  onTapReview(e: any) {
    const id = String(
      (e && e.currentTarget && e.currentTarget.dataset
        ? e.currentTarget.dataset.id
        : '') || ''
    )
    if (!id) {
      return
    }
    wx.navigateTo({
      url: `/pages/order-detail/index?id=${id}`,
      fail: () =>
        wx.redirectTo({ url: `/pages/order-detail/index?id=${id}` })
    })
  },

  onCopyReview(e: any) {
    const id = String(
      (e && e.currentTarget && e.currentTarget.dataset
        ? e.currentTarget.dataset.id
        : '') || ''
    )
    const review =
      (this.data.display || []).find((item: any) => item.id === id) ||
      (this.data.reviews || []).find((item: any) => item.id === id)
    if (!review) {
      return
    }
    const lines = [
      `${review.dateText} · ${review.mealText} · ${review.emoji}${review.label}`,
      review.feedback || ''
    ]
    if ((review.tags || []).length) {
      lines.push(`标签：${review.tags.join('、')}`)
    }
    if (review.reply) {
      lines.push(`掌勺人：${review.reply}`)
    }
    wx.setClipboardData({
      data: lines.filter(Boolean).join('\n'),
      success: () => wx.showToast({ title: '评价已复制', icon: 'none' }),
      fail: () => wx.showToast({ title: '复制失败，再试一次', icon: 'none' })
    })
  },

  onGoHome() {
    wx.switchTab({ url: '/pages/home/index' })
  },

  onRetry() {
    this._loadedOnce = false
    this.load()
  },

  onShareAppMessage() {
    const stats = this.data.stats || {}
    const count = Number(stats.count || 0)
    return {
      title: count
        ? `我的评价 · ${count} 单 · 好评率 ${Number(stats.goodRate || 0)}%`
        : '我的评价 · 每一顿都值得被记住',
      path: '/pages/reviews/index'
    }
  },

  onShareTimeline() {
    const stats = this.data.stats || {}
    const count = Number(stats.count || 0)
    return {
      title: count
        ? `我的评价 · ${count} 单 · 好评率 ${Number(stats.goodRate || 0)}%`
        : '我的评价 · 每一顿都值得被记住'
    }
  }
})
