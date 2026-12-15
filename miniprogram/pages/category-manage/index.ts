import type { Category } from '../../services/types'
import {
  deleteCategory,
  getCategories,
  moveCategory,
  saveCategory
} from '../../services/api'
import { normalizeCategoryName } from '../../utils/admin-config'

const COLORS = [
  '#FFD23F',
  '#2D9CFF',
  '#FF6B35',
  '#FF5C8A',
  '#2FBF71',
  '#B8B8B8'
]

Page({
  data: {
    categories: [] as Category[],
    name: '',
    color: COLORS[0],
    colors: COLORS,
    editingId: '',
    loading: true,
    loadFailed: false,
    saving: false,
    deletingId: '',
    movingId: ''
  },

  _loadSeq: 0,

  onShow() {
    this.load()
  },

  onRetryLoad() {
    this.setData({ loading: true, loadFailed: false })
    this.load()
  },

  async load() {
    const seq = ++this._loadSeq
    try {
      const categories = await getCategories()
      if (seq !== this._loadSeq) {
        return
      }
      this.setData({ categories, loading: false, loadFailed: false })
    } catch (e: any) {
      if (seq !== this._loadSeq) {
        return
      }
      // 刷新失败时保留已有列表；首次加载失败给出重试空态，不误显示「还没有分类」
      const hasList = this.data.categories.length > 0
      this.setData({ loading: false, loadFailed: !hasList })
      wx.showToast({
        title: String((e && e.message) || '加载失败').slice(0, 40),
        icon: 'none'
      })
    }
  },

  onName(e: any) {
    this.setData({ name: e.detail.value })
  },

  onSelectColor(e: any) {
    this.setData({ color: e.currentTarget.dataset.color })
  },

  onEdit(e: any) {
    const id = e.currentTarget.dataset.id
    const category = this.data.categories.find(item => item.id === id)
    if (!category) {
      return
    }
    this.setData({
      editingId: id,
      name: category.name,
      color: category.color
    })
  },

  onCancelEdit() {
    this.setData({ editingId: '', name: '', color: COLORS[0] })
  },

  async onMove(e: any) {
    if (this.data.movingId) {
      return
    }
    const id = e.currentTarget.dataset.id
    const direction = e.currentTarget.dataset.direction === 'up' ? 'up' : 'down'
    this.setData({ movingId: id })
    try {
      const result = await moveCategory(id, direction)
      if (result.moved) {
        await this.load()
      }
    } catch (err: any) {
      wx.showToast({
        title: String((err && err.message) || '调整失败').slice(0, 40),
        icon: 'none'
      })
    } finally {
      this.setData({ movingId: '' })
    }
  },

  async onSave() {
    if (this.data.saving) {
      return
    }
    const parsed = normalizeCategoryName(this.data.name)
    if (!parsed.ok) {
      wx.showToast({
        title: '给分类起个名字（最多 8 个字）',
        icon: 'none'
      })
      return
    }
    const name = parsed.name
    this.setData({ saving: true })
    try {
      await saveCategory({
        id: this.data.editingId || undefined,
        name,
        color: this.data.color
      })
      wx.showToast({ title: '已保存', icon: 'none' })
      this.setData({ editingId: '', name: '', color: COLORS[0] })
      this.load()
    } catch (e: any) {
      wx.showToast({
        title: String((e && e.message) || '保存失败').slice(0, 40),
        icon: 'none'
      })
    } finally {
      this.setData({ saving: false })
    }
  },

  async onDelete(e: any) {
    if (this.data.deletingId) {
      return
    }
    const id = e.currentTarget.dataset.id
    const category = this.data.categories.find(item => item.id === id)
    const res: any = await wx.showModal({
      title: `删除「${category ? category.name : '分类'}」？`,
      content: '分类下还有菜品时不能删除。',
      confirmText: '删除',
      cancelText: '算了'
    })
    if (!res.confirm) {
      return
    }
    this.setData({ deletingId: id })
    try {
      await deleteCategory(id)
      wx.showToast({ title: '已删除', icon: 'none' })
      if (this.data.editingId === id) {
        this.setData({ editingId: '', name: '', color: COLORS[0] })
      }
      this.load()
    } catch (e: any) {
      wx.showToast({
        title: String((e && e.message) || '删除失败').slice(0, 40),
        icon: 'none'
      })
    } finally {
      this.setData({ deletingId: '' })
    }
  }
})
