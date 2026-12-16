import type { Business, MealId } from '../../services/types'
import { getBusiness, updateBusiness } from '../../services/api'
import { MEALS } from '../../utils/constants'
import { dateInputString } from '../../utils/format'
import {
  collectClosedDates,
  mergeClosedDates,
  parseBusinessNumber
} from '../../utils/admin-config'
import { backAfter } from '../../utils/nav'

interface MealView {
  id: MealId
  name: string
  open: boolean
  deadline: string
}

interface DateView {
  value: string
  label: string
  closed: boolean
}

interface WeekdayView {
  value: number
  name: string
  closed: boolean
}

const WEEKDAYS: WeekdayView[] = [
  { value: 1, name: '周一', closed: false },
  { value: 2, name: '周二', closed: false },
  { value: 3, name: '周三', closed: false },
  { value: 4, name: '周四', closed: false },
  { value: 5, name: '周五', closed: false },
  { value: 6, name: '周六', closed: false },
  { value: 0, name: '周日', closed: false }
]

const DEFAULT_DEADLINE: Record<MealId, string> = {
  breakfast: '09:30',
  lunch: '12:00',
  dinner: '20:00'
}

const MAX_CLOSED_DATES = 14

function buildDateOptions(base: Date = new Date()): DateView[] {
  const options: DateView[] = []
  for (let i = 0; i <= 7; i++) {
    const date = new Date(
      base.getFullYear(),
      base.getMonth(),
      base.getDate() + i
    )
    let label = ''
    if (i === 0) {
      label = '今天'
    } else if (i === 1) {
      label = '明天'
    } else if (i === 2) {
      label = '后天'
    } else {
      label = `${date.getMonth() + 1}/${date.getDate()}`
    }
    options.push({ value: dateInputString(date), label, closed: false })
  }
  return options
}

Page({
  data: {
    loading: true,
    loadFailed: false,
    saving: false,
    mealViews: [] as MealView[],
    closedNote: '',
    notice: '',
    noticeFrom: '',
    noticeUntil: '',
    recommendText: '',
    lowStockThreshold: '3',
    dailyGoal: '0',
    monthlyGoal: '0',
    dateOptions: [] as DateView[],
    weekdays: [] as WeekdayView[]
  },

  _loaded: false,
  _closedDates: [] as string[],

  onLoad() {
    this.load()
  },

  onShow() {
    this.syncDates()
  },

  // 页面停留跨零点后重建「未来 7 天」休息日选项，保留页面上的勾选与窗口外休息日
  syncDates() {
    const base = new Date()
    const today = dateInputString(base)
    const first = this.data.dateOptions.length
      ? this.data.dateOptions[0].value
      : ''
    if (!this._loaded || !first || first === today) {
      return
    }
    const closedDates = collectClosedDates(
      this.data.dateOptions,
      this._closedDates
    )
    const dateOptions = buildDateOptions(base).map(option => ({
      ...option,
      closed: closedDates.indexOf(option.value) > -1
    }))
    this._closedDates = closedDates
    this.setData({ dateOptions })
  },

  async load() {
    this.setData({ loading: true, loadFailed: false })
    try {
      const business: any = await getBusiness()
      const mealViews: MealView[] = MEALS.map(meal => {
        const mealConfig =
          business[meal.id] && typeof business[meal.id] === 'object'
            ? business[meal.id]
            : {}
        const deadline = /^\d{2}:\d{2}$/.test(String(mealConfig.deadline || ''))
          ? mealConfig.deadline
          : DEFAULT_DEADLINE[meal.id]
        return {
          id: meal.id,
          name: meal.name,
          open: mealConfig.open !== false,
          deadline
        }
      })
      const closedDates = (Array.isArray(business.closedDates)
        ? business.closedDates
        : []
      ).filter((date: any) => typeof date === 'string')
      const closedSet: Record<string, boolean> = {}
      closedDates.forEach((date: string) => {
        closedSet[date] = true
      })
      const dateOptions = buildDateOptions().map(option => ({
        ...option,
        closed: Boolean(closedSet[option.value])
      }))
      const weeklyClosed: number[] = (Array.isArray(business.weeklyClosed)
        ? business.weeklyClosed
        : []
      ).map(Number)
      const weekdays = WEEKDAYS.map(day => ({
        ...day,
        closed: weeklyClosed.indexOf(day.value) > -1
      }))
      this._loaded = true
      this._closedDates = closedDates.slice(0, MAX_CLOSED_DATES)
      this.setData({
        mealViews,
        closedNote: String(business.closedNote || ''),
        notice: String(business.notice || ''),
        noticeFrom: String(business.noticeFrom || ''),
        noticeUntil: String(business.noticeUntil || ''),
        recommendText: String(business.recommendText || ''),
        lowStockThreshold: String(
          typeof business.lowStockThreshold === 'number'
            ? business.lowStockThreshold
            : 3
        ),
        dailyGoal: String(
          typeof business.dailyGoal === 'number' ? business.dailyGoal : 0
        ),
        monthlyGoal: String(
          typeof business.monthlyGoal === 'number' ? business.monthlyGoal : 0
        ),
        dateOptions,
        weekdays,
        loading: false,
        loadFailed: false
      })
    } catch (e: any) {
      this._loaded = false
      this.setData({ loading: false, loadFailed: true })
      wx.showToast({
        title: String((e && e.message) || '加载失败').slice(0, 40),
        icon: 'none'
      })
    }
  },

  onRetryLoad() {
    if (this.data.saving) {
      return
    }
    this.load()
  },

  onToggle(e: any) {
    if (this.data.saving) {
      return
    }
    const index = Number(e.currentTarget.dataset.index)
    const mealViews = this.data.mealViews.slice()
    if (!mealViews[index]) {
      return
    }
    mealViews[index].open = Boolean(e.detail.value)
    this.setData({ mealViews })
  },

  onToggleAll(e: any) {
    if (this.data.saving) {
      return
    }
    const open = String(e.currentTarget.dataset.open) === 'true'
    const mealViews = this.data.mealViews.map(view => ({ ...view, open }))
    this.setData({ mealViews })
  },

  onDeadline(e: any) {
    if (this.data.saving) {
      return
    }
    const index = Number(e.currentTarget.dataset.index)
    const value = String((e.detail && e.detail.value) || '')
    if (!/^\d{2}:\d{2}$/.test(value)) {
      return
    }
    const mealViews = this.data.mealViews.slice()
    if (!mealViews[index]) {
      return
    }
    mealViews[index].deadline = value
    this.setData({ mealViews })
  },

  onNote(e: any) {
    if (this.data.saving) {
      return
    }
    this.setData({ closedNote: String((e.detail && e.detail.value) || '') })
  },

  onNotice(e: any) {
    if (this.data.saving) {
      return
    }
    this.setData({ notice: String((e.detail && e.detail.value) || '') })
  },

  onNoticeUntil(e: any) {
    if (this.data.saving) {
      return
    }
    const value = String((e.detail && e.detail.value) || '')
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
      return
    }
    this.setData({ noticeUntil: value })
  },

  onClearNoticeUntil() {
    if (this.data.saving) {
      return
    }
    this.setData({ noticeUntil: '' })
  },

  onNoticeFrom(e: any) {
    if (this.data.saving) {
      return
    }
    const value = String((e.detail && e.detail.value) || '')
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
      return
    }
    this.setData({ noticeFrom: value })
  },

  onClearNoticeFrom() {
    if (this.data.saving) {
      return
    }
    this.setData({ noticeFrom: '' })
  },

  onRecommendText(e: any) {
    if (this.data.saving) {
      return
    }
    this.setData({
      recommendText: String((e.detail && e.detail.value) || '')
    })
  },

  onLowStockThreshold(e: any) {
    if (this.data.saving) {
      return
    }
    this.setData({
      lowStockThreshold: String((e.detail && e.detail.value) || '')
    })
  },

  onDailyGoal(e: any) {
    if (this.data.saving) {
      return
    }
    this.setData({ dailyGoal: String((e.detail && e.detail.value) || '') })
  },

  onMonthlyGoal(e: any) {
    if (this.data.saving) {
      return
    }
    this.setData({ monthlyGoal: String((e.detail && e.detail.value) || '') })
  },

  onToggleClosedDate(e: any) {
    if (this.data.saving) {
      return
    }
    const value = e.currentTarget.dataset.value
    const dateOptions = this.data.dateOptions.map(option =>
      option.value === value ? { ...option, closed: !option.closed } : option
    )
    this.setData({ dateOptions })
  },

  onToggleWeekday(e: any) {
    if (this.data.saving) {
      return
    }
    const value = Number(e.currentTarget.dataset.value)
    if (!Number.isInteger(value) || value < 0 || value > 6) {
      return
    }
    const weekdays = this.data.weekdays.map(day =>
      day.value === value ? { ...day, closed: !day.closed } : day
    )
    this.setData({ weekdays })
  },

  async onSave() {
    if (this.data.saving) {
      return
    }
    if (!this._loaded) {
      wx.showToast({ title: '设置还没加载好，点重试', icon: 'none' })
      return
    }
    const noticeFrom = /^\d{4}-\d{2}-\d{2}$/.test(this.data.noticeFrom)
      ? this.data.noticeFrom
      : ''
    const noticeUntil = /^\d{4}-\d{2}-\d{2}$/.test(this.data.noticeUntil)
      ? this.data.noticeUntil
      : ''
    if (noticeFrom && noticeUntil && noticeFrom > noticeUntil) {
      wx.showToast({ title: '公告开始日期不能晚于截止日期', icon: 'none' })
      return
    }
    const lowStockThreshold = parseBusinessNumber(
      this.data.lowStockThreshold,
      0,
      99,
      3
    )
    if (!lowStockThreshold.ok) {
      wx.showToast({ title: '低库存阈值请填 0 到 99 的整数', icon: 'none' })
      return
    }
    const dailyGoal = parseBusinessNumber(this.data.dailyGoal, 0, 99999, 0)
    if (!dailyGoal.ok) {
      wx.showToast({ title: '今日营收目标请填 0 到 99999 的整数', icon: 'none' })
      return
    }
    const monthlyGoal = parseBusinessNumber(
      this.data.monthlyGoal,
      0,
      999999,
      0
    )
    if (!monthlyGoal.ok) {
      wx.showToast({
        title: '本月营收目标请填 0 到 999999 的整数',
        icon: 'none'
      })
      return
    }
    const business: any = {
      closedNote:
        this.data.closedNote.trim().slice(0, 40) || '今天休息，明天见',
      notice: this.data.notice.trim().slice(0, 60),
      noticeFrom,
      noticeUntil,
      recommendText:
        this.data.recommendText.trim().slice(0, 12) || '今日推荐',
      lowStockThreshold: lowStockThreshold.value,
      dailyGoal: dailyGoal.value,
      monthlyGoal: monthlyGoal.value,
      closedDates: mergeClosedDates(
        this._closedDates,
        this.data.dateOptions,
        dateInputString()
      ),
      weeklyClosed: this.data.weekdays
        .filter(day => day.closed)
        .map(day => day.value)
    }
    this.data.mealViews.forEach(view => {
      const deadline = /^\d{2}:\d{2}$/.test(view.deadline)
        ? view.deadline
        : DEFAULT_DEADLINE[view.id]
      business[view.id] = {
        open: view.open,
        deadline
      }
    })
    this.setData({ saving: true })
    try {
      await updateBusiness(business as Business)
      wx.showToast({ title: '已保存', icon: 'none' })
      // 成功返回上一页前保持保存锁，避免 500ms 窗口内重复提交
      backAfter(500)
    } catch (e: any) {
      this.setData({ saving: false })
      wx.showToast({
        title: String((e && e.message) || '保存失败').slice(0, 40),
        icon: 'none'
      })
    }
  }
})
