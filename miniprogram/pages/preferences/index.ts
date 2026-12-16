import { getMyProfile, saveMyProfile } from '../../services/api'
import { dateInputString } from '../../utils/format'
import { backAfter } from '../../utils/nav'
import {
  buildProfileForm,
  buildSpecialHint,
  splitProfileList
} from '../../utils/preferences-view'

Page({
  data: {
    dislikesText: '',
    tastesText: '',
    address: '',
    birthday: '',
    anniversary: '',
    today: dateInputString(),
    specialHint: '',
    loading: true,
    loadFailed: false,
    saving: false
  },

  _loaded: false,
  _loadSeq: 0,

  onLoad() {
    this.load()
  },

  onShow() {
    const today = dateInputString()
    if (today !== this.data.today) {
      this.setData({ today })
    }
  },

  async load() {
    const seq = ++this._loadSeq
    this.setData({ loading: true, loadFailed: false })
    try {
      const profile = await getMyProfile()
      if (seq !== this._loadSeq) {
        return
      }
      this._loaded = true
      this.setData({
        ...buildProfileForm(profile, Date.now()),
        loading: false,
        loadFailed: false
      })
    } catch (e: any) {
      if (seq !== this._loadSeq) {
        return
      }
      this._loaded = false
      this.setData({ loading: false, loadFailed: true })
      wx.showToast({
        title: String((e && e.message) || '加载失败').slice(0, 40),
        icon: 'none'
      })
    }
  },

  onRetryLoad() {
    this.load()
  },

  onDislikes(e: any) {
    this.setData({ dislikesText: e.detail.value })
  },

  onTastes(e: any) {
    this.setData({ tastesText: e.detail.value })
  },

  onAddress(e: any) {
    this.setData({ address: e.detail.value })
  },

  onBirthday(e: any) {
    const birthday = String(e.detail.value || '')
    this.setData({
      birthday,
      specialHint: buildSpecialHint(birthday, this.data.anniversary, Date.now())
    })
  },

  onAnniversary(e: any) {
    const anniversary = String(e.detail.value || '')
    this.setData({
      anniversary,
      specialHint: buildSpecialHint(this.data.birthday, anniversary, Date.now())
    })
  },

  onClearBirthday() {
    this.setData({
      birthday: '',
      specialHint: buildSpecialHint('', this.data.anniversary, Date.now())
    })
  },

  onClearAnniversary() {
    this.setData({
      anniversary: '',
      specialHint: buildSpecialHint(this.data.birthday, '', Date.now())
    })
  },

  async onSave() {
    if (this.data.saving) {
      return
    }
    if (!this._loaded) {
      wx.showToast({ title: '档案还没加载好，点重试', icon: 'none' })
      return
    }
    this.setData({ saving: true })
    let saved = false
    try {
      await saveMyProfile({
        dislikes: splitProfileList(this.data.dislikesText),
        tastes: splitProfileList(this.data.tastesText),
        address: this.data.address.trim().slice(0, 60),
        birthday: this.data.birthday,
        anniversary: this.data.anniversary
      })
      saved = true
      wx.showToast({ title: '已保存', icon: 'none' })
      backAfter(500)
    } catch (e: any) {
      wx.showToast({
        title: String((e && e.message) || '保存失败').slice(0, 40),
        icon: 'none'
      })
    } finally {
      // 保存成功后保持锁住直到底部延迟返回生效，防止窗口内连点重复提交
      if (!saved) {
        this.setData({ saving: false })
      }
    }
  }
})
