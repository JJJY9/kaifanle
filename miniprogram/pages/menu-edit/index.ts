import type { MealId, MenuTemplate } from '../../services/types'
import {
  deleteMenu,
  getCategories,
  getDishes,
  getMenuForDate,
  getMenuTemplates,
  saveMenu,
  saveMenuTemplates
} from '../../services/api'
import { MEALS } from '../../utils/constants'
import {
  currentMeal,
  dateInputString
} from '../../utils/format'
import {
  MAX_TEMPLATES_PER_MEAL,
  nextTemplateList,
  sanitizeTemplateList
} from '../../utils/admin-config'
import { backAfter } from '../../utils/nav'

interface DateOption {
  value: string
  label: string
}

const TEMPLATE_KEY = 'kfl_menu_templates_v1'
const TEMPLATE_DIRTY_KEY = 'kfl_menu_templates_dirty_v1'
// 操作菜单最多 6 项，留一项给「清空模板」
const MAX_TEMPLATES = MAX_TEMPLATES_PER_MEAL

function readTemplates(): MenuTemplate[] {
  try {
    const raw = wx.getStorageSync(TEMPLATE_KEY)
    const list = raw ? JSON.parse(raw) : []
    return sanitizeTemplateList(list)
  } catch (e) {
    return []
  }
}

function writeTemplates(list: MenuTemplate[]) {
  try {
    wx.setStorageSync(TEMPLATE_KEY, JSON.stringify(list))
  } catch (e) {
    // 存储失败不影响当前排菜单
  }
}

function markTemplatesDirty() {
  try {
    wx.setStorageSync(TEMPLATE_DIRTY_KEY, 1)
  } catch (e) {
    // 忽略存储失败
  }
}

function clearTemplatesDirty() {
  try {
    wx.removeStorageSync(TEMPLATE_DIRTY_KEY)
  } catch (e) {
    // 忽略存储失败
  }
}

function templatesDirty(): boolean {
  try {
    return Boolean(wx.getStorageSync(TEMPLATE_DIRTY_KEY))
  } catch (e) {
    return false
  }
}

function buildDates(): DateOption[] {
  const dates: DateOption[] = []
  for (let i = 0; i <= 7; i++) {
    const date = new Date()
    date.setDate(date.getDate() + i)
    let label = ''
    if (i === 0) {
      label = '今天'
    } else if (i === 1) {
      label = '明天'
    } else if (i === 2) {
      label = '后天'
    } else {
      label = `${date.getMonth() + 1}月${date.getDate()}日`
    }
    dates.push({ value: dateInputString(date), label })
  }
  return dates
}

Page({
  data: {
    dates: [] as DateOption[],
    selectedDate: '',
    meals: MEALS,
    meal: 'lunch' as MealId,
    dishes: [] as any[],
    selectedMap: {} as Record<string, boolean>,
    open: true,
    loading: true,
    loadFailed: false,
    saving: false,
    templates: [] as MenuTemplate[]
  },

  onLoad() {
    const dates = buildDates()
    this.setData({
      dates,
      selectedDate: dates[0].value,
      meal: currentMeal()
    })
    this.refreshTemplates()
    this.load()
    this.syncTemplates()
  },

  // 停留跨零点后日期列表要重建：昨天那一项不再可选，标签（今天/明天）也要跟着变
  onShow() {
    this.syncDates()
  },

  syncDates() {
    const today = dateInputString(new Date())
    const first = this.data.dates.length ? this.data.dates[0].value : ''
    if (first === today) {
      return
    }
    const dates = buildDates()
    const values = dates.map(item => item.value)
    if (values.indexOf(this.data.selectedDate) === -1) {
      this.setData({ dates, selectedDate: today })
      this.load()
    } else {
      this.setData({ dates })
    }
  },

  // 每次本地改模板（含清空）自增，用来识别同步/推送期间是否有更新的本地改动
  _tplRev: 0,
  _tplPushing: false,

  async syncTemplates() {
    const rev = this._tplRev
    try {
      const local = readTemplates()
      // 本地刚改过（包括清空）时以本地为准，避免被旧云端数据冲掉
      if (templatesDirty()) {
        this.pushTemplates()
        return
      }
      const server = sanitizeTemplateList(await getMenuTemplates())
      // 拉取期间本地又改过模板，旧的云端结果不能覆盖新改动
      if (this._tplRev !== rev || templatesDirty()) {
        return
      }
      if (server.length) {
        writeTemplates(server)
        this.refreshTemplates()
      } else if (local.length) {
        this.pushTemplates()
      }
    } catch (e) {
      // 云端模板不可用时继续用本地模板
    }
  },

  pushTemplates() {
    this._tplRev++
    markTemplatesDirty()
    // 上一次推送还在路上时不能再并发推一次：两次请求到达服务端顺序不保证，
    // 旧列表后到会把新模板覆盖掉。等当前推送完成后再用最新列表补推
    if (this._tplPushing) {
      return
    }
    this._tplPushing = true
    const run = async () => {
      try {
        while (true) {
          const rev = this._tplRev
          await saveMenuTemplates(readTemplates())
          if (this._tplRev === rev) {
            clearTemplatesDirty()
            break
          }
        }
      } catch (e) {
        // 离线时保留脏标记和本地模板，下次保存/进入再同步
      }
      this._tplPushing = false
    }
    run()
  },

  _loadSeq: 0,
  _loadedKey: '',

  async load() {
    const seq = ++this._loadSeq
    const date = this.data.selectedDate
    const meal = this.data.meal
    this.setData({ loading: true, loadFailed: false })
    try {
      const [categories, dishes, menu] = await Promise.all([
        getCategories(),
        getDishes(),
        getMenuForDate(date, meal)
      ])
      if (seq !== this._loadSeq) {
        return
      }
      const categoryMap: Record<string, string> = {}
      categories.forEach(category => {
        categoryMap[category.id] = category.name
      })
      const eligible = dishes.filter(
        dish =>
          dish.status !== 'off' &&
          Array.isArray(dish.meals) &&
          dish.meals.indexOf(meal) > -1
      )
      const selectedMap: Record<string, boolean> = {}
      if (menu.exists) {
        menu.dishIds.forEach(id => {
          selectedMap[id] = true
        })
      } else {
        eligible.forEach(dish => {
          selectedMap[dish.id] = true
        })
      }
      const views = eligible.map(dish => ({
        ...dish,
        categoryName: categoryMap[dish.categoryId] || '',
        checked: Boolean(selectedMap[dish.id])
      }))
      this._loadedKey = date + '_' + meal
      this.setData({
        dishes: views,
        selectedMap,
        open: menu.exists ? menu.open !== false : true,
        loading: false,
        loadFailed: false
      })
    } catch (e: any) {
      if (seq !== this._loadSeq) {
        return
      }
      // 加载失败时不能保留上一次日期/餐次的勾选，否则会把 A 的菜单存进 B
      this._loadedKey = ''
      this.setData({
        loading: false,
        loadFailed: true,
        dishes: [],
        selectedMap: {},
        open: true
      })
      wx.showToast({
        title: String((e && e.message) || '加载失败').slice(0, 40),
        icon: 'none'
      })
    }
  },

  ensureLoaded(): boolean {
    const key = this.data.selectedDate + '_' + this.data.meal
    if (this.data.loadFailed || this._loadedKey !== key) {
      wx.showToast({ title: '菜单还没加载好，点重试', icon: 'none' })
      return false
    }
    return true
  },

  onRetryLoad() {
    if (this.data.saving) {
      return
    }
    this.load()
  },

  onSelectDate(e: any) {
    if (this.data.saving) {
      return
    }
    const value =
      e && e.currentTarget && e.currentTarget.dataset
        ? e.currentTarget.dataset.value
        : ''
    if (typeof value !== 'string' || !value) {
      return
    }
    if (!this.data.dates.some(item => item.value === value)) {
      return
    }
    if (value === this.data.selectedDate) {
      return
    }
    this.setData({ selectedDate: value })
    this.load()
  },

  onSelectMeal(e: any) {
    if (this.data.saving) {
      return
    }
    const meal =
      e && e.currentTarget && e.currentTarget.dataset
        ? e.currentTarget.dataset.meal
        : ''
    if (!MEALS.some(item => item.id === meal)) {
      return
    }
    if (meal === this.data.meal) {
      return
    }
    this.setData({ meal }, () => this.refreshTemplates())
    this.load()
  },

  refreshTemplates() {
    const templates = readTemplates()
      .filter(template => template.meal === this.data.meal)
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, MAX_TEMPLATES)
    this.setData({ templates })
  },

  mealLabel(): string {
    const meal = MEALS.find(item => item.id === this.data.meal)
    return meal ? meal.name : '这一餐'
  },

  selectedDishIds(): string[] {
    return this.data.dishes
      .filter(dish => this.data.selectedMap[dish.id])
      .map(dish => dish.id)
  },

  async onSaveTemplate() {
    if (this.data.saving || !this.ensureLoaded()) {
      return
    }
    const dishIds = this.selectedDishIds()
    if (!dishIds.length) {
      wx.showToast({ title: '先选几道菜再存模板', icon: 'none' })
      return
    }
    const mealLabel = this.mealLabel()
    const meal = this.data.meal
    let res: any
    try {
      res = await wx.showModal({
        title: '存为菜单模板',
        editable: true,
        placeholderText: '给模板起个名字',
        content: `${mealLabel}模板`,
        confirmText: '保存',
        cancelText: '算了'
      })
    } catch (e) {
      return
    }
    if (!res || !res.confirm) {
      return
    }
    const name =
      String(res.content || '')
        .trim()
        .slice(0, 12) || `${mealLabel}模板`
    const all = readTemplates()
    const same = all.find(
      template => template.meal === meal && template.name === name
    )
    writeTemplates(
      nextTemplateList(all, {
        name,
        meal,
        dishIds,
        now: Date.now(),
        max: MAX_TEMPLATES
      })
    )
    this.refreshTemplates()
    this.pushTemplates()
    wx.showToast({
      title: same ? '模板已更新' : '模板已保存',
      icon: 'none'
    })
  },

  async onApplyTemplate() {
    if (this.data.saving || !this.ensureLoaded()) {
      return
    }
    const templates = this.data.templates
    if (!templates.length) {
      wx.showToast({ title: '还没有模板，先存一个', icon: 'none' })
      return
    }
    const mealLabel = this.mealLabel()
    const meal = this.data.meal
    const itemList = templates.map(
      template => `${template.name} · ${template.dishIds.length} 道`
    )
    itemList.push('清空本餐模板')
    let index = -1
    try {
      const res: any = await wx.showActionSheet({ itemList })
      index = Number(res.tapIndex)
    } catch (e) {
      // 用户取消选择
      return
    }
    if (!Number.isInteger(index) || index < 0 || index > templates.length) {
      return
    }
    if (index === templates.length) {
      let confirm: any
      try {
        confirm = await wx.showModal({
          title: '清空本餐模板？',
          content: `会删除${mealLabel}的 ${templates.length} 个菜单模板，已排好的菜单不受影响。`,
          confirmText: '清空',
          cancelText: '算了'
        })
      } catch (e) {
        return
      }
      if (!confirm || !confirm.confirm) {
        return
      }
      writeTemplates(
        readTemplates().filter(template => template.meal !== meal)
      )
      this.refreshTemplates()
      this.pushTemplates()
      wx.showToast({ title: '模板已清空', icon: 'none' })
      return
    }
    const template = templates[index]
    const available: Record<string, boolean> = {}
    this.data.dishes.forEach(dish => {
      available[dish.id] = true
    })
    const selectedMap: Record<string, boolean> = {}
    let missing = 0
    template.dishIds.forEach(id => {
      if (available[id]) {
        selectedMap[id] = true
      } else {
        missing++
      }
    })
    const dishes = this.data.dishes.map(dish => ({
      ...dish,
      checked: Boolean(selectedMap[dish.id])
    }))
    this.setData({ dishes, selectedMap })
    wx.showToast({
      title: missing
        ? `已套用，${missing} 道暂不可用`
        : '已套用，记得点保存',
      icon: 'none'
    })
  },

  onToggleDish(e: any) {
    if (this.data.saving) {
      return
    }
    const id = e.currentTarget.dataset.id
    const selectedMap = { ...this.data.selectedMap }
    selectedMap[id] = !selectedMap[id]
    const dishes = this.data.dishes.map(dish => ({
      ...dish,
      checked: Boolean(selectedMap[dish.id])
    }))
    this.setData({ selectedMap, dishes })
  },

  onToggleOpen(e: any) {
    if (this.data.saving) {
      return
    }
    this.setData({ open: Boolean(e.detail.value) })
  },

  async onSave() {
    if (this.data.saving || !this.ensureLoaded()) {
      return
    }
    const dishIds = this.data.dishes
      .filter(dish => this.data.selectedMap[dish.id])
      .map(dish => dish.id)
    this.setData({ saving: true })
    try {
      await saveMenu({
        date: this.data.selectedDate,
        meal: this.data.meal,
        dishIds,
        open: this.data.open
      })
    } catch (e: any) {
      // 成功后保持 saving 直到返回上一页，避免 500ms 窗口内连点重复保存
      this.setData({ saving: false })
      wx.showToast({
        title: String((e && e.message) || '保存失败').slice(0, 40),
        icon: 'none'
      })
      return
    }
    wx.showToast({ title: '菜单已保存', icon: 'none' })
    backAfter(500)
  },

  async onCopyToComing() {
    if (this.data.saving || !this.ensureLoaded()) {
      return
    }
    const dishIds = this.data.dishes
      .filter(dish => this.data.selectedMap[dish.id])
      .map(dish => dish.id)
    if (!dishIds.length) {
      wx.showToast({ title: '先选几道菜再复制', icon: 'none' })
      return
    }
    // 弹窗和 7 次保存之间用户可能切换餐次，先把这次要复制的目标固定下来
    const meal = this.data.meal
    const open = this.data.open
    const mealName =
      meal === 'breakfast' ? '早餐' : meal === 'lunch' ? '午餐' : '晚餐'
    const targets = this.data.dates.slice(1, 8)
    let res: any
    try {
      res = await wx.showModal({
        title: '复制到未来 7 天？',
        content: `把这 ${dishIds.length} 道菜复制到未来 7 天（明天起）的${mealName}，会覆盖那几天已有的安排。`,
        confirmText: '复制',
        cancelText: '算了'
      })
    } catch (e) {
      return
    }
    if (!res || !res.confirm) {
      return
    }
    this.setData({ saving: true })
    let done = 0
    try {
      for (const target of targets) {
        await saveMenu({
          date: target.value,
          meal,
          dishIds,
          open
        })
        done++
      }
    } catch (e: any) {
      this.setData({ saving: false })
      wx.showToast({
        title: `第 ${done + 1} 天复制失败：${String(
          (e && e.message) || '请重试'
        ).slice(0, 20)}`,
        icon: 'none'
      })
      return
    }
    wx.showToast({ title: `已复制到 ${done} 天`, icon: 'none' })
    backAfter(600)
  },

  async onReset() {
    if (this.data.saving || !this.ensureLoaded()) {
      return
    }
    const date = this.data.selectedDate
    const meal = this.data.meal
    let res: any
    try {
      res = await wx.showModal({
        title: '恢复默认菜单？',
        content: '会删除这一天的菜单，首页恢复显示所有适合这一餐的菜品。',
        confirmText: '恢复',
        cancelText: '算了'
      })
    } catch (e) {
      return
    }
    if (!res || !res.confirm) {
      return
    }
    this.setData({ saving: true })
    try {
      await deleteMenu(date, meal)
    } catch (e: any) {
      this.setData({ saving: false })
      wx.showToast({
        title: String((e && e.message) || '操作失败').slice(0, 40),
        icon: 'none'
      })
      return
    }
    wx.showToast({ title: '已恢复默认', icon: 'none' })
    backAfter(500)
  }
})
