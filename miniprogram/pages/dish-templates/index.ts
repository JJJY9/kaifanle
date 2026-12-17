import { getCategories, getDishes, saveDish } from '../../services/api'
import { DISH_TEMPLATES } from '../../utils/dish-templates'
import { DISH_BANK } from '../../utils/dish-bank'
import {
  TEMPLATE_SEARCH_KEYWORD_MAX,
  buildTemplateSummary,
  buildTemplateView,
  filterTemplateItems,
  parseTemplateSearchHistory,
  pushTemplateSearchHistory,
  removeTemplateSearchHistory,
  templateToDishInput
} from '../../utils/template-view'
import type { TemplateItem } from '../../utils/template-view'
import { navTo } from '../../utils/nav'

const ALL_TEMPLATES = DISH_TEMPLATES.concat(DISH_BANK)
const CATEGORY_KEY = 'templateCategoryFilter'
const SEARCH_HISTORY_KEY = 'kfl_template_search_history_v1'

function readSearchHistory(): string[] {
  try {
    return parseTemplateSearchHistory(wx.getStorageSync(SEARCH_HISTORY_KEY))
  } catch (e) {
    return []
  }
}

function writeSearchHistory(list: string[]) {
  try {
    wx.setStorageSync(SEARCH_HISTORY_KEY, JSON.stringify(list))
  } catch (e) {
    // 忽略存储失败
  }
}

function readSavedCategory(): string {
  try {
    return String(wx.getStorageSync(CATEGORY_KEY) || 'all')
  } catch (e) {
    return 'all'
  }
}

function writeSavedCategory(id: string) {
  try {
    wx.setStorageSync(CATEGORY_KEY, id)
  } catch (e) {
    // 记忆写回失败不影响本次筛选
  }
}

Page({
  _loadSeq: 0,

  data: {
    templates: [] as TemplateItem[],
    displayTemplates: [] as TemplateItem[],
    filterCategories: [] as any[],
    activeCategory: 'all',
    onlyMissing: false,
    keyword: '',
    searchHistory: readSearchHistory(),
    totalCount: ALL_TEMPLATES.length,
    missingCount: 0,
    blockedCount: 0,
    summaryText: '',
    addingText: '',
    loading: true,
    loadFailed: false,
    adding: false,
    lastErrorText: ''
  },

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
      const [categories, dishes] = await Promise.all([
        getCategories(),
        getDishes()
      ])
      if (seq !== this._loadSeq) {
        return
      }
      const view = buildTemplateView(
        ALL_TEMPLATES,
        categories,
        dishes,
        readSavedCategory()
      )
      if (view.categoryCorrected) {
        writeSavedCategory(view.activeCategory)
      }
      this.setData(
        {
          templates: view.items,
          filterCategories: view.filterCategories,
          activeCategory: view.activeCategory,
          missingCount: view.missingCount,
          blockedCount: view.blockedCount,
          summaryText: view.summaryText,
          loading: false,
          loadFailed: false
        },
        () => this.applyFilter()
      )
    } catch (e: any) {
      if (seq !== this._loadSeq) {
        return
      }
      const hasData = (this.data.templates || []).length > 0
      this.setData({ loading: false, loadFailed: !hasData })
      wx.showToast({
        title: String((e && e.message) || '加载失败').slice(0, 40),
        icon: 'none'
      })
    }
  },

  markTemplatesAdded(indexes: number[]) {
    if (!indexes.length) {
      return
    }
    const templates = (this.data.templates || []).map(template =>
      indexes.indexOf(template.index) > -1 && !template.exists
        ? Object.assign({}, template, { exists: true })
        : template
    )
    const summary = buildTemplateSummary(templates)
    this.setData(
      {
        templates,
        missingCount: summary.missingCount,
        blockedCount: summary.blockedCount,
        summaryText: summary.summaryText
      },
      () => this.applyFilter()
    )
  },

  onSearch(e: any) {
    const keyword = String(e.detail.value || '')
    this.setData({ keyword })
    this.applyFilter()
  },

  onClearSearch() {
    this.setData({ keyword: '' })
    this.applyFilter()
  },

  onSearchConfirm(e: any) {
    const value = String(
      (e && e.detail && e.detail.value) || this.data.keyword || ''
    )
      .trim()
      .slice(0, TEMPLATE_SEARCH_KEYWORD_MAX)
    if (!value) {
      return
    }
    const searchHistory = pushTemplateSearchHistory(
      this.data.searchHistory,
      value
    )
    writeSearchHistory(searchHistory)
    this.setData({ keyword: value, searchHistory })
    this.applyFilter()
  },

  onHistoryTap(e: any) {
    const keyword = String(e.currentTarget.dataset.keyword || '')
    if (!keyword) {
      return
    }
    this.setData({ keyword })
    this.applyFilter()
  },

  onClearHistory() {
    writeSearchHistory([])
    this.setData({ searchHistory: [] })
  },

  onRemoveHistory(e: any) {
    const keyword = String(e.currentTarget.dataset.keyword || '')
    if (!keyword) {
      return
    }
    const searchHistory = removeTemplateSearchHistory(
      this.data.searchHistory,
      keyword
    )
    writeSearchHistory(searchHistory)
    this.setData({ searchHistory })
  },

  onSelectCategory(e: any) {
    const id = e.currentTarget.dataset.id
    if (!id || id === this.data.activeCategory) {
      return
    }
    this.setData({ activeCategory: id })
    writeSavedCategory(id)
    this.applyFilter()
  },

  applyFilter() {
    const displayTemplates = filterTemplateItems(
      this.data.templates,
      this.data.keyword,
      this.data.activeCategory,
      this.data.onlyMissing
    )
    this.setData({ displayTemplates })
  },

  onToggleMissing() {
    this.setData({ onlyMissing: !this.data.onlyMissing }, () =>
      this.applyFilter()
    )
  },

  onImport() {
    if (this.data.adding) {
      wx.showToast({ title: '正在添加，稍等一下', icon: 'none' })
      return
    }
    navTo('/pages/dish-import/index')
  },

  onCustomAdd() {
    if (this.data.adding) {
      wx.showToast({ title: '正在添加，稍等一下', icon: 'none' })
      return
    }
    navTo('/pages/dish-edit/index')
  },

  async onAddOne(e: any) {
    if (this.data.adding) {
      wx.showToast({ title: '正在添加，稍等一下', icon: 'none' })
      return
    }
    const index = Number(e.currentTarget.dataset.index)
    const template = (this.data.templates || []).find(
      item => item.index === index
    )
    if (!template || template.exists) {
      return
    }
    if (template.categoryMissing) {
      wx.showToast({
        title: '这道模板的分类已删，先恢复分类再加',
        icon: 'none'
      })
      return
    }
    this.setData({
      adding: true,
      addingText: `正在添加：${template.name}`,
      lastErrorText: ''
    })
    let added = false
    try {
      await saveDish(templateToDishInput(template))
      added = true
      this.markTemplatesAdded([template.index])
      wx.showToast({ title: '已添加', icon: 'none' })
    } catch (err: any) {
      this.setData({
        lastErrorText: String((err && err.message) || err || '添加失败')
      })
      wx.showToast({
        title: String((err && err.message) || '添加失败').slice(0, 40),
        icon: 'none'
      })
    } finally {
      this.setData({ adding: false, addingText: '' })
    }
    if (added) {
      this.load()
    }
  },

  async onAddAll() {
    if (this.data.adding) {
      return
    }
    if (this.data.loading) {
      wx.showToast({ title: '模板还在加载，稍等一下', icon: 'none' })
      return
    }
    if (this.data.loadFailed && !(this.data.templates || []).length) {
      wx.showToast({ title: '模板没加载出来，先点重试', icon: 'none' })
      return
    }
    const templates = this.data.templates || []
    const missing = templates.filter(
      item => !item.exists && !item.categoryMissing
    )
    if (!missing.length) {
      const blocked = templates.filter(
        item => !item.exists && item.categoryMissing
      ).length
      wx.showToast({
        title: blocked
          ? `还有 ${blocked} 道分类已删，加不了`
          : '模板里的菜都加过了',
        icon: 'none'
      })
      return
    }
    this.setData({ adding: true, addingText: '准备添加…', lastErrorText: '' })
    let confirmed = false
    try {
      const res: any = await wx.showModal({
        title: `添加 ${missing.length} 道菜？`,
        content: '会按模板的价格和分类创建，添加后可以再修改。',
        confirmText: '添加',
        cancelText: '算了'
      })
      confirmed = Boolean(res && res.confirm)
    } catch (e) {
      confirmed = false
    }
    if (!confirmed) {
      this.setData({ adding: false, addingText: '' })
      return
    }
    let done = 0
    let lastError = ''
    const failed: string[] = []
    const addedIndexes: number[] = []
    for (const template of missing) {
      this.setData({ addingText: `正在添加：${template.name}` })
      try {
        await saveDish(templateToDishInput(template))
        done++
        addedIndexes.push(template.index)
      } catch (err: any) {
        failed.push(template.name)
        lastError = String((err && err.message) || err || '添加失败')
      }
    }
    this.markTemplatesAdded(addedIndexes)
    this.setData({
      adding: false,
      addingText: '',
      lastErrorText: lastError
    })
    if (failed.length) {
      const modal: any = wx.showModal({
        title: `已添加 ${done} 道`,
        content: `有 ${failed.length} 道没加上：${failed
          .slice(0, 6)
          .join('、')}${failed.length > 6 ? '…' : ''}。可以再点一次全部添加重试。`,
        showCancel: false,
        confirmText: '知道了'
      })
      if (modal && typeof modal.catch === 'function') {
        modal.catch(() => {})
      }
    } else {
      wx.showToast({ title: `已添加 ${done} 道菜`, icon: 'none' })
    }
    this.load()
  }
})
