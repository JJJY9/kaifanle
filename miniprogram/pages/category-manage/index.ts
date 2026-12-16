import type { Category } from '../../services/types'
import {
  deleteCategory,
  getCategories,
  moveCategory,
  saveCategory
} from '../../services/api'
import {
  normalizeCategoryName,
  sanitizeCategoryList
} from '../../utils/admin-config'

const COLORS = [
  '#FFD23F',
  '#2D9CFF',
  '#FF6B35',
  '#FF5C8A',
  '#2FBF71',
  '#B8B8B8'
]

const EMPTY_FORM = {
  editingId: '',
  name: '',
  color: COLORS[0]
}

Page({
  data: {
    categories: [] as Category[],
    name: '',
    color: COLORS[0],
    colors: COLORS,
    editingId: '',
    loading: true,
    loadFailed: false,
    busy: false,
    saving: false,
    deletingId: ''
  },

  _loadSeq: 0,

  onShow() {
    this.load()
  },

  onRetryLoad() {
    if (this.data.loading) {
      return
    }
    this.setData({ loading: true, loadFailed: false })
    this.load()
  },

  async load() {
    const seq = ++this._loadSeq
    try {
      const raw = await getCategories()
      if (seq !== this._loadSeq) {
        return
      }
      const categories = sanitizeCategoryList(raw)
      const patch: any = { categories, loading: false, loadFailed: false }
      // 正在编辑的分类已被（其他设备/管理员）删掉时复位表单，
      // 避免对着不存在的分类反复保存报「分类不存在」
      const editingId = this.data.editingId
      if (editingId && !categories.some(item => item.id === editingId)) {
        Object.assign(patch, EMPTY_FORM)
      }
      this.setData(patch)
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
    if (this.data.busy) {
      return
    }
    this.setData({ name: e.detail.value })
  },

  onSelectColor(e: any) {
    if (this.data.busy) {
      return
    }
    const color = e.currentTarget.dataset.color
    if (COLORS.indexOf(color) === -1) {
      return
    }
    this.setData({ color })
  },

  onEdit(e: any) {
    if (this.data.busy) {
      return
    }
    const id = e.currentTarget.dataset.id
    const category = this.data.categories.find(item => item.id === id)
    if (!category) {
      return
    }
    this.setData({
      editingId: category.id,
      name: category.name,
      color: category.color
    })
  },

  onCancelEdit() {
    if (this.data.busy) {
      return
    }
    this.setData(EMPTY_FORM)
  },

  async onMove(e: any) {
    if (this.data.busy) {
      return
    }
    const id = e.currentTarget.dataset.id
    if (!id) {
      return
    }
    const direction = e.currentTarget.dataset.direction === 'up' ? 'up' : 'down'
    this.setData({ busy: true })
    try {
      const result = await moveCategory(id, direction)
      if (result && result.moved) {
        await this.load()
      }
    } catch (err: any) {
      wx.showToast({
        title: String((err && err.message) || '调整失败').slice(0, 40),
        icon: 'none'
      })
    } finally {
      this.setData({ busy: false })
    }
  },

  async onSave() {
    if (this.data.busy) {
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
    this.setData({ busy: true, saving: true })
    try {
      await saveCategory({
        id: this.data.editingId || undefined,
        name,
        color: this.data.color
      })
      wx.showToast({ title: '已保存', icon: 'none' })
      this.setData(EMPTY_FORM)
      this.load()
    } catch (e: any) {
      wx.showToast({
        title: String((e && e.message) || '保存失败').slice(0, 40),
        icon: 'none'
      })
    } finally {
      this.setData({ busy: false, saving: false })
    }
  },

  async onDelete(e: any) {
    if (this.data.busy) {
      return
    }
    const id = e.currentTarget.dataset.id
    if (!id) {
      return
    }
    const category = this.data.categories.find(item => item.id === id)
    // 确认框弹出前就占住忙锁：连点不会弹出第二个确认框、期间其它操作互斥
    this.setData({ busy: true })
    let confirmed = false
    try {
      const res: any = await wx.showModal({
        title: `删除「${category ? category.name : '分类'}」？`,
        content: '分类下还有菜品时不能删除。',
        confirmText: '删除',
        cancelText: '算了'
      })
      confirmed = !!(res && res.confirm)
    } catch (err) {
      confirmed = false
    }
    if (!confirmed) {
      this.setData({ busy: false })
      return
    }
    this.setData({ deletingId: id })
    try {
      await deleteCategory(id)
      wx.showToast({ title: '已删除', icon: 'none' })
      if (this.data.editingId === id) {
        this.setData(EMPTY_FORM)
      }
      this.load()
    } catch (err: any) {
      wx.showToast({
        title: String((err && err.message) || '删除失败').slice(0, 40),
        icon: 'none'
      })
    } finally {
      this.setData({ busy: false, deletingId: '' })
    }
  }
})
