import {
  claimCoupon,
  createCoupon,
  deleteCoupon,
  getCoupons,
  getMe,
  releaseCoupon,
  useCoupon
} from '../../services/api'
import { buildCouponView } from '../../utils/coupon-view'

type BusyKey = 'usingId' | 'releasingId' | 'deletingId'

Page({
  data: {
    coupons: [] as any[],
    isAdmin: false,
    openid: '',
    loading: true,
    loadFailed: false,
    newTitle: '',
    newNote: '',
    presetTitles: ['洗碗券', '奶茶券', '夸夸卡'],
    expiryOptions: [
      { label: '永久有效', days: 0 },
      { label: '7 天', days: 7 },
      { label: '30 天', days: 30 }
    ],
    expiryDays: 0,
    creating: false,
    claimingId: '',
    usingId: '',
    releasingId: '',
    deletingId: '',
    expiringCount: 0
  },

  _loadSeq: 0,
  _loadedOnce: false,

  onShow() {
    this.load(this._loadedOnce)
  },

  async load(silent = false) {
    const isSilent = Boolean(silent)
    const seq = ++this._loadSeq
    if (!isSilent) {
      this.setData({ loading: true, loadFailed: false })
    }
    try {
      const [me, coupons] = await Promise.all([getMe(), getCoupons()])
      if (seq !== this._loadSeq) {
        return
      }
      const openid = String((me && me.openid) || '')
      const view = buildCouponView(coupons, openid, Date.now())
      this._loadedOnce = true
      this.setData({
        coupons: view.coupons,
        expiringCount: view.expiringCount,
        isAdmin: Boolean(me && me.isAdmin),
        openid,
        loading: false,
        loadFailed: false
      })
    } catch (e: any) {
      if (seq !== this._loadSeq) {
        return
      }
      if (isSilent) {
        // 静默刷新失败保留已有列表，只轻提示，不把页面切成错误态
        wx.showToast({
          title: String((e && e.message) || '加载失败').slice(0, 40),
          icon: 'none'
        })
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
    this.load(false)
  },

  onTitle(e: any) {
    if (this.data.creating) {
      return
    }
    this.setData({ newTitle: e.detail.value })
  },

  onPresetTitle(e: any) {
    if (this.data.creating) {
      return
    }
    this.setData({ newTitle: e.currentTarget.dataset.title })
  },

  onExpiry(e: any) {
    if (this.data.creating) {
      return
    }
    this.setData({ expiryDays: Number(e.currentTarget.dataset.days) || 0 })
  },

  onNote(e: any) {
    if (this.data.creating) {
      return
    }
    this.setData({ newNote: e.detail.value })
  },

  onBusy(): boolean {
    return Boolean(
      this.data.claimingId ||
        this.data.usingId ||
        this.data.releasingId ||
        this.data.deletingId
    )
  },

  async onCreate() {
    if (this.data.creating) {
      return
    }
    const title = this.data.newTitle.trim()
    if (!title) {
      wx.showToast({ title: '给券起个名字', icon: 'none' })
      return
    }
    if (title.length > 20) {
      wx.showToast({ title: '券名最多 20 个字', icon: 'none' })
      return
    }
    this.setData({ creating: true })
    try {
      await createCoupon({
        title,
        note: this.data.newNote.trim(),
        expiresInDays: this.data.expiryDays
      })
      this.setData({ newTitle: '', newNote: '' })
      wx.showToast({ title: '发好啦', icon: 'none' })
      await this.load(true)
    } catch (e: any) {
      wx.showToast({
        title: String((e && e.message) || '发券失败').slice(0, 40),
        icon: 'none'
      })
    } finally {
      this.setData({ creating: false })
    }
  },

  async onClaim(e: any) {
    if (this.onBusy()) {
      return
    }
    const id = String((e && e.currentTarget && e.currentTarget.dataset.id) || '')
    if (!id) {
      return
    }
    this.setData({ claimingId: id })
    try {
      await claimCoupon(id)
      wx.showToast({ title: '收下了', icon: 'none' })
      await this.load(true)
    } catch (err: any) {
      wx.showToast({
        title: String((err && err.message) || '领取失败').slice(0, 40),
        icon: 'none'
      })
    } finally {
      this.setData({ claimingId: '' })
    }
  },

  // 二次确认类操作：确认框弹出前就占住全局忙锁，避免连点弹两次框、
  // 或确认期间又点同一张券的「用掉/退回/删除」互相抢跑
  async confirmedAction(
    e: any,
    busyKey: BusyKey,
    modal: {
      title: string
      content: string
      confirmText: string
      cancelText: string
    },
    run: (id: string) => Promise<any>,
    successText: string,
    failText: string
  ) {
    if (this.onBusy()) {
      return
    }
    const id = String((e && e.currentTarget && e.currentTarget.dataset.id) || '')
    if (!id) {
      return
    }
    this.setData({ [busyKey]: id } as any)
    let confirmed = false
    try {
      const res: any = await wx.showModal(modal)
      confirmed = Boolean(res && res.confirm)
    } catch (err) {
      this.setData({ [busyKey]: '' } as any)
      return
    }
    if (!confirmed) {
      this.setData({ [busyKey]: '' } as any)
      return
    }
    try {
      await run(id)
      wx.showToast({ title: successText, icon: 'none' })
      await this.load(true)
    } catch (err: any) {
      wx.showToast({
        title: String((err && err.message) || failText).slice(0, 40),
        icon: 'none'
      })
    } finally {
      this.setData({ [busyKey]: '' } as any)
    }
  },

  onUse(e: any) {
    return this.confirmedAction(
      e,
      'usingId',
      {
        title: '用掉这张券？',
        content: '用完就没有啦，确定现在用吗？',
        confirmText: '用掉',
        cancelText: '再留着'
      },
      id => useCoupon(id),
      '已用掉',
      '操作失败'
    )
  },

  onRelease(e: any) {
    return this.confirmedAction(
      e,
      'releasingId',
      {
        title: '退回这张券？',
        content: '退回券池后别人可以领，确定吗？',
        confirmText: '退回',
        cancelText: '再留着'
      },
      id => releaseCoupon(id),
      '已退回券池',
      '操作失败'
    )
  },

  onDelete(e: any) {
    return this.confirmedAction(
      e,
      'deletingId',
      {
        title: '删除这张券？',
        content: '删除后不可恢复。',
        confirmText: '删除',
        cancelText: '再想想'
      },
      id => deleteCoupon(id),
      '已删除',
      '删除失败'
    )
  }
})
