import type { Category } from '../../services/types'
import { getCategories, getDishes, saveDish } from '../../services/api'
import { parseDishImportRows } from '../../utils/dish-parse'

const COLORS = ['#FFD23F', '#2D9CFF', '#FF6B35', '#FF5C8A', '#2FBF71']
const EXAMPLE_TEXT =
  '番茄炒蛋,12,小炒,午晚,20,5\n紫菜蛋花汤,6,汤羹,午晚\n豆浆,3,饮品,早,50,1.5'

Page({
  data: {
    text: '',
    parsed: [] as ReturnType<typeof parseDishImportRows>,
    categories: [] as Category[],
    categoryLoadFailed: false,
    importing: false,
    result: ''
  },

  onLoad() {
    this.loadCategories()
  },

  async loadCategories() {
    try {
      const categories = await getCategories()
      this.setData({ categories, categoryLoadFailed: false }, () => this.parse())
    } catch (e) {
      // 分类加载失败时保留原列表；首次失败在预览区上方提示可重试
      this.setData({ categoryLoadFailed: true }, () => this.parse())
    }
  },

  onRetryCategories() {
    this.loadCategories()
  },

  onText(e: any) {
    this.setData({ text: String(e.detail.value || '') }, () => this.parse())
  },

  onFillExample() {
    this.setData({ text: EXAMPLE_TEXT }, () => this.parse())
  },

  parse() {
    const rows = parseDishImportRows(this.data.text, this.data.categories)
    this.setData({ parsed: rows })
  },

  async onImport() {
    if (this.data.importing) {
      return
    }
    const rows = this.data.parsed || []
    if (!rows.length) {
      wx.showToast({ title: '先粘贴要导入的菜', icon: 'none' })
      return
    }
    this.setData({ importing: true, result: '' })
    let done = 0
    let failed = 0
    try {
      const existing = await getDishes()
      const names: Record<string, boolean> = {}
      existing.forEach(dish => {
        const dishName = String((dish && dish.name) || '').trim()
        if (dishName) {
          names[dishName] = true
        }
      })
      for (let i = 0; i < rows.length; i++) {
        const row = rows[i]
        if (row.error || names[row.name]) {
          failed++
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
        } catch (e) {
          failed++
        }
      }
      this.setData({
        result: `成功导入 ${done} 道${
          failed ? `，跳过 ${failed} 道（重复或有误）` : ''
        }`
      })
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
