import type { WishStatus } from '../../services/types'
import {
  createWish,
  deleteWish,
  getMe,
  getWishes,
  updateWish
} from '../../services/api'
import { normalizePlanDate } from '../../utils/wish-date'
import { buildWishView, filterWishView } from '../../utils/wish-view'

const REPLY_PHRASES = ['收到，安排上', '周末给你做', '再等等我']

function errText(err: any, fallback: string): string {
  return String((err && err.message) || fallback).slice(0, 40)
}

Page({
  data: {
    wishes: [] as any[],
    display: [] as any[],
    filter: 'all' as 'all' | WishStatus,
    filters: [] as any[],
    content: '',
    presets: ['想吃火锅', '想喝奶茶', '想吃甜品'],
    isAdmin: false,
    loading: true,
    loadFailed: false,
    submitting: false,
    actionBusy: false,
    deletingId: ''
  },

  _loadSeq: 0,
  _actionBusy: false,

  onShow() {
    this.load()
  },

  onPullDownRefresh() {
    this.load().then(() => wx.stopPullDownRefresh())
  },

  applyWishList(rawWishes: any[]) {
    const view = buildWishView(rawWishes, Date.now())
    this.setData(
      { wishes: view.wishes, filters: view.filters },
      () => this.applyFilter()
    )
  },

  async load() {
    const seq = ++this._loadSeq
    try {
      const [me, wishes] = await Promise.all([getMe(), getWishes()])
      if (seq !== this._loadSeq) {
        return
      }
      const view = buildWishView(wishes, Date.now())
      this.setData(
        {
          wishes: view.wishes,
          filters: view.filters,
          isAdmin: Boolean(me && me.isAdmin),
          loading: false,
          loadFailed: false
        },
        () => this.applyFilter()
      )
    } catch (e: any) {
      if (seq !== this._loadSeq) {
        return
      }
      if (this.data.wishes.length) {
        // 已有列表时刷新失败只轻提示，不清空已加载的愿望
        this.setData({ loading: false })
        wx.showToast({
          title: '刷新失败，稍后再试',
          icon: 'none'
        })
      } else {
        this.setData({ loading: false, loadFailed: true })
      }
    }
  },

  onRetryLoad() {
    this.setData({ loading: true, loadFailed: false })
    this.load()
  },

  applyFilter() {
    this.setData({
      display: filterWishView(this.data.wishes, this.data.filter)
    })
  },

  onFilter(e: any) {
    const raw = String(e.currentTarget.dataset.filter || '')
    const filter =
      raw === 'pending' || raw === 'planned' || raw === 'done'
        ? raw
        : 'all'
    if (filter === this.data.filter) {
      return
    }
    this.setData({ filter }, () => this.applyFilter())
  },

  onContent(e: any) {
    this.setData({ content: String((e && e.detail && e.detail.value) || '') })
  },

  onPreset(e: any) {
    this.setData({
      content: String((e && e.currentTarget && e.currentTarget.dataset.text) || '')
    })
  },

  // 管理员/撤回等操作共用一把忙锁：从弹确认框之前就占住，
  // 避免连点弹出多个弹窗，或「安排/吃上了/回一句/删除」互相抢跑
  beginAction(): boolean {
    if (this._actionBusy) {
      return false
    }
    this._actionBusy = true
    this.setData({ actionBusy: true })
    return true
  },

  endAction() {
    this._actionBusy = false
    this.setData({ actionBusy: false })
  },

  removeLocalWish(id: string) {
    const remaining = (this.data.wishes || []).filter(
      (wish: any) => wish.id !== id
    )
    this.applyWishList(remaining)
  },

  async onSubmit() {
    if (this.data.submitting) {
      return
    }
    const content = String(this.data.content || '').trim()
    if (!content) {
      wx.showToast({ title: '先写点什么', icon: 'none' })
      return
    }
    this.setData({ submitting: true })
    try {
      await createWish(content)
      this.setData({ content: '' })
      wx.showToast({ title: '许愿成功', icon: 'none' })
      await this.load()
    } catch (e: any) {
      wx.showToast({
        title: errText(e, '许愿失败'),
        icon: 'none'
      })
    } finally {
      this.setData({ submitting: false })
    }
  },

  onWishActionsLongpress() {
    // 按钮区的长按不冒泡到卡片，避免误触发按卡复制
  },

  onGoHome() {
    wx.switchTab({ url: '/pages/home/index' })
  },

  onCopyWish(e: any) {
    const id = String((e.currentTarget && e.currentTarget.dataset.id) || '')
    const wish = (this.data.display || []).find((item: any) => item.id === id)
    if (!wish) {
      return
    }
    const lines = [`【许愿】${wish.content}`]
    const statusLine = [`状态：${wish.statusText || ''}`]
    if (wish.plannedDate) {
      statusLine.push(`安排 ${wish.plannedDate}`)
    }
    lines.push(statusLine.join(' · '))
    if (wish.reply) {
      lines.push(`掌勺人回复：${wish.reply}`)
    }
    wx.setClipboardData({
      data: lines.join('\n'),
      success: () => wx.showToast({ title: '愿望已复制', icon: 'none' })
    })
  },

  async onPlan(e: any) {
    if (!this.beginAction()) {
      return
    }
    try {
      const id = String((e && e.currentTarget && e.currentTarget.dataset.id) || '')
      if (!id) {
        return
      }
      let res: any
      try {
        res = await wx.showModal({
          title: '安排这个愿望',
          editable: true,
          placeholderText: '比如：明天晚餐',
          confirmText: '安排',
          cancelText: '再想想'
        })
      } catch (err) {
        return
      }
      if (!res || !res.confirm) {
        return
      }
      const plannedDate = normalizePlanDate(String(res.content || ''))
      if (!plannedDate) {
        wx.showToast({
          title: '请填日期，比如 2026-11-09 或「明天」',
          icon: 'none'
        })
        return
      }
      await updateWish({ id, status: 'planned', plannedDate })
      wx.showToast({ title: '已安排', icon: 'none' })
      await this.load()
    } catch (err: any) {
      wx.showToast({
        title: errText(err, '操作失败'),
        icon: 'none'
      })
    } finally {
      this.endAction()
    }
  },

  async onDone(e: any) {
    if (!this.beginAction()) {
      return
    }
    try {
      const id = String((e && e.currentTarget && e.currentTarget.dataset.id) || '')
      if (!id) {
        return
      }
      await updateWish({ id, status: 'done' })
      wx.showToast({ title: '记下了', icon: 'none' })
      await this.load()
    } catch (err: any) {
      wx.showToast({
        title: errText(err, '操作失败'),
        icon: 'none'
      })
    } finally {
      this.endAction()
    }
  },

  async onDeleteWish(e: any) {
    if (!this.beginAction()) {
      return
    }
    const id = String((e && e.currentTarget && e.currentTarget.dataset.id) || '')
    if (!id) {
      this.endAction()
      return
    }
    this.setData({ deletingId: id })
    try {
      let res: any
      try {
        res = await wx.showModal({
          title: '撤回这个愿望？',
          content: '撤回后就从许愿池里消失了。',
          confirmText: '撤回',
          cancelText: '留着'
        })
      } catch (err) {
        return
      }
      if (!res || !res.confirm) {
        return
      }
      try {
        await deleteWish(id)
        wx.showToast({ title: '已撤回', icon: 'none' })
        // 先本地移除再静默刷新，刷新失败也不会残留已删掉的愿望
        this.removeLocalWish(id)
        await this.load()
      } catch (err: any) {
        wx.showToast({
          title: errText(err, '撤回失败'),
          icon: 'none'
        })
      }
    } finally {
      this.setData({ deletingId: '' })
      this.endAction()
    }
  },

  onMakeDish(e: any) {
    const name = String(
      (e && e.currentTarget && e.currentTarget.dataset.content) || ''
    )
      .trim()
      .slice(0, 12)
    if (!name) {
      return
    }
    const url = '/pages/dish-edit/index?name=' + encodeURIComponent(name)
    wx.navigateTo({
      url,
      fail: () => {
        wx.redirectTo({ url })
      }
    })
  },

  async onReply(e: any) {
    if (!this.beginAction()) {
      return
    }
    try {
      const id = String((e && e.currentTarget && e.currentTarget.dataset.id) || '')
      if (!id) {
        return
      }
      const wish = (this.data.wishes || []).find((item: any) => item.id === id)
      let draft = wish && wish.reply ? String(wish.reply) : ''
      if (!draft) {
        try {
          const sheet: any = await wx.showActionSheet({
            itemList: REPLY_PHRASES.concat('自己写')
          })
          const index = Number(sheet && sheet.tapIndex)
          if (Number.isInteger(index) && index >= 0 && index < REPLY_PHRASES.length) {
            draft = REPLY_PHRASES[index]
          }
        } catch (err) {
          return
        }
      }
      let res: any
      try {
        res = await wx.showModal({
          title: '回一句',
          editable: true,
          content: draft,
          placeholderText: '比如：周末给你做！',
          confirmText: '回复',
          cancelText: '算了'
        })
      } catch (err) {
        return
      }
      if (!res || !res.confirm) {
        return
      }
      const reply = String(res.content || '').trim().slice(0, 50)
      if (!reply) {
        wx.showToast({ title: '没写内容', icon: 'none' })
        return
      }
      await updateWish({ id, reply })
      wx.showToast({ title: '已回复', icon: 'none' })
      await this.load()
    } catch (err: any) {
      wx.showToast({
        title: errText(err, '回复失败'),
        icon: 'none'
      })
    } finally {
      this.endAction()
    }
  }
})
