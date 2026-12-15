import type { MealId } from '../../services/types'
import {
  createOrder,
  getBusiness,
  getDishes,
  getKitchenStatus,
  getMenuForDate,
  getMyProfile
} from '../../services/api'
import { cart } from '../../store/cart'
import { recordEaten } from '../../store/eaten'
import { MEALS } from '../../utils/constants'
import {
  currentMeal,
  dateInputString,
  dateLabel,
  roundMoney
} from '../../utils/format'
import { dishEmoji } from '../../utils/dish-emoji'
import { MAX_LINE_QTY, MAX_ORDER_LINES, resolveExpectedTime } from '../../utils/order-rules'
import { TEMPLATE_ORDER_STATUS } from '../../config'

const TIME_OPTIONS: Record<MealId, string[]> = {
  breakfast: ['尽快', '07:30', '08:00', '08:30'],
  lunch: ['尽快', '11:30', '12:00', '12:30'],
  dinner: ['尽快', '17:30', '18:00', '18:30']
}

const MODES = ['在家吃', '送过来', '自取']
const NOTE_PRESETS = ['少放辣', '多加点饭', '不要香菜', '早点送']
const CHECKOUT_PREFS_KEY = 'kfl_checkout_prefs_v1'

function readCheckoutPrefs(): {
  mode: string
  times: Record<string, string>
} {
  try {
    const raw = wx.getStorageSync(CHECKOUT_PREFS_KEY)
    const data = raw ? JSON.parse(raw) : null
    return {
      mode: data && typeof data.mode === 'string' ? data.mode : '',
      times:
        data && data.times && typeof data.times === 'object'
          ? data.times
          : {}
    }
  } catch (e) {
    return { mode: '', times: {} }
  }
}

function saveCheckoutPrefs(mode: string, meal: MealId, time: string) {
  try {
    const prefs = readCheckoutPrefs()
    prefs.mode = mode
    prefs.times[meal] = time
    wx.setStorageSync(CHECKOUT_PREFS_KEY, JSON.stringify(prefs))
  } catch (e) {
    // 忽略存储失败
  }
}

function preferredTimeIndex(
  meal: MealId,
  date: string,
  today: string
): number {
  const options = TIME_OPTIONS[meal] || TIME_OPTIONS.lunch
  const saved = (readCheckoutPrefs().times || {})[meal] || ''
  const index = options.indexOf(saved)
  if (index <= 0) {
    return 0
  }
  if (date === today) {
    const now = new Date()
    const nowMinutes = now.getHours() * 60 + now.getMinutes()
    const [hour, minute] = saved.split(':').map(Number)
    if (
      !Number.isFinite(hour) ||
      !Number.isFinite(minute) ||
      nowMinutes >= hour * 60 + minute
    ) {
      return 0
    }
  }
  return index
}

const NOTE_PRESETS_KEY = 'kfl_note_presets_v1'
const NOTE_PRESETS_MAX = 6

function readCustomNotePresets(): string[] {
  try {
    const raw = wx.getStorageSync(NOTE_PRESETS_KEY)
    const list = raw ? JSON.parse(raw) : []
    return Array.isArray(list)
      ? list
          .filter(item => typeof item === 'string')
          .map(item => item.trim())
          .filter((item: string) => item && NOTE_PRESETS.indexOf(item) === -1)
          .slice(0, NOTE_PRESETS_MAX)
      : []
  } catch (e) {
    return []
  }
}

function writeCustomNotePresets(list: string[]) {
  try {
    wx.setStorageSync(NOTE_PRESETS_KEY, JSON.stringify(list))
  } catch (e) {
    // 忽略存储失败
  }
}

function buildLines(meal?: MealId, date?: string): any[] {
  return cart
    .getLines()
    .filter(
      line =>
        (!meal || line.meal === meal) && (!date || line.date === date)
    )
    .map(line => ({
      ...line,
      char: dishEmoji(line.name),
      specText: line.specs.join(' / '),
      lineTotal: roundMoney(line.price * line.qty)
    }))
}

function totalOf(lines: any[]): number {
  return roundMoney(lines.reduce((sum, line) => sum + line.lineTotal, 0))
}

Page({
  data: {
    lines: [] as any[],
    total: 0,
    meal: 'lunch' as MealId,
    meals: MEALS,
    timeOptions: TIME_OPTIONS.lunch,
    timeIndex: 0,
    modes: MODES,
    modeIndex: 0,
    note: '',
    notePresets: NOTE_PRESETS,
    address: '',
    profileDislikes: [] as string[],
    scheduledDate: '',
    todayDate: '',
    maxDate: '',
    dateDisplay: '今天',
    closed: false,
    closedText: '',
    slotChecking: false,
    slotInvalidCount: 0,
    slotError: '',
    kitchenHint: '',
    submitting: false
  },

  _closedSeq: 0,
  _slotSeq: 0,
  _slotInvalid: {} as Record<string, string>,
  _dislikeMap: {} as Record<string, string>,
  _dishMap: {} as Record<string, any>,
  _requestId: '',

  newRequestId() {
    this._requestId =
      'r' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8)
  },

  onLoad(options: any) {
    if (!cart.getLines().length) {
      wx.navigateBack({ delta: 1 })
      return
    }
    const requestedMeal = String(options.meal || '')
    const meal: MealId = MEALS.some(item => item.id === requestedMeal)
      ? (requestedMeal as MealId)
      : currentMeal()
    const todayDate = dateInputString()
    const max = new Date()
    max.setDate(max.getDate() + 7)
    const maxDate = dateInputString(max)
    const requestedDate = String(options.date || '')
    const scheduledDate =
      requestedDate && requestedDate >= todayDate && requestedDate <= maxDate
        ? requestedDate
        : todayDate
    const lines = buildLines(meal, scheduledDate)
    const savedModeIndex = MODES.indexOf(readCheckoutPrefs().mode)
    this.setData({
      lines,
      total: totalOf(lines),
      meal,
      timeOptions: TIME_OPTIONS[meal] || TIME_OPTIONS.lunch,
      timeIndex: preferredTimeIndex(meal, scheduledDate, todayDate),
      modeIndex: savedModeIndex > -1 ? savedModeIndex : 0,
      notePresets: NOTE_PRESETS.concat(readCustomNotePresets()),
      scheduledDate,
      todayDate,
      maxDate,
      dateDisplay: dateLabel(scheduledDate, todayDate)
    })
    this.checkClosed(meal)
    this.checkSlot(meal, scheduledDate)
    this.loadKitchenHint()
    this.loadProfile()
    this.newRequestId()
  },

  onShow() {
    this.syncTodayRollover()
  },

  // 页面跨零点停留后，今天的日期和可预订范围会变，需要重算并夹取已选日期
  syncTodayRollover() {
    const today = dateInputString()
    if (!this.data.scheduledDate || today === this.data.todayDate) {
      return
    }
    const max = new Date()
    max.setDate(max.getDate() + 7)
    const maxDate = dateInputString(max)
    const stale = this.data.scheduledDate < today
    if (!stale && this.data.scheduledDate <= maxDate) {
      this.setData({ todayDate: today, maxDate })
      return
    }
    const scheduledDate = stale ? today : maxDate
    this.newRequestId()
    this._slotInvalid = {}
    const lines = buildLines(this.data.meal, scheduledDate)
    this.setData(
      {
        todayDate: today,
        maxDate,
        scheduledDate,
        dateDisplay: dateLabel(scheduledDate, today),
        timeIndex: preferredTimeIndex(this.data.meal, scheduledDate, today),
        lines,
        total: totalOf(lines),
        slotInvalidCount: 0,
        slotError: ''
      },
      () => {
        this.checkClosed(this.data.meal)
        this.checkSlot(this.data.meal, scheduledDate)
        this.loadKitchenHint()
      }
    )
  },

  async loadKitchenHint() {
    if (this.data.scheduledDate !== this.data.todayDate) {
      this.setData({ kitchenHint: '' })
      return
    }
    try {
      const status = await getKitchenStatus()
      if (this.data.scheduledDate !== this.data.todayDate) {
        return
      }
      const ahead = Math.max(0, Number(status.active || 0))
      const items = (this.data.lines || []).reduce(
        (sum, line) => sum + Number(line.qty || 0),
        0
      )
      this.setData({
        kitchenHint:
          ahead > 0
            ? `厨房前面还有 ${ahead} 单，预计 ${Math.max(
                10,
                10 + ahead * 8 + items * 2
              )} 分钟左右出锅`
            : '厨房现在空闲，下单后马上开火'
      })
    } catch (e) {
      this.setData({ kitchenHint: '' })
    }
  },

  applySlot(meal: MealId, date: string): any[] {
    return buildLines(meal, date).map(line => ({
      ...line,
      invalid: Boolean(this._slotInvalid[line.key]),
      invalidText: this._slotInvalid[line.key] || '',
      dislikeText: this._dislikeMap[line.key] || ''
    }))
  },

  applyDislikes() {
    const dislikes = this.data.profileDislikes || []
    const map: Record<string, string> = {}
    if (dislikes.length) {
      ;(this.data.lines || []).forEach((line: any) => {
        const dish = this._dishMap[line.dishId]
        if (!dish) {
          return
        }
        const text = [
          dish.name,
          dish.desc,
          (dish.ingredients || []).join(' '),
          (dish.allergens || []).join(' ')
        ]
          .filter(Boolean)
          .join(' ')
        const hit = dislikes.find(
          (item: string) => item && text.indexOf(item) > -1
        )
        if (hit) {
          map[line.key] = `可能含忌口：${hit}`
        }
      })
    }
    this._dislikeMap = map
    const lines = this.applySlot(this.data.meal, this.data.scheduledDate)
    this.setData({
      lines,
      total: totalOf(lines),
      slotInvalidCount: lines.filter(line => line.invalid).length
    })
  },

  async checkSlot(meal: MealId, date: string) {
    const seq = ++this._slotSeq
    let lines = buildLines(meal, date)
    if (!lines.length) {
      this._slotInvalid = {}
      this.setData({
        lines: [],
        total: 0,
        slotChecking: false,
        slotInvalidCount: 0,
        slotError: ''
      })
      return
    }
    this.setData({ slotChecking: true })
    try {
      const [dishes, menu] = await Promise.all([
        getDishes(),
        getMenuForDate(date, meal)
      ])
      if (
        seq !== this._slotSeq ||
        meal !== this.data.meal ||
        date !== this.data.scheduledDate
      ) {
        return
      }
      const dishMap: Record<string, any> = {}
      dishes.forEach(dish => {
        dishMap[dish.id] = dish
      })
      this._dishMap = dishMap
      // 菜品改价后同步购物车单价，避免结算显示价和服务端实收不一致
      lines.forEach(line => {
        const dish = dishMap[line.dishId]
        if (!dish) {
          return
        }
        const addonSum = (dish.addons || [])
          .filter((addon: any) => line.specs.indexOf(addon.name) > -1)
          .reduce((sum: number, addon: any) => sum + Number(addon.price || 0), 0)
        cart.updatePrice(line.key, dish.price + addonSum)
      })
      lines = buildLines(meal, date)
      const paused = Boolean(menu.exists && menu.open === false)
      const invalid: Record<string, string> = {}
      lines.forEach(line => {
        const dish = dishMap[line.dishId]
        let reason = ''
        if (paused) {
          reason = '这一餐暂停接单'
        } else if (!dish || dish.status === 'off') {
          reason = '这道菜已经下架'
        } else if (dish.status === 'soldout' || dish.stock === 0) {
          reason = '这一餐卖完了'
        } else if (
          typeof dish.stock === 'number' &&
          dish.stock >= 0 &&
          line.qty > dish.stock
        ) {
          reason = `只剩 ${dish.stock} 份`
        } else if (
          !Array.isArray(dish.meals) ||
          dish.meals.indexOf(meal) === -1
        ) {
          reason = '这一餐不供应'
        } else if (menu.exists && menu.dishIds.indexOf(line.dishId) === -1) {
          reason = '不在这一餐的菜单里'
        }
        if (reason) {
          invalid[line.key] = reason
        }
      })
      this._slotInvalid = invalid
      const decorated = this.applySlot(meal, date)
      this.setData({
        lines: decorated,
        total: totalOf(decorated),
        slotChecking: false,
        slotInvalidCount: decorated.filter(line => line.invalid).length,
        slotError: paused ? '这一餐还没开火，换一餐试试' : ''
      })
      this.applyDislikes()
    } catch (e) {
      if (
        seq !== this._slotSeq ||
        meal !== this.data.meal ||
        date !== this.data.scheduledDate
      ) {
        return
      }
      // 校验失败不拦下单，服务端会做最终校验
      this._slotInvalid = {}
      const decorated = this.applySlot(meal, date)
      this.setData({
        lines: decorated,
        total: totalOf(decorated),
        slotChecking: false,
        slotInvalidCount: 0,
        slotError: ''
      })
    }
  },

  async loadProfile() {
    try {
      const profile = await getMyProfile()
      this.setData(
        {
          address: profile.address || this.data.address,
          profileDislikes: Array.isArray(profile.dislikes)
            ? profile.dislikes
            : []
        },
        () => this.applyDislikes()
      )
    } catch (e) {
      // 没有档案时手填即可
    }
  },

  async checkClosed(meal: MealId) {
    const seq = ++this._closedSeq
    try {
      const business = await getBusiness()
      if (seq !== this._closedSeq || meal !== this.data.meal) {
        return
      }
      const setting = business[meal]
      if (!setting) {
        this.setData({ closed: false, closedText: '' })
        return
      }
      const now = new Date()
      const nowMinutes = now.getHours() * 60 + now.getMinutes()
      const [deadlineHour, deadlineMinute] = setting.deadline
        .split(':')
        .map(Number)
      const isToday = this.data.scheduledDate === this.data.todayDate
      const pastDeadline =
        isToday && nowMinutes > deadlineHour * 60 + deadlineMinute
      const isClosedDate =
        Array.isArray(business.closedDates) &&
        business.closedDates.indexOf(this.data.scheduledDate) > -1
      const weekday = new Date(
        this.data.scheduledDate + 'T00:00:00'
      ).getDay()
      const isWeeklyClosed =
        Array.isArray(business.weeklyClosed) &&
        business.weeklyClosed.indexOf(weekday) > -1
      const closed =
        !setting.open || pastDeadline || isClosedDate || isWeeklyClosed
      this.setData({
        closed,
        closedText: closed
          ? isClosedDate
            ? '这一天休息，换个日子吧'
            : isWeeklyClosed
            ? '这一天固定休息，换个日子吧'
            : !setting.open
            ? business.closedNote || '今天休息，明天见'
            : '这一餐已经截单啦，下次早点来'
          : ''
      })
    } catch (e) {
      // 营业信息获取失败时由服务端兜底校验
    }
  },

  onMealChange(e: any) {
    if (this.data.submitting) {
      return
    }
    const meal = e.currentTarget.dataset.meal as MealId
    if (
      meal === this.data.meal ||
      !MEALS.some(item => item.id === meal)
    ) {
      return
    }
    this._slotInvalid = {}
    const lines = buildLines(meal, this.data.scheduledDate)
    this.newRequestId()
    this.setData(
      {
        meal,
        timeOptions: TIME_OPTIONS[meal],
        timeIndex: preferredTimeIndex(
          meal,
          this.data.scheduledDate,
          this.data.todayDate
        ),
        lines,
        total: totalOf(lines),
        slotInvalidCount: 0,
        slotError: ''
      },
      () => {
        this.checkClosed(meal)
        this.checkSlot(meal, this.data.scheduledDate)
        this.loadKitchenHint()
      }
    )
  },

  onTimeSelect(e: any) {
    this.setData({ timeIndex: Number(e.currentTarget.dataset.index) })
  },

  onModeSelect(e: any) {
    this.setData({ modeIndex: Number(e.currentTarget.dataset.index) })
  },

  onDateChange(e: any) {
    if (this.data.submitting) {
      return
    }
    const date = String((e && e.detail && e.detail.value) || '')
    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
      date < this.data.todayDate ||
      date > this.data.maxDate ||
      date === this.data.scheduledDate
    ) {
      return
    }
    this.newRequestId()
    this._slotInvalid = {}
    const lines = buildLines(this.data.meal, date)
    this.setData(
      {
        scheduledDate: date,
        dateDisplay: dateLabel(date, this.data.todayDate),
        timeIndex: preferredTimeIndex(
          this.data.meal,
          date,
          this.data.todayDate
        ),
        lines,
        total: totalOf(lines),
        slotInvalidCount: 0,
        slotError: ''
      },
      () => {
        this.checkClosed(this.data.meal)
        this.checkSlot(this.data.meal, date)
        this.loadKitchenHint()
      }
    )
  },

  onNote(e: any) {
    this.setData({ note: e.detail.value })
  },

  onNotePreset(e: any) {
    const phrase = String(e.currentTarget.dataset.phrase || '')
    const note = this.data.note.trim()
    if (!phrase || note.indexOf(phrase) > -1) {
      return
    }
    const next = (note ? note + '，' + phrase : phrase).slice(0, 100)
    this.setData({ note: next })
  },

  async onAddNotePreset() {
    const res: any = await wx.showModal({
      title: '自定义快捷短语',
      editable: true,
      placeholderText: '例如：少油少盐',
      confirmText: '保存',
      cancelText: '算了'
    })
    if (!res.confirm) {
      return
    }
    const phrase = String(res.content || '')
      .trim()
      .slice(0, 12)
    if (!phrase) {
      wx.showToast({ title: '写点什么吧', icon: 'none' })
      return
    }
    const custom = readCustomNotePresets()
    if (NOTE_PRESETS.indexOf(phrase) > -1 || custom.indexOf(phrase) > -1) {
      wx.showToast({ title: '已有这条短语', icon: 'none' })
      return
    }
    if (custom.length >= NOTE_PRESETS_MAX) {
      wx.showToast({
        title: `最多 ${NOTE_PRESETS_MAX} 条自定义`,
        icon: 'none'
      })
      return
    }
    custom.push(phrase)
    writeCustomNotePresets(custom)
    this.setData({ notePresets: NOTE_PRESETS.concat(custom) })
    wx.showToast({ title: '已添加', icon: 'none' })
  },

  async onRemoveNotePreset(e: any) {
    const phrase = String(e.currentTarget.dataset.phrase || '')
    const custom = readCustomNotePresets()
    if (custom.indexOf(phrase) === -1) {
      return
    }
    const res: any = await wx.showModal({
      title: '删除这条短语？',
      content: phrase,
      confirmText: '删除',
      cancelText: '算了'
    })
    if (!res.confirm) {
      return
    }
    writeCustomNotePresets(custom.filter(item => item !== phrase))
    this.setData({
      notePresets: NOTE_PRESETS.concat(readCustomNotePresets())
    })
  },

  onAddress(e: any) {
    this.setData({ address: e.detail.value })
  },

  onRemove(e: any) {
    if (this.data.submitting) {
      return
    }
    this.newRequestId()
    const key = e.currentTarget.dataset.key
    cart.remove(key)
    if (!cart.getLines().length) {
      wx.navigateBack({ delta: 1 })
      return
    }
    const lines = this.applySlot(this.data.meal, this.data.scheduledDate)
    this.setData({
      lines,
      total: totalOf(lines),
      slotInvalidCount: lines.filter(line => line.invalid).length
    })
  },

  onChangeQty(e: any) {
    if (this.data.submitting) {
      return
    }
    const key = e.currentTarget.dataset.key
    const delta = Number(e.currentTarget.dataset.delta)
    const line = (this.data.lines || []).find((item: any) => item.key === key)
    if (line && delta > 0 && Number(line.qty) >= MAX_LINE_QTY) {
      wx.showToast({
        title: `单道菜最多 ${MAX_LINE_QTY} 份`,
        icon: 'none'
      })
      return
    }
    this.newRequestId()
    cart.changeQty(key, delta)
    if (!cart.getLines().length) {
      wx.navigateBack({ delta: 1 })
      return
    }
    const lines = this.applySlot(this.data.meal, this.data.scheduledDate)
    this.setData({
      lines,
      total: totalOf(lines),
      slotInvalidCount: lines.filter(line => line.invalid).length
    })
  },

  async onClearCart() {
    if (this.data.submitting) {
      return
    }
    const res: any = await wx.showModal({
      title: '清空这一餐？',
      content: '这一餐已选的菜品都会被移除，其他餐次不受影响。',
      confirmText: '清空',
      cancelText: '算了'
    })
    if (!res.confirm) {
      return
    }
    cart.clearSlot(this.data.meal, this.data.scheduledDate)
    wx.navigateBack({ delta: 1 })
  },

  async onSubmit() {
    if (this.data.submitting || !this.data.lines.length) {
      return
    }
    // 跨零点后原定「今天」已经变成昨天：先切到今天并让用户确认，避免拿旧日期硬提交
    const todayNow = dateInputString()
    if (this.data.scheduledDate < todayNow) {
      this.syncTodayRollover()
      wx.showToast({ title: '日期变了，确认后再提交', icon: 'none' })
      return
    }
    if (todayNow !== this.data.todayDate) {
      this.syncTodayRollover()
    }
    if (this.data.slotChecking) {
      wx.showToast({ title: '正在确认这一餐的供应', icon: 'none' })
      return
    }
    if (this.data.slotInvalidCount) {
      wx.showToast({ title: '先把不供应的菜移掉', icon: 'none' })
      return
    }
    if (this.data.lines.length > MAX_ORDER_LINES) {
      wx.showToast({
        title: `一次最多点 ${MAX_ORDER_LINES} 道菜，先减掉几道`,
        icon: 'none'
      })
      return
    }
    if (this.data.closed) {
      wx.showToast({
        title: this.data.closedText || '这一餐休息中',
        icon: 'none'
      })
      return
    }
    const dislikeWarnings = (this.data.lines || [])
      .map((line: any) => line.dislikeText)
      .filter(Boolean)
    if (dislikeWarnings.length) {
      const res: any = await wx.showModal({
        title: '注意忌口',
        content: `${dislikeWarnings[0]}，仍要下单吗？`,
        confirmText: '继续下单',
        cancelText: '再看看'
      })
      if (!res.confirm) {
        return
      }
    }
    const mode = MODES[this.data.modeIndex]
    if (mode === '送过来' && !this.data.address.trim()) {
      wx.showToast({ title: '写一下送到哪里', icon: 'none' })
      return
    }
    // 提交期间用户仍可能点餐次/日期，先把这次要下的单固定下来
    const meal = this.data.meal
    const lines = this.data.lines
    const total = this.data.total
    const scheduledDate = this.data.scheduledDate
    const now = new Date()
    const expectedTime = resolveExpectedTime(
      scheduledDate,
      this.data.todayDate,
      this.data.timeOptions[this.data.timeIndex] || '尽快',
      now.getHours() * 60 + now.getMinutes()
    )
    const note = this.data.note.trim()
    const address = this.data.address.trim()
    const requestId = this._requestId
    this.setData({ submitting: true })

    // 一次性订阅：授权后，出锅时会给顾客发一条提醒。
    // 必须紧贴用户点击调用；拒绝授权也继续下单。
    if (TEMPLATE_ORDER_STATUS) {
      try {
        await wx.requestSubscribeMessage({
          tmplIds: [TEMPLATE_ORDER_STATUS]
        })
      } catch (e) {
        // 用户拒绝或当前环境不支持订阅，忽略即可
      }
    }

    try {
      const order = await createOrder({
        items: lines.map((line: any) => ({
          dishId: line.dishId,
          name: line.name,
          price: line.price,
          qty: line.qty,
          specs: line.specs,
          note: line.note
        })),
        amount: total,
        meal,
        expectedTime,
        mode,
        note,
        address,
        scheduledDate,
        requestId
      })
      cart.clearSlot(meal, scheduledDate)
      // 按餐期日期记「吃过」，预订单不会提前显示今天吃过
      const eatenAt = new Date(scheduledDate + 'T00:00:00').getTime()
      recordEaten(
        lines.map((line: any) => line.dishId),
        Number.isFinite(eatenAt) ? eatenAt : Date.now()
      )
      saveCheckoutPrefs(mode, meal, expectedTime)
      wx.redirectTo({ url: `/pages/order-detail/index?id=${order.id}` })
    } catch (e: any) {
      const message =
        (e && (e.message || e.errMsg)) || '下单失败，再试一次'
      wx.showToast({
        title: String(message).slice(0, 40),
        icon: 'none'
      })
      this.setData({ submitting: false })
    }
  }
})
