import type { Dish } from '../../services/types'
import { getCategories, getDishes } from '../../services/api'
import { favorites } from '../../store/favorites'
import { getLastEatenMap, eatenText } from '../../store/eaten'
import { formatDate } from '../../utils/format'
import { saveImageToAlbum } from '../../utils/save-image'
import { fitTextByWidth } from '../../utils/canvas-text'
import { getPixelRatio } from '../../utils/system'
import { navTo } from '../../utils/nav'

const POSTER_THEMES = [
  { name: '樱花粉', header: '#FF5C8A', row: '#FFF7DA', accent: '#FF6B35' },
  { name: '天空蓝', header: '#2D9CFF', row: '#EAF4FF', accent: '#FF6B35' },
  { name: '抹茶绿', header: '#2FBF71', row: '#E8F8EE', accent: '#FF6B35' }
]

function themeName(index: number): string {
  const theme = POSTER_THEMES[index] || POSTER_THEMES[0]
  return theme.name
}

const FAVORITES_VIEW_KEY = 'kfl_favorites_view_v1'
const POSTER_THEME_KEY = 'kfl_favorites_poster_theme_v1'

function readPosterTheme(): number {
  try {
    const index = Number(wx.getStorageSync(POSTER_THEME_KEY))
    return Number.isInteger(index) && index >= 0 && index < POSTER_THEMES.length
      ? index
      : 0
  } catch (e) {
    return 0
  }
}

function writePosterTheme(index: number) {
  try {
    wx.setStorageSync(POSTER_THEME_KEY, index)
  } catch (e) {
    // 忽略存储失败
  }
}

function readFavoritesView(): { sort: string; category: string } {
  try {
    const raw = wx.getStorageSync(FAVORITES_VIEW_KEY)
    const data = raw ? JSON.parse(raw) : null
    const sort = data && data.sort
    const category = data && data.category
    return {
      sort: sort === 'price' || sort === 'eaten' ? sort : 'recent',
      category: typeof category === 'string' && category ? category : 'all'
    }
  } catch (e) {
    return { sort: 'recent', category: 'all' }
  }
}

function writeFavoritesView(sort: string, category: string) {
  try {
    wx.setStorageSync(
      FAVORITES_VIEW_KEY,
      JSON.stringify({ sort, category })
    )
  } catch (e) {
    // 忽略存储失败
  }
}

Page({
  data: {
    loading: true,
    error: '',
    allFavorites: [] as Dish[],
    display: [] as Dish[],
    displayGroups: [] as any[],
    categoryChips: [] as any[],
    keyword: '',
    count: 0,
    sort: 'recent' as 'recent' | 'price' | 'eaten',
    categories: [] as any[],
    category: 'all',
    emptyTitle: '没搜到',
    emptyDesc: '换个菜名试试',
    posterMaking: false,
    posterPath: '',
    posterThemeIndex: 0,
    posterThemeName: '樱花粉'
  },

  _unsub: null as null | (() => void),
  _lastRandomId: '',
  _loadSeq: 0,

  onLoad() {
    const view = readFavoritesView()
    const posterThemeIndex = readPosterTheme()
    this.setData({
      sort: view.sort as any,
      category: view.category,
      posterThemeIndex,
      posterThemeName: themeName(posterThemeIndex)
    })
    this._unsub = favorites.subscribe(() => {
      this.syncFavoriteFlags()
    })
  },

  // 收藏变化时先按本地 store 立即收敛已展示的列表（取消收藏的菜马上消失），
  // 新增的收藏等 onShow/下拉刷新重载菜品时补齐
  syncFavoriteFlags() {
    const all = this.data.allFavorites || []
    const next = all.filter((dish: any) => favorites.has(dish.id))
    if (next.length === all.length) {
      if (this.data.posterPath) {
        this.setData({ posterPath: '' })
      }
      return
    }
    this.setData(
      { allFavorites: next, count: next.length, posterPath: '' },
      () => this.applyFilter()
    )
  },

  onShow() {
    this.loadDishes()
    favorites
      .syncFromCloud(true)
      .then(changed => {
        if (changed) {
          this.loadDishes()
        }
      })
      .catch(() => {})
  },

  onPullDownRefresh() {
    favorites
      .syncFromCloud(true)
      .catch(() => false)
      .then(() => this.loadDishes())
      .catch(() => {})
      .then(() => wx.stopPullDownRefresh())
  },

  onUnload() {
    if (this._unsub) {
      this._unsub()
      this._unsub = null
    }
  },

  async loadDishes() {
    const seq = ++this._loadSeq
    try {
      const [dishes, categoryResult] = await Promise.all([
        getDishes(),
        getCategories()
          .then(list => ({ ok: true, list: list || [] }))
          .catch(() => ({ ok: false, list: [] as any[] }))
      ])
      if (seq !== this._loadSeq) {
        return
      }
      const dishMap: Record<string, any> = {}
      dishes.forEach(dish => {
        dishMap[dish.id] = dish
      })
      const eatenMap = getLastEatenMap()
      // 收藏 id 按收藏先后追加，倒序即最近收藏在前
      const allFavorites = favorites
        .getIds()
        .slice()
        .reverse()
        .map(id => {
          const dish = dishMap[id]
          if (!dish) {
            return null
          }
          const at = favorites.getTime(id)
          return {
            ...dish,
            favoritedAt: at,
            favoritedText: at ? formatDate(at) : '较早',
            lastEatenText: eatenText(Number(eatenMap[dish.id] || 0))
          }
        })
        .filter(Boolean)
      // 分类读取失败时不能把用户记住的分类当成「已删除」重置成全部
      const categories = categoryResult.ok
        ? categoryResult.list
        : this.data.categories || []
      const nextCategory =
        this.data.category === 'all' ||
        !categoryResult.ok ||
        categories.some((category: any) => category.id === this.data.category)
          ? this.data.category
          : 'all'
      if (nextCategory !== this.data.category) {
        writeFavoritesView(this.data.sort, nextCategory)
      }
      this.setData(
        {
          allFavorites,
          count: allFavorites.length,
          categories,
          category: nextCategory,
          loading: false,
          error: '',
          posterPath: ''
        },
        () => this.applyFilter()
      )
    } catch (e: any) {
      if (seq !== this._loadSeq) {
        return
      }
      this.setData({
        loading: false,
        error: String((e && e.message) || '收藏加载失败').slice(0, 60)
      })
    }
  },

  onSearch(e: any) {
    this.setData({ keyword: String(e.detail.value || '') }, () =>
      this.applyFilter()
    )
  },

  onClearSearch() {
    this.setData({ keyword: '' }, () => this.applyFilter())
  },

  applyFilter() {
    const keyword = String(this.data.keyword || '')
      .trim()
      .toLowerCase()
    const categoryNames: Record<string, string> = {}
    ;(this.data.categories || []).forEach((category: any) => {
      categoryNames[category.id] = String(category.name || '')
    })
    const source =
      this.data.category === 'all'
        ? this.data.allFavorites
        : this.data.allFavorites.filter(
            dish => dish.categoryId === this.data.category
          )
    const matched = keyword
      ? source.filter(dish => {
          const tags = Array.isArray(dish.tags) ? dish.tags.join(' ') : ''
          const ingredients = Array.isArray((dish as any).ingredients)
            ? (dish as any).ingredients.join(' ')
            : ''
          return (
            `${dish.name || ''} ${dish.desc || ''} ${
              categoryNames[dish.categoryId] || ''
            } ${tags} ${ingredients}`
              .toLowerCase()
              .indexOf(keyword) > -1
          )
        })
      : source.slice()
    const eatenMap = getLastEatenMap()
    const display =
      this.data.sort === 'price'
        ? matched.sort(
            (a, b) => (Number(a.price) || 0) - (Number(b.price) || 0)
          )
        : this.data.sort === 'eaten'
        ? matched.sort(
            (a: any, b: any) =>
              Number(eatenMap[b.id] || 0) - Number(eatenMap[a.id] || 0) ||
              Number(b.favoritedAt || 0) - Number(a.favoritedAt || 0)
          )
        : matched.sort(
            (a: any, b: any) =>
              Number(b.favoritedAt || 0) - Number(a.favoritedAt || 0)
          )
    const hasKeyword = Boolean(keyword)
    const categoryMeta: Record<string, { name: string; color: string }> = {}
    ;(this.data.categories || []).forEach((category: any) => {
      categoryMeta[category.id] = {
        name: String(category.name || ''),
        color: String(category.color || '#B8B8B8')
      }
    })
    const displayGroups: any[] = []
    const groupIndex: Record<string, number> = {}
    display.forEach(dish => {
      const rawCategoryId = String((dish as any).categoryId || 'other')
      const categoryId = categoryMeta[rawCategoryId] ? rawCategoryId : 'other'
      let index = groupIndex[categoryId]
      if (index === undefined) {
        const meta = categoryMeta[categoryId]
        index = displayGroups.length
        groupIndex[categoryId] = index
        displayGroups.push({
          id: categoryId,
          name: meta && meta.name ? meta.name : '其他',
          color: meta && meta.color ? meta.color : '#B8B8B8',
          dishes: []
        })
      }
      displayGroups[index].dishes.push(dish)
    })
    const allFavorites = this.data.allFavorites || []
    const categoryChips = [
      { id: 'all', name: '全部', count: allFavorites.length }
    ].concat(
      (this.data.categories || []).map((category: any) => ({
        id: category.id,
        name: category.name,
        count: allFavorites.filter(
          (dish: any) => dish.categoryId === category.id
        ).length
      }))
    )
    this.setData({
      display,
      displayGroups,
      categoryChips,
      emptyTitle: hasKeyword ? '没搜到' : '这个分类还没有收藏',
      emptyDesc: hasKeyword ? '换个菜名试试' : '换个分类看看'
    })
  },

  onCategory(e: any) {
    const category = String(e.currentTarget.dataset.id || 'all')
    if (category === this.data.category) {
      return
    }
    writeFavoritesView(this.data.sort, category)
    this.setData({ category }, () => this.applyFilter())
  },

  onSort(e: any) {
    const value = e.currentTarget.dataset.sort
    const sort =
      value === 'price' ? 'price' : value === 'eaten' ? 'eaten' : 'recent'
    if (sort === this.data.sort) {
      return
    }
    writeFavoritesView(sort, this.data.category)
    this.setData({ sort }, () => this.applyFilter())
  },

  onTapDish(e: any) {
    const id = e.currentTarget.dataset.id
    if (id) {
      const url = '/pages/recipe/index?id=' + id
      navTo(url)
    }
  },

  onLongPressDish(e: any) {
    const id = String((e.currentTarget && e.currentTarget.dataset.id) || '')
    if (!id || !favorites.has(id)) {
      return
    }
    // toggle 会触发订阅回调 syncFavoriteFlags，菜品立即从列表移除，无需再整页重载
    favorites.toggle(id)
    wx.showToast({ title: '已取消收藏', icon: 'none' })
  },

  onRandomFavorite() {
    // 只从当前筛选结果里挑，筛选后为空时提示调整，而不是悄悄忽略筛选
    const pool = this.data.display || []
    if (!pool.length) {
      wx.showToast({
        title: String(this.data.keyword || '').trim()
          ? '换个关键词再试'
          : this.data.category !== 'all'
          ? '换个分类看看'
          : '还没有收藏的菜',
        icon: 'none'
      })
      return
    }
    let pick = pool[Math.floor(Math.random() * pool.length)]
    if (pool.length > 1 && pick.id === this._lastRandomId) {
      const others = pool.filter((dish: Dish) => dish.id !== pick.id)
      pick = others[Math.floor(Math.random() * others.length)] || pick
    }
    this._lastRandomId = pick.id
    const url = '/pages/recipe/index?id=' + pick.id
    navTo(url)
  },

  onCopyList() {
    const list = (this.data.display || []).slice()
    if (!list.length) {
      wx.showToast({ title: '没有可复制的收藏', icon: 'none' })
      return
    }
    const lines = list.map(dish => `${dish.name} ¥${dish.price}`)
    wx.setClipboardData({
      data: [`【我的收藏】共 ${list.length} 道`].concat(lines).join('\n'),
      success: () => {
        wx.showToast({ title: '收藏清单已复制', icon: 'none' })
      }
    })
  },

  onGoHome() {
    wx.switchTab({ url: '/pages/home/index' })
  },

  async onClearAll() {
    if (!this.data.count) {
      return
    }
    let res: any = null
    try {
      res = await wx.showModal({
        title: '清空全部收藏？',
        content: '清空后可以重新收藏喜欢的菜。',
        confirmText: '清空',
        cancelText: '算了'
      })
    } catch (e) {
      return
    }
    if (!res || !res.confirm) {
      return
    }
    favorites.clear()
    this.setData(
      {
        allFavorites: [],
        display: [],
        displayGroups: [],
        count: 0,
        posterPath: ''
      },
      () => this.applyFilter()
    )
    wx.showToast({ title: '已清空收藏', icon: 'none' })
  },

  onRetry() {
    this.setData({ loading: true, error: '' })
    this.loadDishes()
  },

  onCyclePosterTheme() {
    const next =
      (Number(this.data.posterThemeIndex || 0) + 1) % POSTER_THEMES.length
    writePosterTheme(next)
    this.setData(
      {
        posterThemeIndex: next,
        posterThemeName: themeName(next),
        posterPath: ''
      },
      () => {
        wx.showToast({ title: `配色：${themeName(next)}`, icon: 'none' })
      }
    )
  },

  async onMakePoster() {
    if (this.data.posterMaking || !this.data.allFavorites.length) {
      return
    }
    this.setData({ posterMaking: true })
    try {
      const canvas: any = await new Promise((resolve, reject) => {
        wx.createSelectorQuery()
          .in(this)
          .select('#favoritesPoster')
          .fields({ node: true, size: true })
          .exec(res => {
            const node = res && res[0] && res[0].node
            if (node) {
              resolve(node)
            } else {
              reject(new Error('画布还没准备好'))
            }
          })
      })
      const dpr = getPixelRatio()
      const width = 600
      const height = 1080
      canvas.width = width * dpr
      canvas.height = height * dpr
      const ctx = canvas.getContext('2d')
      ctx.scale(dpr, dpr)
      const theme =
        POSTER_THEMES[this.data.posterThemeIndex % POSTER_THEMES.length] ||
        POSTER_THEMES[0]

      ctx.fillStyle = '#FFFDF6'
      ctx.fillRect(0, 0, width, height)
      ctx.strokeStyle = '#111111'
      ctx.lineWidth = 8
      ctx.strokeRect(24, 24, width - 48, height - 48)

      ctx.fillStyle = theme.header
      ctx.fillRect(24, 24, width - 48, 132)
      ctx.fillStyle = '#FFFFFF'
      ctx.textAlign = 'left'
      ctx.textBaseline = 'middle'
      ctx.font = 'bold 38px "PingFang SC", sans-serif'
      ctx.fillText('张饱饭堂 · 我的收藏', 48, 76)
      ctx.font = '23px "PingFang SC", sans-serif'
      ctx.fillText('想再吃一次的，都收在这里', 48, 120)
      ctx.textAlign = 'right'
      ctx.font = 'bold 30px "PingFang SC", sans-serif'
      ctx.fillText(`♡ ${this.data.allFavorites.length}`, width - 48, 76)

      const measure = (text: string) => ctx.measureText(text).width
      const items = this.data.allFavorites.slice(0, 8)
      items.forEach((dish, index) => {
        const y = 188 + index * 92
        if (index % 2 === 0) {
          ctx.fillStyle = theme.row
          ctx.fillRect(40, y, width - 80, 84)
        }
        ctx.fillStyle = dish.color || '#FFD23F'
        ctx.fillRect(48, y + 10, 64, 64)
        ctx.strokeStyle = '#111111'
        ctx.lineWidth = 3
        ctx.strokeRect(48, y + 10, 64, 64)
        ctx.fillStyle = '#111111'
        ctx.textAlign = 'center'
        ctx.font = '32px "PingFang SC", sans-serif'
        ctx.fillText(dish.emoji || dish.char || '🍽', 80, y + 43)

        const priceText = `¥${dish.price}`
        ctx.font = 'bold 28px "PingFang SC", sans-serif'
        const priceWidth = measure(priceText)
        const textMaxWidth = Math.max(80, width - 48 - priceWidth - 14 - 130)

        ctx.textAlign = 'left'
        ctx.fillStyle = '#111111'
        ctx.font = 'bold 26px "PingFang SC", sans-serif'
        ctx.fillText(
          fitTextByWidth(dish.name, textMaxWidth, measure),
          130,
          y + 32
        )
        ctx.fillStyle = '#5C5C5C'
        ctx.font = '20px "PingFang SC", sans-serif'
        const tags = Array.isArray(dish.tags) ? dish.tags : []
        const subText = tags.length
          ? tags.join(' · ')
          : String(dish.desc || '')
        ctx.fillText(fitTextByWidth(subText, textMaxWidth, measure), 130, y + 64)

        ctx.textAlign = 'right'
        ctx.fillStyle = theme.accent
        ctx.font = 'bold 28px "PingFang SC", sans-serif'
        ctx.fillText(priceText, width - 48, y + 42)
      })

      ctx.textAlign = 'left'
      if (this.data.allFavorites.length > 8) {
        ctx.fillStyle = '#5C5C5C'
        ctx.font = '21px "PingFang SC", sans-serif'
        ctx.fillText(
          `还有 ${this.data.allFavorites.length - 8} 道收藏没放进图里`,
          48,
          966
        )
      }
      ctx.fillStyle = '#5C5C5C'
      ctx.font = '22px "PingFang SC", sans-serif'
      ctx.fillText('她点单，你掌勺', 48, height - 52)
      ctx.textAlign = 'right'
      ctx.fillText('开饭咯', width - 48, height - 52)

      const path: string = await new Promise((resolve, reject) => {
        wx.canvasToTempFilePath({
          canvas,
          destWidth: canvas.width,
          destHeight: canvas.height,
          success: res => resolve(res.tempFilePath),
          fail: reject
        } as any)
      })
      this.setData({ posterMaking: false, posterPath: path })
      wx.showToast({ title: '收藏海报已生成', icon: 'none' })
    } catch (e: any) {
      this.setData({ posterMaking: false })
      wx.showToast({
        title: String((e && e.message) || '生成失败').slice(0, 40),
        icon: 'none'
      })
    }
  },

  onPreviewPoster() {
    const path = this.data.posterPath
    if (!path) {
      return
    }
    if (typeof (wx as any).showShareImageMenu === 'function') {
      ;(wx as any).showShareImageMenu({
        path,
        fail: () => {
          wx.previewImage({ urls: [path] })
        }
      })
      return
    }
    wx.previewImage({ urls: [path] })
  },

  onSavePoster() {
    const path = this.data.posterPath
    if (path) {
      saveImageToAlbum(path, '海报已保存')
    }
  },

  onShareAppMessage() {
    return {
      title: `我的收藏 · ${this.data.count} 道想再吃的菜`,
      path: '/pages/favorites/index'
    }
  },

  onShareTimeline() {
    return {
      title: `我的收藏 · ${this.data.count} 道想再吃的菜`,
      query: ''
    }
  }
})
