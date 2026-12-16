import type { Category } from '../../services/types'
import { getCategories, getDishes, saveDish } from '../../services/api'
import {
  buildImportResult,
  parseDishImportRows,
  type ImportFailure
} from '../../utils/dish-parse'

const COLORS = ['#FFD23F', '#2D9CFF', '#FF6B35', '#FF5C8A', '#2FBF71']
const EXAMPLE_TEXT =
  '番茄炒蛋,12,小炒,午晚,20,5\n紫菜蛋花汤,6,汤羹,午晚\n豆浆,3,饮品,早,50,1.5'

function sanitizeCategories(raw: any): Category[] {
  if (!Array.isArray(raw)) {
    return []
  }
  return raw.filter(
    item =>
      item &&
      typeof item === 'object' &&
      String(item.id || '').trim() &&
      String(item.name || '').trim()
  )
}

Page({
  data: {
    text: '',
    parsed: [] as ReturnType<typeof parseDishImportRows>,
    categories: [] as Category[],
    categoryLoadFailed: false,
    categoryLoading: false,
    importing: false,
    result: '',
    resultWarn: false
  },

  _catSeq: 0,

  onLoad() {
    this.loadCategories()
  },

  async loadCategories() {
    if (this.data.categoryLoading) {
      return
    }
    const seq = ++this._catSeq
    this.setData({ categoryLoading: true })
    try {
      const raw = await getCategories()
      if (seq !== this._catSeq) {
        return
      }
      if (!Array.isArray(raw)) {
        throw new Error('分类数据不正确')
      }
      this.setData(
        {
          categories: sanitizeCategories(raw),
          categoryLoadFailed: false,
          categoryLoading: false
        },
        () => this.parse()
      )
    } catch (e) {
      if (seq !== this._catSeq) {
        return
      }
      // 分类加载失败时保留原列表；首次失败在预览区上方提示可重试
      this.setData(
        { categoryLoadFailed: true, categoryLoading: false },
        () => this.parse()
      )
    }
  },

  onRetryCategories() {
    if (this.data.importing || this.data.categoryLoading) {
      return
    }
    this.loadCategories()
  },

  buildParsed() {
    return parseDishImportRows(this.data.text, this.data.categories, {
      categoriesUnavailable:
        this.data.categoryLoadFailed && !this.data.categories.length
    })
  },

  onText(e: any) {
    if (this.data.importing) {
      return
    }
    this.setData(
      { text: String(e.detail.value || ''), result: '', resultWarn: false },
      () => this.parse()
    )
  },

  onFillExample() {
    if (this.data.importing) {
      return
    }
    this.setData(
      { text: EXAMPLE_TEXT, result: '', resultWarn: false },
      () => this.parse()
    )
  },

  parse() {
    if (this.data.importing) {
      return
    }
    this.setData({ parsed: this.buildParsed() })
  },

  async onImport() {
    if (this.data.importing) {
      return
    }
    if (this.data.categoryLoadFailed && !this.data.categories.length) {
      wx.showToast({ title: '分类还没加载出来，先点上方重试', icon: 'none' })
      return
    }
    const rows = this.buildParsed()
    if (!rows.length) {
      wx.showToast({ title: '先粘贴要导入的菜', icon: 'none' })
      return
    }
    if (!rows.some(row => !row.error)) {
      this.setData({
        result: `没有可导入的菜（${rows.length} 行有误）`,
        resultWarn: true
      })
      wx.showToast({ title: '没有可导入的菜', icon: 'none' })
      return
    }
    this.setData({ importing: true, result: '', resultWarn: false })
    let done = 0
    const failures: ImportFailure[] = []
    try {
      const existing = await getDishes()
      const names: Record<string, boolean> = {}
      ;(Array.isArray(existing) ? existing : []).forEach(dish => {
        const dishName = String((dish && dish.name) || '').trim()
        if (dishName) {
          names[dishName] = true
        }
      })
      for (let i = 0; i < rows.length; i++) {
        const row = rows[i]
        if (row.error) {
          failures.push({ name: row.name, reason: row.error })
          continue
        }
        if (names[row.name]) {
          failures.push({ name: row.name, reason: '已有同名菜品' })
          continue
        }
        try {
          await saveDish({
            name: row.name,
            desc: '',
            price: row.price,
            cost: row.cost,
            categoryId: row.categoryId,
            tags: [],
            spicyLevels: [],
            addons: [],
            color: COLORS[i % COLORS.length],
            meals: row.meals,
            status: 'on',
            stock: row.stock,
            isRecommended: false
          })
          names[row.name] = true
          done++
        } catch (e: any) {
          const reason = String((e && e.message) || '保存失败').trim()
          failures.push({ name: row.name, reason: reason || '保存失败' })
        }
      }
      const summary = buildImportResult(done, failures)
      this.setData({ result: summary.text, resultWarn: summary.warn })
      wx.showToast({
        title: done ? `已导入 ${done} 道` : '没有可导入的菜',
        icon: 'none'
      })
    } catch (e: any) {
      wx.showToast({
        title: String((e && e.message) || '导入失败').slice(0, 40),
        icon: 'none'
      })
    } finally {
      this.setData({ importing: false })
    }
  }
})
