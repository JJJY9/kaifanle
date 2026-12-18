import { getMe, getMyStats, initDb, getCoupons } from '../../services/api'
import { USE_CLOUD } from '../../config'
import { favorites } from '../../store/favorites'
import { syncEatenFromCloud } from '../../store/eaten'
import {
  EMPTY_PROFILE_STATS,
  countMyCoupons,
  formatErrorLogs,
  formatSyncTime,
  normalizeStatsView
} from '../../utils/profile-view'
import { navTo } from '../../utils/nav'

const LAST_SYNC_KEY = 'kfl_last_sync_v1'

function readLastSyncText(): string {
  try {
    return formatSyncTime(Number(wx.getStorageSync(LAST_SYNC_KEY) || 0))
  } catch (e) {
    return ''
  }
}

Page({
  data: {
    user: {
      name: '干饭人',
      motto: '今天也要好好吃饭',
      char: '饭'
    },
    stats: { ...EMPTY_PROFILE_STATS },
    cloudMode: USE_CLOUD,
    isAdmin: !USE_CLOUD,
    initialized: !USE_CLOUD,
    openid: '',
    entries: [] as any[],
    lastSyncText: ''
  },

  _loadSeq: 0,
  _loadedOnce: false,
  _actionBusy: false,
  _syncing: false,

  onLoad() {
    this.setData({
      entries: this.buildEntries(!USE_CLOUD, !USE_CLOUD)
    })
  },

  onShow() {
    const tabBar: any = (this as any).getTabBar
      ? (this as any).getTabBar()
      : null
    if (tabBar) {
      tabBar.setData({ selected: 2 })
    }
    this.setData({
      lastSyncText: readLastSyncText()
    })
    this.loadMe()
  },

  buildEntries(
    isAdmin: boolean,
    initialized: boolean,
    couponCount = 0
  ): any[] {
    const entries: any[] = [
      {
        key: 'wish',
        label: '许愿池',
        desc: '想吃什么，许个愿',
        icon: '愿',
        color: '#FF5C8A'
      },
      {
        key: 'coupon',
        label: '爱心券',
        desc: couponCount
          ? `有 ${couponCount} 张还没用`
          : '洗碗券、奶茶券、夸夸卡',
        icon: '券',
        color: '#FFD23F'
      },
      {
        key: 'reviews',
        label: '我的评价',
        desc: '吃过的每一顿和掌勺人的回复',
        icon: '评',
        color: '#2FBF71'
      },
      {
        key: 'favorites',
        label: '我的收藏',
        desc: '想再吃一次的菜',
        icon: '♡',
        color: '#FF5C8A'
      },
      {
        key: 'footprint',
        label: '干饭足迹',
        desc: '本月吃了多少、最爱哪道菜',
        icon: '饭',
        color: '#FF6B35'
      },
      {
        key: 'prefs',
        label: '口味与档案',
        desc: '忌口、口味、地址与重要日子',
        icon: '味',
        color: '#FF6B35'
      },
      {
        key: 'sync',
        label: '云同步',
        desc: '手动同步收藏与吃过记录',
        icon: '云',
        color: '#2FBF71'
      }
    ]

    if (isAdmin) {
      entries.push({
        key: 'kitchen',
        label: '厨房端',
        desc: '接单、上下架（管理员）',
        icon: '厨',
        color: '#2D9CFF'
      })
    }

    if (USE_CLOUD && !initialized) {
      entries.push({
        key: 'init',
        label: '云环境初始化',
        desc: '首次使用，写入默认菜单',
        icon: '云',
        color: '#FF6B35'
      })
    }

    if (USE_CLOUD && isAdmin) {
      entries.push({
        key: 'openid',
        label: '我的 openid',
        desc: '点一下复制，用于添加管理员',
        icon: 'ID',
        color: '#FFD23F'
      })
      entries.push({
        key: 'logs',
        label: '运行日志',
        desc: '最近的小程序报错，方便排查',
        icon: '记',
        color: '#FF5C8A'
      })
    }

    entries.push({
      key: 'recipes',
      label: '菜谱大全',
      desc: '每道菜怎么做，都在这里',
      icon: '谱',
      color: '#2D9CFF'
    })

    entries.push({
      key: 'privacy',
      label: '隐私与数据',
      desc: '我们怎么使用你的信息',
      icon: '隐',
      color: '#B8B8B8'
    })

    entries.push({
      key: 'about',
      label: '关于开饭咯',
      desc: 'v0.2.0 · 还在长大',
      icon: '关',
      color: '#2FBF71'
    })

    return entries
  },

  async loadMe() {
    const seq = ++this._loadSeq
    try {
      const [me, myStats, coupons] = await Promise.all([
        getMe(),
        getMyStats().catch(() => null),
        getCoupons().catch(() => [])
      ])
      if (seq !== this._loadSeq) {
        return
      }
      this._loadedOnce = true
      const couponCount = countMyCoupons(coupons, me.openid)
      this.setData({
        isAdmin: me.isAdmin,
        initialized: me.initialized,
        openid: me.openid,
        stats: normalizeStatsView(myStats, this.data.stats),
        entries: this.buildEntries(me.isAdmin, me.initialized, couponCount)
      })
    } catch (e) {
      if (seq !== this._loadSeq) {
        return
      }
      // 已经成功加载过时，一次网络抖动不该把厨房端入口和统计清掉
      if (this._loadedOnce) {
        return
      }
      // 云环境还没连上时，云模式下按「未初始化」处理；演示模式保持可用
      this.setData({
        isAdmin: !USE_CLOUD,
        initialized: !USE_CLOUD,
        openid: '',
        stats: { ...EMPTY_PROFILE_STATS },
        entries: this.buildEntries(!USE_CLOUD, !USE_CLOUD)
      })
    }
  },

  async onEntryTap(e: any) {
    const key = e.currentTarget.dataset.key

    if (key === 'wish') {
      navTo('/pages/wishes/index')
      return
    }

    if (key === 'prefs') {
      navTo('/pages/preferences/index')
      return
    }

    if (key === 'coupon') {
      navTo('/pages/coupons/index')
      return
    }

    if (key === 'reviews') {
      navTo('/pages/reviews/index')
      return
    }

    if (key === 'favorites') {
      navTo('/pages/favorites/index')
      return
    }

    if (key === 'footprint') {
      navTo('/pages/my-report/index')
      return
    }

    if (key === 'kitchen') {
      navTo('/pages/kitchen/index')
      return
    }

    if (key === 'init') {
      if (this._actionBusy) {
        return
      }
      this._actionBusy = true
      let confirmed = false
      try {
        const res: any = await wx.showModal({
          title: '初始化云数据库？',
          content: '会写入默认菜单，并把当前账号设为管理员。只需执行一次。',
          confirmText: '初始化',
          cancelText: '再等等'
        })
        confirmed = Boolean(res && res.confirm)
      } catch (err) {
        confirmed = false
      }
      if (!confirmed) {
        this._actionBusy = false
        return
      }
      wx.showLoading({ title: '初始化中…' })
      try {
        await initDb()
        wx.hideLoading()
        wx.showToast({ title: '初始化完成', icon: 'none' })
        this.loadMe()
      } catch (err: any) {
        wx.hideLoading()
        wx.showToast({
          title: String((err && err.message) || '初始化失败').slice(0, 40),
          icon: 'none'
        })
      } finally {
        this._actionBusy = false
      }
      return
    }

    if (key === 'openid') {
      if (!this.data.openid) {
        wx.showToast({ title: '还没连上云环境，稍后再试', icon: 'none' })
        return
      }
      wx.setClipboardData({
        data: this.data.openid,
        success: () => {
          wx.showToast({ title: 'openid 已复制', icon: 'none' })
        },
        fail: () => {
          wx.showToast({ title: '复制失败，再试一次', icon: 'none' })
        }
      })
      return
    }

    if (key === 'logs') {
      let logs: any = []
      try {
        logs = wx.getStorageSync('kfl_error_log')
      } catch (e) {
        logs = []
      }
      const text = formatErrorLogs(logs, Date.now())
      if (!text) {
        wx.showToast({ title: '没有报错记录，一切正常', icon: 'none' })
        return
      }
      wx.setClipboardData({
        data: text,
        success: () => {
          wx.showToast({ title: '报错记录已复制', icon: 'none' })
        },
        fail: () => {
          wx.showToast({ title: '复制失败，再试一次', icon: 'none' })
        }
      })
      return
    }

    if (key === 'sync') {
      if (this._syncing) {
        return
      }
      this._syncing = true
      wx.showLoading({ title: '同步中…' })
      try {
        const [favChanged, eatenChanged] = await Promise.all([
          favorites.syncFromCloud(true, true),
          syncEatenFromCloud(true, true)
        ])
        wx.hideLoading()
        const at = Date.now()
        try {
          wx.setStorageSync(LAST_SYNC_KEY, at)
        } catch (e) {
          // 忽略存储失败
        }
        this.setData({ lastSyncText: formatSyncTime(at) })
        wx.showToast({
          title: favChanged || eatenChanged ? '已同步云端更新' : '已是最新',
          icon: 'none'
        })
      } catch (err: any) {
        wx.hideLoading()
        wx.showToast({ title: '同步失败，稍后再试', icon: 'none' })
      } finally {
        this._syncing = false
      }
      return
    }

    if (key === 'privacy') {
      navTo('/pages/privacy/index')
      return
    }

    if (key === 'recipes') {
      navTo('/pages/recipe-list/index')
      return
    }

    if (key === 'about') {
      try {
        await wx.showModal({
          title: '开饭咯 v0.2.0',
          content: '一个只有一口锅的私厨点单小程序。她点单，你掌勺。',
          showCancel: false,
          confirmText: '好嘞'
        })
      } catch (err) {
        // 弹窗被系统打断时不处理
      }
      return
    }

    wx.showToast({ title: 'V1.1 上线，先忍忍', icon: 'none' })
  }
})
