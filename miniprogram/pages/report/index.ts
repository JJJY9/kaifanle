import type { KitchenReport } from '../../services/types'
import {
  exportData,
  getBusiness,
  getCategories,
  getDishes,
  getKitchenReport,
  getOrdersInRange,
  toggleDishStatus
} from '../../services/api'
import { ordersToCsv } from '../../utils/orders-csv'
import { categoryStatsToCsv, dishRowsToCsv } from '../../utils/report-csv'
import { fitTextByWidth } from '../../utils/canvas-text'
import { saveImageToAlbum } from '../../utils/save-image'
import { getPixelRatio } from '../../utils/system'

// 同一前缀的旧导出文件在生成新文件前清掉，避免本地用户目录越积越多
function cleanOldExportFiles(prefix: string) {
  try {
    const fs: any = wx.getFileSystemManager()
    const dir = wx.env.USER_DATA_PATH
    const names: string[] = fs.readdirSync(dir) || []
    names.forEach((name: string) => {
      if (name.indexOf(prefix) === 0) {
        try {
          fs.unlinkSync(`${dir}/${name}`)
        } catch (e) {
          // 旧文件删不掉不影响本次导出
        }
      }
    })
  } catch (e) {
    // 目录读取异常时直接跳过清理
  }
}

interface BarView {
  date: string
  label: string
  amount: number
  height: number
  showLabel: boolean
}

Page({
  data: {
    loading: true,
    error: '',
    report: null as KitchenReport | null,
    bars: [] as BarView[],
    maxAmount: 0,
    health: null as any,
    categoryStats: [] as any[],
    categorySort: 'revenue' as 'revenue' | 'qty',
    categoryExportCount: 0,
    categoriesFileBusy: false,
    categoriesFileReady: false,
    categoryPosterMaking: false,
    categoryPosterPath: '',
    compare: null as any,
    exporting: false,
    exportCount: 0,
    exportingFile: false,
    exportedFile: false,
    dishesFileBusy: false,
    dishesFileReady: false,
    backupBusy: false,
    backupCount: 0,
    backupReady: false,
    slowBusyId: '',
    range: 30,
    monthlyGoal: 0,
    monthGoalPercent: 0,
    monthGoalText: '',
    monthCompare: null as any
  },

  _loadSeq: 0,
  _dataRev: 0,

  onLoad() {
    this.load()
  },

  onPullDownRefresh() {
    this.load().then(() => wx.stopPullDownRefresh())
  },

  async load() {
    const seq = ++this._loadSeq
    this.setData({ loading: true, error: '' })
    try {
      const [report, dishes, business, categories] = await Promise.all([
        getKitchenReport(this.data.range),
        getDishes(),
        getBusiness().catch(() => null),
        getCategories().catch(() => [])
      ])
      if (seq !== this._loadSeq) {
        return
      }
      const thresholdValue = business
        ? Number(business.lowStockThreshold)
        : 3
      const lowStockThreshold =
        isFinite(thresholdValue) &&
        thresholdValue >= 0 &&
        thresholdValue <= 99
          ? Math.floor(thresholdValue)
          : 3
      const health = {
        total: dishes.length,
        lowStockThreshold,
        noRecipe: dishes.filter(dish => !dish.recipe).length,
        soldout: dishes.filter(
          dish => dish.status === 'soldout' || dish.stock === 0
        ).length,
        off: dishes.filter(dish => dish.status === 'off').length,
        lowStock: dishes.filter(
          dish =>
            dish.status === 'on' &&
            typeof dish.stock === 'number' &&
            dish.stock >= 0 &&
            dish.stock <= lowStockThreshold
        ).length,
        noCost: dishes.filter(dish => !(Number(dish.cost) > 0)).length
      }
      const categoryName: Record<string, string> = {}
      ;(categories || []).forEach((category: any) => {
        categoryName[category.id] = category.name
      })
      const dailyList = Array.isArray(report.daily) ? report.daily : []
      const rawDishRows = Array.isArray(report.dishRows)
        ? report.dishRows
        : []
      const categoryMap: Record<string, any> = {}
      rawDishRows.forEach((row: any) => {
        const id = row.categoryId
        if (!id || !categoryName[id]) {
          return
        }
        if (!categoryMap[id]) {
          categoryMap[id] = {
            id,
            name: categoryName[id],
            qty: 0,
            revenue: 0,
            cost: 0,
            profit: 0,
            costQty: 0,
            costComplete: true
          }
        }
        const qty = Number(row.qty || 0)
        categoryMap[id].qty += qty
        categoryMap[id].revenue += Number(row.revenue || 0)
        if (qty > 0) {
          if (row.cost === null || row.cost === undefined) {
            categoryMap[id].costComplete = false
          } else {
            categoryMap[id].cost += Number(row.cost || 0)
            categoryMap[id].profit += Number(row.profit || 0)
            categoryMap[id].costQty += qty
          }
        }
      })
      const categoryStats = Object.keys(categoryMap)
        .map(id => {
          const item = categoryMap[id]
          const revenue = Number(item.revenue.toFixed(2))
          const hasCost =
            item.costComplete && item.costQty > 0 && item.cost > 0
          const cost = hasCost ? Number(item.cost.toFixed(2)) : null
          const profit = hasCost ? Number(item.profit.toFixed(2)) : null
          return {
            id: item.id,
            name: item.name,
            qty: item.qty,
            revenue,
            cost,
            profit,
            margin:
              hasCost && revenue > 0
                ? Math.round((profit / revenue) * 100)
                : null
          }
        })
        .filter(item => item.qty > 0)
        .sort((a, b) =>
          this.data.categorySort === 'qty'
            ? b.qty - a.qty || b.revenue - a.revenue
            : b.revenue - a.revenue || b.qty - a.qty
        )
      const maxAmount = Math.max(
        0,
        ...dailyList.map(day => Number(day.amount || 0))
      )
      const scale = Math.max(1, maxAmount)
      const bars = dailyList.map((day, index) => ({
        date: day.date,
        label: day.label,
        amount: day.amount,
        height: day.amount
          ? Math.max(6, Math.round((day.amount / scale) * 100))
          : 3,
        showLabel: index % 5 === 0 || index === dailyList.length - 1
      }))
      const daily = dailyList
      const lastWeek = daily.slice(-7)
      const prevWeek = daily.slice(-14, -7)
      const sumAmount = (list: any[]) =>
        Number(
          list.reduce((sum, day) => sum + Number(day.amount || 0), 0).toFixed(2)
        )
      const sumCount = (list: any[]) =>
        list.reduce((sum, day) => sum + Number(day.count || 0), 0)
      const thisRevenue = sumAmount(lastWeek)
      const prevRevenue = sumAmount(prevWeek)
      const thisCount = sumCount(lastWeek)
      const prevCount = sumCount(prevWeek)
      const percent = (now: number, before: number) =>
        before > 0 ? Math.round(((now - before) / before) * 100) : null
      const revenueDelta = percent(thisRevenue, prevRevenue)
      const countDelta = percent(thisCount, prevCount)
      let compare: any = {
        thisRevenue,
        prevRevenue,
        thisCount,
        prevCount,
        revenueDelta,
        countDelta,
        revenueText:
          revenueDelta === null
            ? prevRevenue > 0 || thisRevenue === 0
              ? '持平'
              : '上周还没有营收'
            : `比上周 ${revenueDelta > 0 ? '+' : ''}${revenueDelta}%`,
        countText:
          countDelta === null
            ? prevCount > 0 || thisCount === 0
              ? '持平'
              : '上周还没有订单'
            : `比上周 ${countDelta > 0 ? '+' : ''}${countDelta}%`,
        trend:
          revenueDelta === null
            ? 'flat'
            : revenueDelta > 0
            ? 'up'
            : revenueDelta < 0
            ? 'down'
            : 'flat'
      }
      if (report.days === 7) {
        compare = null
      }
      const rawCost: any =
        report.costStats && typeof report.costStats === 'object'
          ? report.costStats
          : {}
      const costNumber = (value: any) =>
        isFinite(Number(value)) ? Number(value) : 0
      const safeCostStats = {
        qty: costNumber(rawCost.qty),
        revenue: costNumber(rawCost.revenue),
        cost: costNumber(rawCost.cost),
        profit: costNumber(rawCost.profit),
        margin: costNumber(rawCost.margin)
      }
      const safeReport = Object.assign({}, report, {
        daily: dailyList,
        dishRows: rawDishRows,
        topDishes: Array.isArray(report.topDishes) ? report.topDishes : [],
        slowDishes: Array.isArray(report.slowDishes) ? report.slowDishes : [],
        mealStats: Array.isArray(report.mealStats) ? report.mealStats : [],
        topTags: Array.isArray(report.topTags) ? report.topTags : [],
        topRatedDishes: Array.isArray(report.topRatedDishes)
          ? report.topRatedDishes
          : [],
        costStats: safeCostStats,
        minRatedOrders:
          Number.isInteger(Number(report.minRatedOrders)) &&
          Number(report.minRatedOrders) > 0
            ? Number(report.minRatedOrders)
            : 2
      })
      const monthlyGoalValue = Number(business && business.monthlyGoal)
      const monthlyGoal =
        isFinite(monthlyGoalValue) &&
        monthlyGoalValue >= 0 &&
        monthlyGoalValue <= 999999
          ? Math.floor(monthlyGoalValue)
          : 0
      const monthRevenue = Number(safeReport.monthRevenue || 0)
      const monthGoalPercent =
        monthlyGoal > 0
          ? Math.min(100, Math.round((monthRevenue / monthlyGoal) * 100))
          : 0
      const monthGoalText =
        monthlyGoal > 0
          ? monthRevenue >= monthlyGoal
            ? '本月达标啦 🎉'
            : `还差 ¥${Number((monthlyGoal - monthRevenue).toFixed(2))}`
          : ''
      const previousMonth = safeReport.previousMonth
      let monthCompare: any = null
      if (previousMonth) {
        const prevRevenue = Number(previousMonth.revenue || 0)
        const delta = percent(monthRevenue, prevRevenue)
        const rangeText = `${String(previousMonth.startDate || '').slice(
          5
        )} - ${String(previousMonth.endDate || '').slice(5)}`
        monthCompare = {
          revenue: prevRevenue,
          orders: Number(previousMonth.orders || 0),
          rangeText,
          text:
            delta === null
              ? prevRevenue === 0 && monthRevenue === 0
                ? '持平'
                : '上月同期还没有营收'
              : `较上月同期 ${delta > 0 ? '+' : ''}${delta}%`,
          trend:
            delta === null
              ? 'flat'
              : delta > 0
              ? 'up'
              : delta < 0
              ? 'down'
              : 'flat'
        }
      }
      this._dataRev = (this._dataRev || 0) + 1
      this.setData({
        report: safeReport,
        bars,
        maxAmount,
        health,
        categoryStats,
        compare,
        monthlyGoal,
        monthGoalPercent,
        monthGoalText,
        monthCompare,
        // 数据已刷新：上一份区间的导出/海报提示全部作废
        exportCount: 0,
        exportedFile: false,
        categoryExportCount: 0,
        categoriesFileReady: false,
        dishesFileReady: false,
        categoryPosterPath: '',
        loading: false
      })
    } catch (e: any) {
      if (seq !== this._loadSeq) {
        return
      }
      this.setData({
        loading: false,
        error: String((e && e.message) || '月报加载失败').slice(0, 60)
      })
    }
  },

  onRetry() {
    this.load()
  },

  onRange(e: any) {
    const range = Number(e.currentTarget.dataset.range) === 7 ? 7 : 30
    if (range === this.data.range) {
      return
    }
    this.setData({ range }, () => this.load())
  },

  onCopySummary() {
    const report: any = this.data.report
    if (!report) {
      return
    }
    const lines = [
      `【张饱饭堂】近 ${report.days} 天经营小结`,
      `${String(report.startDate || '').slice(5)} 至 ${String(
        report.endDate || ''
      ).slice(5)}`,
      `订单 ${report.totalOrders} 单 · 完成 ${report.completed} · 取消 ${report.cancelled}`,
      `营收 ¥${report.revenue} · 客单价 ¥${report.avgOrder}`,
      `成本 ¥${report.costStats.cost} · 毛利 ¥${report.costStats.profit}（${report.costStats.margin}%）`
    ]
    if (report.topDishes && report.topDishes.length) {
      lines.push(
        `卖得好：${report.topDishes
          .slice(0, 3)
          .map((dish: any) => `${dish.name}×${dish.qty}`)
          .join('、')}`
      )
    }
    if (report.ratedCount) {
      lines.push(
        `评价 ${report.ratedCount} 条 · 平均 ${report.avgRating}/3 · 好评率 ${report.goodRate}%`
      )
    }
    if (report.monthRevenue) {
      lines.push(`本月已营收 ¥${report.monthRevenue}`)
    }
    wx.setClipboardData({
      data: lines.join('\n'),
      success: () => wx.showToast({ title: '小结已复制', icon: 'none' })
    })
  },

  onDishTap(e: any) {
    const id = String((e.currentTarget && e.currentTarget.dataset.id) || '')
    if (!id) {
      return
    }
    wx.navigateTo({ url: '/pages/recipe/index?id=' + id })
  },

  onMealTap(e: any) {
    const meal = String((e.currentTarget && e.currentTarget.dataset.meal) || '')
    if (['breakfast', 'lunch', 'dinner'].indexOf(meal) === -1) {
      return
    }
    wx.navigateTo({ url: `/pages/kitchen/index?meal=${meal}` })
  },

  onCategoryTap(e: any) {
    const id = String((e.currentTarget && e.currentTarget.dataset.id) || '')
    if (!id) {
      return
    }
    wx.navigateTo({
      url: `/pages/kitchen/index?category=${encodeURIComponent(id)}`
    })
  },

  onTagTap(e: any) {
    const tag = String((e.currentTarget && e.currentTarget.dataset.name) || '')
      .trim()
      .slice(0, 8)
    if (!tag) {
      return
    }
    wx.navigateTo({
      url: `/pages/kitchen/index?tag=${encodeURIComponent(tag)}`
    })
  },

  onHealthJump(e: any) {
    const filter = String(e.currentTarget.dataset.filter || '')
    if (!filter) {
      return
    }
    wx.navigateTo({
      url: `/pages/kitchen/index?filter=${filter}`
    })
  },

  async onSlowToggle(e: any) {
    const dishId = String(
      (e.currentTarget && e.currentTarget.dataset.id) || ''
    )
    if (!dishId || this.data.slowBusyId) {
      return
    }
    this.setData({ slowBusyId: dishId })
    try {
      const updated = await toggleDishStatus(dishId)
      if (updated) {
        const report = this.data.report
        if (report) {
          const previous = report.slowDishes.find(item => item.id === dishId)
          const health = this.data.health
          let nextHealth = health
          if (previous && health) {
            const threshold = Number(health.lowStockThreshold) || 0
            const stock = previous.stock
            const wasSoldout =
              previous.status === 'soldout' || stock === 0
            const isSoldout = updated.status === 'soldout' || stock === 0
            const wasLow =
              previous.status === 'on' &&
              typeof stock === 'number' &&
              stock >= 0 &&
              stock <= threshold
            const isLow =
              updated.status === 'on' &&
              typeof stock === 'number' &&
              stock >= 0 &&
              stock <= threshold
            nextHealth = {
              ...health,
              soldout: Math.max(
                0,
                health.soldout + (isSoldout ? 1 : 0) - (wasSoldout ? 1 : 0)
              ),
              lowStock: Math.max(
                0,
                health.lowStock + (isLow ? 1 : 0) - (wasLow ? 1 : 0)
              )
            }
          }
          this.setData({
            report: {
              ...report,
              slowDishes: report.slowDishes.map(item =>
                item.id === dishId
                  ? { ...item, status: updated.status }
                  : item
              )
            },
            health: nextHealth
          })
        }
        wx.showToast({
          title: updated.status === 'soldout' ? '已设为售罄' : '已恢复供应',
          icon: 'none'
        })
      }
    } catch (err: any) {
      wx.showToast({
        title: String((err && err.message) || '操作失败').slice(0, 40),
        icon: 'none'
      })
    } finally {
      this.setData({ slowBusyId: '' })
    }
  },

  async loadRangeOrders(): Promise<any[]> {
    const report: any = this.data.report
    if (!report || !report.startDate || !report.endDate) {
      return []
    }
    return getOrdersInRange(report.startDate, report.endDate)
  },

  async onExportFile() {
    if (this.data.exportingFile) {
      return
    }
    this.setData({ exportingFile: true })
    try {
      const orders = await this.loadRangeOrders()
      if (!orders.length) {
        this.setData({ exportingFile: false })
        wx.showToast({ title: '当前区间还没有订单', icon: 'none' })
        return
      }
      const csv = ordersToCsv(orders)
      cleanOldExportFiles('orders-')
      const filePath = `${wx.env.USER_DATA_PATH}/orders-${Date.now()}.csv`
      await new Promise((resolve, reject) => {
        wx.getFileSystemManager().writeFile({
          filePath,
          data: csv,
          encoding: 'utf8',
          success: resolve,
          fail: reject
        })
      })
      this.setData({ exportingFile: false, exportedFile: true })
      if (typeof (wx as any).shareFileMessage === 'function') {
        ;(wx as any).shareFileMessage({
          filePath,
          fileName: '订单.csv',
          fail: () => {
            wx.showToast({
              title: '文件已生成，可先用复制 CSV',
              icon: 'none'
            })
          }
        })
      } else {
        wx.showToast({ title: '文件已生成', icon: 'none' })
      }
    } catch (e: any) {
      this.setData({ exportingFile: false })
      wx.showToast({
        title: String((e && e.message) || '导出失败').slice(0, 40),
        icon: 'none'
      })
    }
  },

  async onBackup() {
    if (this.data.backupBusy) {
      return
    }
    this.setData({ backupBusy: true })
    try {
      const backup = await exportData()
      const json = JSON.stringify(backup, null, 2)
      cleanOldExportFiles('kaifanle-backup-')
      const filePath = `${wx.env.USER_DATA_PATH}/kaifanle-backup-${Date.now()}.json`
      await new Promise((resolve, reject) => {
        wx.getFileSystemManager().writeFile({
          filePath,
          data: json,
          encoding: 'utf8',
          success: resolve,
          fail: reject
        })
      })
      const total = Object.keys(backup.counts || {}).reduce(
        (sum, key) => sum + Number(backup.counts[key] || 0),
        0
      )
      this.setData({
        backupBusy: false,
        backupCount: total,
        backupReady: true
      })
      if (typeof (wx as any).shareFileMessage === 'function') {
        ;(wx as any).shareFileMessage({
          filePath,
          fileName: '张饱饭堂备份.json',
          fail: () => {
            wx.showToast({ title: '备份文件已生成', icon: 'none' })
          }
        })
      } else {
        wx.showToast({ title: '备份文件已生成', icon: 'none' })
      }
    } catch (e: any) {
      this.setData({ backupBusy: false })
      wx.showToast({
        title: String((e && e.message) || '备份失败').slice(0, 40),
        icon: 'none'
      })
    }
  },

  onCategorySort(e: any) {
    const sort =
      String((e.currentTarget && e.currentTarget.dataset.sort) || '') === 'qty'
        ? 'qty'
        : 'revenue'
    if (sort === this.data.categorySort) {
      return
    }
    const categoryStats = (this.data.categoryStats || [])
      .slice()
      .sort((a: any, b: any) =>
        sort === 'qty'
          ? b.qty - a.qty || b.revenue - a.revenue
          : b.revenue - a.revenue || b.qty - a.qty
      )
    this.setData({ categorySort: sort, categoryStats })
  },

  buildCategoryCsv(): string {
    const csv = categoryStatsToCsv(this.data.categoryStats || [])
    if (!csv) {
      wx.showToast({ title: '当前区间没有分类数据', icon: 'none' })
    }
    return csv
  },

  onExportCategories() {
    const csv = this.buildCategoryCsv()
    if (!csv) {
      return
    }
    wx.setClipboardData({
      data: csv,
      success: () => {
        this.setData({
          categoryExportCount: (this.data.categoryStats || []).length
        })
      }
    })
  },

  async onExportCategoriesFile() {
    if (this.data.categoriesFileBusy) {
      return
    }
    const csv = this.buildCategoryCsv()
    if (!csv) {
      return
    }
    this.setData({ categoriesFileBusy: true })
    try {
      cleanOldExportFiles('categories-')
      const filePath = `${wx.env.USER_DATA_PATH}/categories-${Date.now()}.csv`
      await new Promise((resolve, reject) => {
        wx.getFileSystemManager().writeFile({
          filePath,
          data: csv,
          encoding: 'utf8',
          success: resolve,
          fail: reject
        })
      })
      this.setData({ categoriesFileBusy: false, categoriesFileReady: true })
      if (typeof (wx as any).shareFileMessage === 'function') {
        ;(wx as any).shareFileMessage({
          filePath,
          fileName: '分类表现.csv',
          fail: () => {
            wx.showToast({
              title: '文件已生成，可先用复制 CSV',
              icon: 'none'
            })
          }
        })
      } else {
        wx.showToast({ title: '文件已生成', icon: 'none' })
      }
    } catch (e: any) {
      this.setData({ categoriesFileBusy: false })
      wx.showToast({
        title: String((e && e.message) || '导出失败').slice(0, 40),
        icon: 'none'
      })
    }
  },

  async onMakeCategoryPoster() {
    if (this.data.categoryPosterMaking) {
      return
    }
    const rows = (this.data.categoryStats || []).slice()
    if (!rows.length) {
      wx.showToast({ title: '当前区间没有分类数据', icon: 'none' })
      return
    }
    const days = this.data.report ? this.data.report.days : 30
    const rev = this._dataRev
    this.setData({ categoryPosterMaking: true })
    try {
      const canvas: any = await new Promise((resolve, reject) => {
        wx.createSelectorQuery()
          .in(this)
          .select('#categoryPoster')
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
      const width = 600
      const height = Math.max(700, 220 + rows.length * 78 + 180)
      canvas.width = width * dpr
      canvas.height = height * dpr
      const ctx = canvas.getContext('2d')
      ctx.scale(dpr, dpr)

      ctx.fillStyle = '#FFFDF6'
      ctx.fillRect(0, 0, width, height)
      ctx.strokeStyle = '#111111'
      ctx.lineWidth = 8
      ctx.strokeRect(24, 24, width - 48, height - 48)

      ctx.fillStyle = '#2D9CFF'
      ctx.fillRect(24, 24, width - 48, 132)
      ctx.fillStyle = '#FFFFFF'
      ctx.textAlign = 'left'
      ctx.textBaseline = 'middle'
      ctx.font = 'bold 38px "PingFang SC", sans-serif'
      ctx.fillText('张饱饭堂 · 分类表现', 48, 76)
      ctx.font = '23px "PingFang SC", sans-serif'
      ctx.fillText(`近 ${days} 天`, 48, 120)

      const maxRevenue = Math.max(
        1,
        ...rows.map((row: any) => Number(row.revenue || 0))
      )
      rows.forEach((row: any, index: number) => {
        const y = 190 + index * 78
        ctx.fillStyle = index % 2 === 0 ? '#F7F4EA' : '#FFFDF6'
        ctx.fillRect(40, y, width - 80, 70)
        ctx.fillStyle = '#111111'
        ctx.textAlign = 'left'
        ctx.font = 'bold 26px "PingFang SC", sans-serif'
        const measure = (text: string) => ctx.measureText(text).width
        // 名称给右侧柱条留出 300px 空间，超长分类名按测量宽度截断
        ctx.fillText(fitTextByWidth(row.name || '', 300, measure), 48, y + 26)
        ctx.fillStyle = '#5C5C5C'
        ctx.font = '19px "PingFang SC", sans-serif'
        const detail = [`${row.qty} 份`, `¥${row.revenue}`]
        if (row.profit !== null && row.profit !== undefined) {
          detail.push(`毛利 ¥${row.profit} · ${row.margin}%`)
        }
        ctx.fillText(
          fitTextByWidth(detail.join(' · '), width - 96, measure),
          48,
          y + 52
        )
        const barWidth = Math.max(
          6,
          Math.round((Number(row.revenue || 0) / maxRevenue) * 180)
        )
        ctx.fillStyle = '#FFD23F'
        ctx.fillRect(width - 48 - barWidth, y + 18, barWidth, 16)
        ctx.strokeStyle = '#111111'
        ctx.lineWidth = 2
        ctx.strokeRect(width - 48 - barWidth, y + 18, barWidth, 16)
      })

      ctx.fillStyle = '#8C8C8C'
      ctx.font = '20px "PingFang SC", sans-serif'
      ctx.textAlign = 'left'
      ctx.fillText('她点单，你掌勺', 48, height - 48)
      ctx.textAlign = 'right'
      ctx.fillText('开饭咯', width - 48, height - 48)

      const path: string = await new Promise((resolve, reject) => {
        wx.canvasToTempFilePath({
          canvas,
          destWidth: canvas.width,
          destHeight: canvas.height,
          success: res => resolve(res.tempFilePath),
          fail: reject
        } as any)
      })
      if (rev !== this._dataRev) {
        // 生成期间切了区间或刷新了数据，旧图片作废，避免把上一区间当成本区间分享
        this.setData({ categoryPosterMaking: false })
        wx.showToast({ title: '数据已更新，请重新生成', icon: 'none' })
        return
      }
      this.setData({
        categoryPosterMaking: false,
        categoryPosterPath: path
      })
      wx.showToast({ title: '分类图已生成', icon: 'none' })
    } catch (e: any) {
      this.setData({ categoryPosterMaking: false })
      wx.showToast({
        title: String((e && e.message) || '生成失败').slice(0, 40),
        icon: 'none'
      })
    }
  },

  onPreviewCategoryPoster() {
    const path = this.data.categoryPosterPath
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

  onSaveCategoryPoster() {
    const path = this.data.categoryPosterPath
    if (path) {
      saveImageToAlbum(path, '分类图已保存')
    }
  },

  onExportDishes() {
    const csv = this.buildDishCsv()
    if (!csv) {
      return
    }
    wx.setClipboardData({
      data: csv,
      fail: () => {
        wx.showToast({ title: '复制失败，再试一次', icon: 'none' })
      }
    })
  },

  buildDishCsv(): string {
    const rows = (this.data.report && this.data.report.dishRows) || []
    const csv = dishRowsToCsv(rows)
    if (!csv) {
      wx.showToast({ title: '还没有菜品数据', icon: 'none' })
    }
    return csv
  },

  async onExportDishesFile() {
    if (this.data.dishesFileBusy) {
      return
    }
    const csv = this.buildDishCsv()
    if (!csv) {
      return
    }
    this.setData({ dishesFileBusy: true })
    try {
      cleanOldExportFiles('dishes-')
      const filePath = `${wx.env.USER_DATA_PATH}/dishes-${Date.now()}.csv`
      await new Promise((resolve, reject) => {
        wx.getFileSystemManager().writeFile({
          filePath,
          data: csv,
          encoding: 'utf8',
          success: resolve,
          fail: reject
        })
      })
      this.setData({ dishesFileBusy: false, dishesFileReady: true })
      if (typeof (wx as any).shareFileMessage === 'function') {
        ;(wx as any).shareFileMessage({
          filePath,
          fileName: '菜品销量.csv',
          fail: () => {
            wx.showToast({
              title: '文件已生成，可先用复制 CSV',
              icon: 'none'
            })
          }
        })
      } else {
        wx.showToast({ title: '文件已生成', icon: 'none' })
      }
    } catch (e: any) {
      this.setData({ dishesFileBusy: false })
      wx.showToast({
        title: String((e && e.message) || '导出失败').slice(0, 40),
        icon: 'none'
      })
    }
  },

  async onExport() {
    if (this.data.exporting) {
      return
    }
    this.setData({ exporting: true })
    try {
      const orders = await this.loadRangeOrders()
      if (!orders.length) {
        this.setData({ exporting: false })
        wx.showToast({ title: '当前区间还没有订单', icon: 'none' })
        return
      }
      const csv = ordersToCsv(orders)
      this.setData({ exporting: false, exportCount: orders.length })
      wx.setClipboardData({
        data: csv,
        fail: () => {
          this.setData({ exportCount: 0 })
          wx.showToast({ title: '复制失败，再试一次', icon: 'none' })
        }
      })
    } catch (e: any) {
      this.setData({ exporting: false })
      wx.showToast({
        title: String((e && e.message) || '导出失败').slice(0, 40),
        icon: 'none'
      })
    }
  }
})
