import { getDishes, getMyStats, getOrdersPage } from '../../services/api'
import { dateInputString } from '../../utils/format'
import {
  buildOrdersView,
  filterOrdersView,
  groupOrdersView
} from '../../utils/orders-view'
import { navTo } from '../../utils/nav'

const COLLAPSED_DATES_KEY = 'kfl_order_collapsed_dates_v1'

function readCollapsedDates(): Record<string, boolean> {
  try {
    const raw = wx.getStorageSync(COLLAPSED_DATES_KEY)
    const data = raw ? JSON.parse(raw) : {}
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      return {}
    }
    const result: Record<string, boolean> = {}
    Object.keys(data).forEach(key => {
      if (data[key]) {
        result[key] = true
      }
    })
    return result
  } catch (e) {
    return {}
  }
}

function writeCollapsedDates(data: Record<string, boolean>) {
  try {
    wx.setStorageSync(COLLAPSED_DATES_KEY, JSON.stringify(data))
  } catch (e) {
    // 忽略存储失败
  }
}

Page({
  data: {
    orders: [] as any[],
    displayOrders: [] as any[],
    loading: true,
    loadingMore: false,
    hasMore: false,
    showBackTop: false,
    monthText: '',
    error: '',
    keyword: '',
    filter: 'all' as 'all' | 'active' | 'done' | 'rate' | 'preorder',
    meal: 'all' as 'all' | 'breakfast' | 'lunch' | 'dinner',
    emptyTitle: '这里还没有订单',
    emptyDesc: '去点一单吧',
    emptyAction: '',
    collapsedDates: readCollapsedDates(),
    counts: { all: 0, active: 0, done: 0, rate: 0, preorder: 0 }
  },

  onShow() {
    const tabBar: any = (this as any).getTabBar
      ? (this as any).getTabBar()
      : null
    if (tabBar) {
      tabBar.setData({ selected: 1 })
    }
    this.load()
  },

  _loadSeq: 0,
  _dishMap: {} as Record<string, any>,

  async load() {
    const seq = ++this._loadSeq
    this.setData(
      this.data.orders && this.data.orders.length
        ? { error: '' }
        : { error: '', loading: true }
    )
    try {
      const [page, stats, dishes] = await Promise.all([
        getOrdersPage(undefined, 50),
        getMyStats().catch(() => null),
        getDishes().catch(() => [])
      ])
      if (seq !== this._loadSeq) {
        return
      }
      const dishMap: Record<string, any> = {}
      ;(Array.isArray(dishes) ? dishes : []).forEach((dish: any) => {
        if (dish && dish.id) {
          dishMap[dish.id] = dish
        }
      })
      this._dishMap = dishMap
      this.setData({
        monthText: stats
          ? `本月 ${Number(stats.month || 0)} 单 · ¥${Number(
              stats.monthSpend || 0
            )}`
          : ''
      })
      this.applyOrders(
        page && Array.isArray(page.orders) ? page.orders : [],
        Boolean(page && page.hasMore)
      )
    } catch (e: any) {
      if (seq !== this._loadSeq) {
        return
      }
      this.setData({
        loading: false,
        loadingMore: false,
        error: String(
          (e && e.message) || '订单加载失败'
        ).slice(0, 40)
      })
    }
  },

  applyOrders(orders: any[], hasMore: boolean) {
    const today = dateInputString()
    const { view, counts } = buildOrdersView(orders, this._dishMap, today)
    this.setData(
      { orders: view, loading: false, loadingMore: false, hasMore, counts },
      () => this.applyFilter()
    )
  },

  async onLoadMore() {
    if (!this.data.hasMore || this.data.loadingMore) {
      return
    }
    const list = this.data.orders || []
    const last = list[list.length - 1]
    if (!last) {
      return
    }
    const cursor = Number(last.createdAt) || 0
    const cursorId = String(last.id || '')
    if (cursor <= 0) {
      // 没有可用游标时不请求，避免重复拉第一页陷入死循环
      this.setData({ hasMore: false })
      return
    }
    const seq = this._loadSeq
    this.setData({ loadingMore: true })
    try {
      const page = await getOrdersPage(cursor, 20, cursorId || undefined)
      if (seq !== this._loadSeq) {
        // 期间整页已刷新，丢弃旧分页结果
        return
      }
      const incoming =
        page && Array.isArray(page.orders) ? page.orders : []
      const seen: Record<string, boolean> = {}
      const merged = list
        .concat(incoming)
        .filter(order => {
          if (!order || seen[order.id]) {
            return false
          }
          seen[order.id] = true
          return true
        })
      const added = merged.length - list.length
      const nextBefore = Number(page && page.nextBefore) || 0
      const nextId = String((page && page.nextBeforeId) || '')
      const advanced =
        nextBefore > 0 &&
        (nextBefore < cursor ||
          (nextBefore === cursor &&
            Boolean(cursorId) &&
            Boolean(nextId) &&
            nextId < cursorId))
      const hasMore =
        Boolean(page && page.hasMore) && added > 0 && advanced
      this.applyOrders(merged, hasMore)
    } catch (e: any) {
      if (seq !== this._loadSeq) {
        return
      }
      this.setData({ loadingMore: false })
      wx.showToast({
        title: String((e && e.message) || '加载失败').slice(0, 40),
        icon: 'none'
      })
    }
  },

  onRetry() {
    this.setData({ loading: true, error: '' })
    this.load()
  },

  onSelectFilter(e: any) {
    const filter = e.currentTarget.dataset.filter
    if (filter === this.data.filter) {
      return
    }
    this.setData({ filter }, () => this.applyFilter())
  },

  onSelectMeal(e: any) {
    const raw = String(e.currentTarget.dataset.meal || '')
    const meal =
      raw === 'breakfast' || raw === 'lunch' || raw === 'dinner'
        ? raw
        : 'all'
    if (meal === this.data.meal) {
      return
    }
    this.setData({ meal }, () => this.applyFilter())
  },

  onToggleDate(e: any) {
    const date = String((e.currentTarget && e.currentTarget.dataset.date) || '')
    if (!date) {
      return
    }
    const collapsedDates = Object.assign({}, this.data.collapsedDates)
    collapsedDates[date] = !collapsedDates[date]
    writeCollapsedDates(collapsedDates)
    this.setData({ collapsedDates }, () => this.applyFilter())
  },

  onSearch(e: any) {
    this.setData({ keyword: String(e.detail.value || '') }, () =>
      this.applyFilter()
    )
  },

  onClearSearch() {
    this.setData({ keyword: '' }, () => this.applyFilter())
  },

  onGoFootprint() {
    navTo('/pages/my-report/index')
  },

  onPageScroll(e: any) {
    const showBackTop = Number((e && e.scrollTop) || 0) > 600
    if (showBackTop !== this.data.showBackTop) {
      this.setData({ showBackTop })
    }
  },

  onCopyDayOrders(e: any) {
    const date = String((e.currentTarget && e.currentTarget.dataset.date) || '')
    if (!date) {
      return
    }
    const orders = this.filteredOrders().filter(
      order => order.groupKey === date
    )
    const nos = orders.map(order => String(order.no || '')).filter(Boolean)
    if (!nos.length) {
      return
    }
    wx.setClipboardData({
      data: [
        `【订单清单】${date} · ${nos.length} 单`,
        nos.map(no => `#${no}`).join('、')
      ].join('\n'),
      success: () => wx.showToast({ title: '当日订单号已复制', icon: 'none' }),
      fail: () => wx.showToast({ title: '复制失败，再试一次', icon: 'none' })
    })
  },

  onCopyOrderNo(e: any) {
    const no = String((e && e.currentTarget && e.currentTarget.dataset.no) || '')
    if (!no) {
      return
    }
    wx.setClipboardData({
      data: no,
      success: () => {
        wx.showToast({ title: '订单号已复制', icon: 'none' })
      },
      fail: () => wx.showToast({ title: '复制失败，再试一次', icon: 'none' })
    })
  },

  onBackTop() {
    wx.pageScrollTo({ scrollTop: 0, duration: 300 })
  },

  filteredOrders() {
    return filterOrdersView(
      this.data.orders,
      this.data.filter,
      this.data.meal,
      this.data.keyword
    )
  },

  applyFilter() {
    const filter = this.data.filter
    const keyword = this.data.keyword.trim()
    const meal = this.data.meal
    const displayOrders = groupOrdersView(
      this.filteredOrders(),
      this.data.collapsedDates
    )
    this.setData({
      displayOrders,
      emptyTitle: keyword
        ? '没搜到相关订单'
        : meal !== 'all'
        ? '这个餐次还没有订单'
        : filter === 'preorder'
        ? '还没有预订'
        : filter !== 'all'
        ? '这一档还没有订单'
        : '这里还没有订单',
      emptyDesc: keyword
        ? '换个菜名、订单号或日期试试'
        : meal !== 'all'
        ? '换个餐次看看'
        : filter === 'preorder'
        ? '提前点一单，到日子再做'
        : filter !== 'all'
        ? '换个筛选看看'
        : '去点一单吧',
      emptyAction: keyword ? '清空搜索' : ''
    })
  },

  onTapOrder(e: any) {
    const id = String(
      (e && e.currentTarget && e.currentTarget.dataset.id) || ''
    )
    if (!id) {
      return
    }
    navTo(`/pages/order-detail/index?id=${id}`)
  },

  onGoHome() {
    wx.switchTab({ url: '/pages/home/index' })
  },

  onPullDownRefresh() {
    this.load().catch(() => {}).then(() => wx.stopPullDownRefresh())
  }
})
