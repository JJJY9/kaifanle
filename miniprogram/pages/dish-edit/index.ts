import type { Category, MealId } from '../../services/types'
import { getCategories, getDish, getDishSales, getStockLogs, saveDish, deleteDish } from '../../services/api'
import { MEALS } from '../../utils/constants'
import { backAfter } from '../../utils/nav'
import { prepareImageForUpload } from '../../utils/image'
import { USE_CLOUD } from '../../config'
import {
  DISH_COLORS,
  MAX_ADDON_ROWS,
  buildDishPayload,
  buildMarginText,
  buildPriceHistoryView,
  buildSalesView,
  buildStockLogView,
  normalizeAddonRows
} from '../../utils/dish-edit-view'

function asArray(value: any): any[] {
  return Array.isArray(value) ? value : []
}

Page({
  _presetName: '',
  _copyFrom: '',
  _addonSeq: 0,
  _loadSeq: 0,
  data: {
    id: '',
    isEdit: false,
    loading: true,
    loadFailed: false,
    saving: false,
    deleting: false,
    categories: [] as Category[],
    name: '',
    desc: '',
    price: '',
    priceBase: 0,
    cost: '',
    marginText: '',
    stock: '-1',
    stockBase: -1,
    ingredientsText: '',
    allergensText: '',
    categoryId: '',
    meals: MEALS,
    selectedMeals: [] as MealId[],
    mealChecked: {} as Record<string, boolean>,
    tagsText: '',
    spicyText: '',
    addons: [] as Array<{
      key: string
      id: string
      name: string
      price: string
    }>,
    colors: DISH_COLORS,
    colorIndex: 0,
    image: '',
    recipe: '',
    uploading: false,
    statuses: [
      { id: 'on', name: '供应中' },
      { id: 'soldout', name: '售罄' },
      { id: 'off', name: '下架' }
    ],
    status: 'on',
    isRecommended: false,
    salesText: '',
    salesDaily: [] as any[],
    priceHistory: [] as any[],
    stockLogs: [] as any[],
    stockLogsView: [] as any[],
    stockLogsAll: false,
    stockLogsLoading: false
  },

  onLoad(options: any) {
    const id = options.id || ''
    const copyFrom = String(options.copyFrom || '')
    let presetName = ''
    try {
      presetName = options.name
        ? decodeURIComponent(options.name).trim().slice(0, 12)
        : ''
    } catch (e) {
      presetName = String(options.name || '').slice(0, 12)
    }
    this._presetName = presetName
    this._copyFrom = copyFrom
    this.setData({ id, isEdit: Boolean(id), loadFailed: false })
    wx.setNavigationBarTitle({
      title: copyFrom ? '复制菜品' : id ? '编辑菜品' : '新增菜品'
    })
    this.load(copyFrom || id, Boolean(copyFrom))
  },

  async load(id: string, asCopy = false) {
    const seq = (this._loadSeq = (this._loadSeq || 0) + 1)
    try {
      const categories = await getCategories()
      if (this._loadSeq !== seq) {
        return
      }
      this.setData({ categories })

      if (!id) {
        this.setData({
          loading: false,
          loadFailed: false,
          name: this._presetName || '',
          categoryId: categories[0] ? categories[0].id : '',
          selectedMeals: ['lunch', 'dinner'],
          mealChecked: { lunch: true, dinner: true }
        })
        return
      }

      const dish = await getDish(id)
      if (this._loadSeq !== seq) {
        return
      }
      if (!dish) {
        throw new Error('菜品不存在')
      }
      if (!asCopy) {
        getDishSales(dish.name)
          .then(sales => {
            if (this._loadSeq !== seq) {
              return
            }
            this.setData(buildSalesView(sales))
          })
          .catch(() => {})
        getStockLogs(dish.id, 5)
          .then(logs => {
            if (this._loadSeq !== seq) {
              return
            }
            const stockLogs = asArray(logs).map((log, index) =>
              buildStockLogView(log, index)
            )
            this.setData({
              stockLogs,
              stockLogsView: stockLogs.slice(0, 5),
              stockLogsAll: false
            })
          })
          .catch(() => {})
      }
      const colorIndex = DISH_COLORS.indexOf(dish.color)
      const catIds = categories.map(category => category.id)
      // 原分类已删时编辑页不保留失效 ID（保存会报「分类不存在」），复制时改用第一个分类
      const categoryId =
        catIds.indexOf(dish.categoryId) > -1
          ? dish.categoryId
          : asCopy && categories[0]
          ? categories[0].id
          : ''
      const dishMeals: MealId[] = []
      asArray(dish.meals).forEach(meal => {
        if (
          ['breakfast', 'lunch', 'dinner'].indexOf(meal) > -1 &&
          dishMeals.indexOf(meal) === -1
        ) {
          dishMeals.push(meal)
        }
      })
      const mealChecked: Record<string, boolean> = {}
      dishMeals.forEach(meal => {
        mealChecked[meal] = true
      })
      const stockValue =
        typeof dish.stock === 'number' && isFinite(dish.stock)
          ? dish.stock
          : -1
      const priceValue = Number(dish.price)
      const status =
        ['on', 'soldout', 'off'].indexOf(dish.status) > -1 ? dish.status : 'on'
      const rawName = String(dish.name || '')
      this.setData({
        id: asCopy ? '' : this.data.id,
        isEdit: asCopy ? false : this.data.isEdit,
        name: asCopy ? rawName.slice(0, 18) + '副本' : rawName,
        desc: typeof dish.desc === 'string' ? dish.desc : '',
        price: isFinite(priceValue) ? String(priceValue) : '',
        priceBase: isFinite(priceValue) ? priceValue : 0,
        cost:
          typeof dish.cost === 'number' && isFinite(dish.cost)
            ? String(dish.cost)
            : '',
        stock: String(stockValue),
        stockBase: stockValue,
        categoryId,
        selectedMeals: dishMeals,
        mealChecked,
        tagsText: asArray(dish.tags).join('，'),
        spicyText: asArray(dish.spicyLevels).join('，'),
        addons: normalizeAddonRows(dish.addons),
        colorIndex: colorIndex > -1 ? colorIndex : 0,
        image: typeof dish.image === 'string' ? dish.image : '',
        recipe: typeof dish.recipe === 'string' ? dish.recipe : '',
        ingredientsText: asArray(dish.ingredients).join('\n'),
        allergensText: asArray(dish.allergens).join('，'),
        priceHistory: buildPriceHistoryView(dish.priceHistory),
        status,
        isRecommended: Boolean(dish.isRecommended),
        loading: false,
        loadFailed: false
      }, () => this.updateMargin())
    } catch (e: any) {
      if (this._loadSeq !== seq) {
        return
      }
      this.setData({ loading: false, loadFailed: true })
      wx.showToast({
        title: String((e && e.message) || '加载失败').slice(0, 40),
        icon: 'none'
      })
    }
  },

  onRetryLoad() {
    this.setData({ loading: true, loadFailed: false })
    this.load(this._copyFrom || this.data.id, Boolean(this._copyFrom))
  },

  onName(e: any) {
    this.setData({ name: e.detail.value })
  },

  onDesc(e: any) {
    this.setData({ desc: e.detail.value })
  },

  onPrice(e: any) {
    this.setData({ price: e.detail.value }, () => this.updateMargin())
  },

  onCost(e: any) {
    this.setData({ cost: e.detail.value }, () => this.updateMargin())
  },

  updateMargin() {
    this.setData({
      marginText: buildMarginText(this.data.price, this.data.cost)
    })
  },

  onStock(e: any) {
    this.setData({ stock: e.detail.value })
  },

  onStockStep(e: any) {
    const delta = Number(e.currentTarget.dataset.delta) === 1 ? 1 : -1
    const text = String(
      this.data.stock === undefined || this.data.stock === null
        ? ''
        : this.data.stock
    ).trim()
    if (!/^-?\d+$/.test(text)) {
      // 空值/小数不能被 Number('')=0 静默当成售罄
      wx.showToast({ title: '先填库存份数，再用 ± 调整', icon: 'none' })
      return
    }
    const current = Number(text)
    if (!isFinite(current) || current < 0) {
      if (delta > 0) {
        wx.showToast({ title: '当前不限量，直接输入份数', icon: 'none' })
      }
      return
    }
    const next = Math.max(0, Math.min(9999, Math.floor(current) + delta))
    this.setData({ stock: String(next) })
  },

  onSelectCategory(e: any) {
    const id = e.currentTarget.dataset.id
    if (!this.data.categories.some(category => category.id === id)) {
      return
    }
    this.setData({ categoryId: id })
  },

  onToggleMeal(e: any) {
    const id = e.currentTarget.dataset.id as MealId
    if (!MEALS.some(meal => meal.id === id)) {
      return
    }
    const selected = this.data.selectedMeals.slice()
    const checked = { ...this.data.mealChecked }
    const index = selected.indexOf(id)
    if (index > -1) {
      selected.splice(index, 1)
      checked[id] = false
    } else {
      selected.push(id)
      checked[id] = true
    }
    this.setData({ selectedMeals: selected, mealChecked: checked })
  },

  onQuickMeals(e: any) {
    const preset = e.currentTarget.dataset.preset
    let selected: MealId[] = []
    if (preset === 'all') {
      selected = ['breakfast', 'lunch', 'dinner']
    } else if (preset === 'lunchdinner') {
      selected = ['lunch', 'dinner']
    }
    const mealChecked: Record<string, boolean> = {}
    this.data.meals.forEach(meal => {
      mealChecked[meal.id] = selected.indexOf(meal.id) > -1
    })
    this.setData({ selectedMeals: selected, mealChecked })
  },

  onTags(e: any) {
    this.setData({ tagsText: e.detail.value })
  },

  onSpicy(e: any) {
    this.setData({ spicyText: e.detail.value })
  },

  onAddAddon() {
    if (this.data.addons.length >= MAX_ADDON_ROWS) {
      wx.showToast({ title: '加料最多 10 项', icon: 'none' })
      return
    }
    this._addonSeq = (this._addonSeq || 0) + 1
    this.setData({
      addons: this.data.addons.concat({
        key: 'n' + this._addonSeq,
        id: '',
        name: '',
        price: ''
      })
    })
  },

  onAddonName(e: any) {
    const index = Number(e.currentTarget.dataset.index)
    if (!(index >= 0 && index < this.data.addons.length)) {
      return
    }
    this.setData({ [`addons[${index}].name`]: e.detail.value })
  },

  onAddonPrice(e: any) {
    const index = Number(e.currentTarget.dataset.index)
    if (!(index >= 0 && index < this.data.addons.length)) {
      return
    }
    this.setData({ [`addons[${index}].price`]: e.detail.value })
  },

  onRemoveAddon(e: any) {
    const index = Number(e.currentTarget.dataset.index)
    if (!(index >= 0 && index < this.data.addons.length)) {
      return
    }
    const addons = this.data.addons.slice()
    addons.splice(index, 1)
    this.setData({ addons })
  },

  onSelectColor(e: any) {
    const index = Number(e.currentTarget.dataset.index)
    if (!Number.isInteger(index) || index < 0 || index >= DISH_COLORS.length) {
      return
    }
    this.setData({ colorIndex: index })
  },

  onSelectStatus(e: any) {
    const id = String(e.currentTarget.dataset.id || '')
    if (!this.data.statuses.some(item => item.id === id)) {
      return
    }
    this.setData({ status: id })
  },

  onRecommended(e: any) {
    this.setData({ isRecommended: Boolean(e.detail.value) })
  },

  onRecipe(e: any) {
    this.setData({ recipe: e.detail.value })
  },

  onIngredients(e: any) {
    this.setData({ ingredientsText: e.detail.value })
  },

  onAllergens(e: any) {
    this.setData({ allergensText: e.detail.value })
  },

  async onToggleStockLogs() {
    if (this.data.stockLogsLoading) {
      return
    }
    if (this.data.stockLogsAll) {
      this.setData({
        stockLogsAll: false,
        stockLogsView: this.data.stockLogs.slice(0, 5)
      })
      return
    }
    if (this.data.stockLogs.length >= 15) {
      this.setData({
        stockLogsAll: true,
        stockLogsView: this.data.stockLogs
      })
      return
    }
    if (!this.data.id) {
      return
    }
    const seq = this._loadSeq
    this.setData({ stockLogsLoading: true })
    try {
      const logs = await getStockLogs(this.data.id, 15)
      if (this._loadSeq !== seq) {
        return
      }
      const stockLogs = asArray(logs).map((log, index) =>
        buildStockLogView(log, index)
      )
      this.setData({
        stockLogs,
        stockLogsView: stockLogs,
        stockLogsAll: true
      })
    } catch (e) {
      if (this._loadSeq === seq) {
        wx.showToast({ title: '库存记录加载失败', icon: 'none' })
      }
    } finally {
      this.setData({ stockLogsLoading: false })
    }
  },

  async onChooseImage() {
    if (
      this.data.uploading ||
      this.data.saving ||
      this.data.deleting
    ) {
      return
    }
    let tempFilePath = ''
    try {
      const res: any = await wx.chooseMedia({
        count: 1,
        mediaType: ['image'],
        sizeType: ['compressed'],
        sourceType: ['album', 'camera']
      })
      tempFilePath =
        res.tempFiles && res.tempFiles[0] ? res.tempFiles[0].tempFilePath : ''
    } catch (e: any) {
      if (e && e.errMsg && e.errMsg.indexOf('cancel') > -1) {
        return
      }
      try {
        const res: any = await wx.chooseImage({
          count: 1,
          sizeType: ['compressed'],
          sourceType: ['album', 'camera']
        })
        tempFilePath = (res.tempFilePaths && res.tempFilePaths[0]) || ''
      } catch (err: any) {
        if (!(err && err.errMsg && err.errMsg.indexOf('cancel') > -1)) {
          wx.showToast({ title: '选择图片失败', icon: 'none' })
        }
        return
      }
    }
    if (!tempFilePath) {
      return
    }
    this.setData({ uploading: true })
    try {
      tempFilePath = await prepareImageForUpload(tempFilePath)
      if (USE_CLOUD && wx.cloud) {
        const match = tempFilePath.match(/\.(\w+)$/)
        const ext = match ? match[1] : 'jpg'
        const upload: any = await wx.cloud.uploadFile({
          cloudPath: `dishes/${Date.now()}-${Math.floor(
            Math.random() * 10000
          )}.${ext}`,
          filePath: tempFilePath
        })
        this.setData({ image: upload.fileID })
      } else {
        // 演示模式下临时预览，重进小程序后失效
        this.setData({ image: tempFilePath })
      }
      wx.showToast({ title: '图片已上传', icon: 'none' })
    } catch (e) {
      wx.showToast({ title: '上传失败，稍后再试', icon: 'none' })
    } finally {
      this.setData({ uploading: false })
    }
  },

  onRemoveImage() {
    if (this.data.uploading || this.data.saving || this.data.deleting) {
      return
    }
    this.setData({ image: '' })
  },

  async onSave() {
    if (this.data.saving || this.data.deleting) {
      return
    }
    if (this.data.loadFailed) {
      wx.showToast({ title: '菜品还没加载好，先重试', icon: 'none' })
      return
    }
    if (this.data.uploading) {
      wx.showToast({ title: '图片上传中，稍等一下', icon: 'none' })
      return
    }

    const { error, payload } = buildDishPayload(this.data)
    if (error || !payload) {
      wx.showToast({ title: error || '请检查表单', icon: 'none' })
      return
    }

    this.setData({ saving: true })
    try {
      await saveDish(payload)
    } catch (e: any) {
      this.setData({ saving: false })
      wx.showToast({
        title: String((e && e.message) || '保存失败').slice(0, 40),
        icon: 'none'
      })
      return
    }
    // 成功后保持 saving 直到返回上一页：500ms 窗口内连点会重复创建菜品或把库存增量叠加两次
    wx.showToast({ title: '已保存', icon: 'none' })
    backAfter(500)
  },

  onCopyDish() {
    if (
      !this.data.id ||
      this.data.saving ||
      this.data.deleting ||
      this.data.uploading
    ) {
      return
    }
    wx.redirectTo({
      url: `/pages/dish-edit/index?copyFrom=${this.data.id}`
    })
  },

  async onDelete() {
    if (!this.data.id || this.data.deleting || this.data.saving) {
      return
    }
    if (this.data.uploading) {
      wx.showToast({ title: '图片上传中，稍等一下', icon: 'none' })
      return
    }
    let res: any = null
    try {
      res = await wx.showModal({
        title: '删除这道菜？',
        content: '删除后菜单里不再显示，历史订单不受影响。',
        confirmText: '删除',
        cancelText: '再想想'
      })
    } catch (e) {
      return
    }
    if (!res || !res.confirm) {
      return
    }
    this.setData({ deleting: true })
    try {
      await deleteDish(this.data.id)
      wx.showToast({ title: '已删除', icon: 'none' })
      backAfter(500)
    } catch (e: any) {
      wx.showToast({
        title: String((e && e.message) || '删除失败').slice(0, 40),
        icon: 'none'
      })
      this.setData({ deleting: false })
    }
  }
})
