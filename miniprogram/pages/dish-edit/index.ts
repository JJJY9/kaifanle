import type {
  Category,
  DishInput,
  MealId
} from '../../services/types'
import { getCategories, getDish, getDishSales, getStockLogs, saveDish, deleteDish } from '../../services/api'
import { MEALS } from '../../utils/constants'
import { formatDate } from '../../utils/format'
import { backAfter } from '../../utils/nav'
import { prepareImageForUpload } from '../../utils/image'
import { USE_CLOUD } from '../../config'
import { splitDishList } from '../../utils/dish-parse'

const COLORS = ['#FFD23F', '#2D9CFF', '#FF6B35', '#FF5C8A', '#2FBF71']

function asArray(value: any): any[] {
  return Array.isArray(value) ? value : []
}

function buildStockLogView(log: any) {
  const label =
    log.source === 'order'
      ? '下单扣减'
      : log.source === 'cancel'
      ? '取消回补'
      : '手动调整'
  const delta =
    log.delta === null
      ? `改为 ${log.after}`
      : `${log.delta > 0 ? '+' : ''}${log.delta}`
  return {
    id: log.id,
    text: `${delta} · ${label}${log.orderNo ? ` #${log.orderNo}` : ''}`,
    timeText: formatDate(log.createdAt)
  }
}

Page({
  _presetName: '',
  _addonSeq: 0,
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
    colors: COLORS,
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
    try {
      const categories = await getCategories()
      this.setData({ categories })

      if (!id) {
        this.setData({
          loading: false,
          name: this._presetName || '',
          categoryId: categories[0] ? categories[0].id : '',
          selectedMeals: ['lunch', 'dinner'],
          mealChecked: { lunch: true, dinner: true }
        })
        return
      }

      const dish = await getDish(id)
      if (!dish) {
        throw new Error('菜品不存在')
      }
      if (!asCopy) {
        getDishSales(dish.name)
          .then(sales => {
            const max = Math.max(
              1,
              ...(sales.daily || []).map(day => Number(day.qty || 0))
            )
            this.setData({
              salesText: sales.qty
                ? `近 30 天卖出 ${sales.qty} 份 · ${sales.orders} 单`
                : '近 30 天还没卖过',
              salesDaily: (sales.daily || []).map(day => ({
                ...day,
                height: day.qty
                  ? Math.max(8, Math.round((day.qty / max) * 100))
                  : 3
              }))
            })
          })
          .catch(() => {})
        getStockLogs(dish.id, 5)
          .then(logs => {
            const stockLogs = (logs || []).map(buildStockLogView)
            this.setData({
              stockLogs,
              stockLogsView: stockLogs.slice(0, 5),
              stockLogsAll: false
            })
          })
          .catch(() => {})
      }
      const colorIndex = COLORS.indexOf(dish.color)
      const dishMeals = asArray(dish.meals)
      const mealChecked: Record<string, boolean> = {}
      dishMeals.forEach(meal => {
        mealChecked[meal] = true
      })
      const stockValue =
        typeof dish.stock === 'number' && isFinite(dish.stock)
          ? dish.stock
          : -1
      this.setData({
        id: asCopy ? '' : this.data.id,
        isEdit: asCopy ? false : this.data.isEdit,
        name: asCopy
          ? dish.name.slice(0, 18) + '副本'
          : dish.name,
        desc: dish.desc,
        price: String(dish.price),
        priceBase: Number(dish.price) || 0,
        cost:
          typeof dish.cost === 'number' ? String(dish.cost) : '',
        stock: String(stockValue),
        stockBase: stockValue,
        categoryId: dish.categoryId,
        selectedMeals: dishMeals,
        mealChecked,
        tagsText: asArray(dish.tags).join('，'),
        spicyText: asArray(dish.spicyLevels).join('，'),
        addons: asArray(dish.addons).map((addon, index) => ({
          key: addon.id || `k${index}`,
          id: addon.id,
          name: addon.name,
          price: String(addon.price)
        })),
        colorIndex: colorIndex > -1 ? colorIndex : 0,
        image: dish.image || '',
        recipe: dish.recipe || '',
        ingredientsText: asArray(dish.ingredients).join('\n'),
        allergensText: asArray(dish.allergens).join('，'),
        priceHistory: asArray(dish.priceHistory)
          .slice(-3)
          .reverse()
          .map(item => ({
            text: `¥${item.from} → ¥${item.to}`,
            timeText: formatDate(item.at)
          })),
        status: dish.status,
        isRecommended: Boolean(dish.isRecommended),
        loading: false
      }, () => this.updateMargin())
    } catch (e: any) {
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
    const price = Number(this.data.price)
    const costText = String(this.data.cost || '').trim()
    const cost = Number(costText)
    if (
      !costText ||
      !isFinite(price) ||
      price <= 0 ||
      !isFinite(cost) ||
      cost < 0
    ) {
      this.setData({ marginText: '' })
      return
    }
    const profit = price - cost
    const rate = Math.round((profit / price) * 100)
    this.setData({
      marginText: `¥${profit.toFixed(2)} · ${rate}%`
    })
  },

  onStock(e: any) {
    this.setData({ stock: e.detail.value })
  },

  onStockStep(e: any) {
    const delta = Number(e.currentTarget.dataset.delta) === 1 ? 1 : -1
    const current = Number(this.data.stock)
    const safe = isFinite(current) ? Math.floor(current) : -1
    if (safe < 0) {
      if (delta > 0) {
        wx.showToast({ title: '当前不限量，直接输入份数', icon: 'none' })
      }
      return
    }
    const next = Math.max(0, Math.min(9999, safe + delta))
    this.setData({ stock: String(next) })
  },

  onSelectCategory(e: any) {
    this.setData({ categoryId: e.currentTarget.dataset.id })
  },

  onToggleMeal(e: any) {
    const id = e.currentTarget.dataset.id as MealId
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
    this.setData({ colorIndex: Number(e.currentTarget.dataset.index) })
  },

  onSelectStatus(e: any) {
    this.setData({ status: e.currentTarget.dataset.id })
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
    this.setData({ stockLogsLoading: true })
    try {
      const logs = await getStockLogs(this.data.id, 15)
      const stockLogs = (logs || []).map(buildStockLogView)
      this.setData({
        stockLogs,
        stockLogsView: stockLogs,
        stockLogsAll: true
      })
    } catch (e) {
      wx.showToast({ title: '库存记录加载失败', icon: 'none' })
    } finally {
      this.setData({ stockLogsLoading: false })
    }
  },

  async onChooseImage() {
    if (this.data.uploading) {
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
      } catch (err) {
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
    if (this.data.uploading) {
      return
    }
    this.setData({ image: '' })
  },

  async onSave() {
    if (this.data.saving) {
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

    const name = this.data.name.trim()
    const priceText = String(this.data.price || '').trim()
    const price = Number(priceText)
    if (!name) {
      wx.showToast({ title: '给菜起个名字吧', icon: 'none' })
      return
    }
    if (name.length > 20) {
      wx.showToast({ title: '菜名最多 20 个字', icon: 'none' })
      return
    }
    if (!priceText || !isFinite(price) || price < 0 || price > 999) {
      wx.showToast({ title: '价格需要是 0-999 的数字', icon: 'none' })
      return
    }
    const costText = String(this.data.cost || '').trim()
    const cost = costText ? Number(costText) : 0
    if (!isFinite(cost) || cost < 0 || cost > 999) {
      wx.showToast({ title: '成本需要是 0-999 的数字', icon: 'none' })
      return
    }
    if (!this.data.categoryId) {
      wx.showToast({ title: '先选一个分类', icon: 'none' })
      return
    }
    const stockText = String(this.data.stock || '').trim()
    const stock = Number(stockText)
    if (!/^-?\d+$/.test(stockText) || stock < -1 || stock > 9999) {
      wx.showToast({ title: '库存填 -1 或 0-9999 的整数', icon: 'none' })
      return
    }
    if (!this.data.selectedMeals.length) {
      wx.showToast({ title: '至少选一个餐次', icon: 'none' })
      return
    }

    const addons = this.data.addons
      .filter(addon => addon.name.trim())
      .slice(0, 10)
      .map((addon, index) => ({
        // 重新编号，避免删掉再加后 id 重复
        id: `a${index + 1}`,
        name: addon.name.trim().slice(0, 10),
        price: Math.min(999, Math.max(0, Number(addon.price) || 0))
      }))

    const payload: DishInput = {
      id: this.data.id || undefined,
      name,
      desc: this.data.desc.trim(),
      price,
      cost,
      priceBase: this.data.priceBase,
      categoryId: this.data.categoryId,
      tags: splitDishList(this.data.tagsText, 5, 8),
      spicyLevels: splitDishList(this.data.spicyText, 5, 4),
      addons,
      color: this.data.colors[this.data.colorIndex],
      meals: this.data.selectedMeals,
      status: this.data.status as DishInput['status'],
      stock,
      stockBase: this.data.stockBase,
      isRecommended: this.data.isRecommended,
      image: this.data.image,
      recipe: this.data.recipe.trim(),
      ingredients: this.data.ingredientsText
        .split('\n')
        .map(line => line.trim().slice(0, 30))
        .filter(Boolean)
        .slice(0, 15),
      allergens: splitDishList(this.data.allergensText, 6, 10)
    }

    this.setData({ saving: true })
    try {
      await saveDish(payload)
      wx.showToast({ title: '已保存', icon: 'none' })
      backAfter(500)
    } catch (e: any) {
      wx.showToast({
        title: String((e && e.message) || '保存失败').slice(0, 40),
        icon: 'none'
      })
    } finally {
      this.setData({ saving: false })
    }
  },

  onCopyDish() {
    if (!this.data.id) {
      return
    }
    wx.redirectTo({
      url: `/pages/dish-edit/index?copyFrom=${this.data.id}`
    })
  },

  async onDelete() {
    if (!this.data.id || this.data.deleting) {
      return
    }
    const res: any = await wx.showModal({
      title: '删除这道菜？',
      content: '删除后菜单里不再显示，历史订单不受影响。',
      confirmText: '删除',
      cancelText: '再想想'
    })
    if (!res.confirm) {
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
