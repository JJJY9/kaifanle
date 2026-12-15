import { favorites } from '../../store/favorites'
import { MAX_LINE_QTY, clampLineQty } from '../../utils/order-rules'
import {
  SKU_NOTE_MAX_LENGTH,
  SkuAddon,
  buildSkuSpecs,
  computeSkuPrice,
  normalizeSkuAddons,
  normalizeSkuBasePrice,
  normalizeSkuNote,
  normalizeSpicyLevels
} from '../../utils/sku'
import { getWindowInfoSafe } from '../../utils/system'

Component({
  properties: {
    visible: { type: Boolean, value: false },
    dish: { type: Object, value: null }
  },

  data: {
    spicyIndex: 0,
    spicyLevels: [] as string[],
    addons: [] as SkuAddon[],
    addonChecked: {} as Record<string, boolean>,
    note: '',
    noteMaxLength: SKU_NOTE_MAX_LENGTH,
    qty: 1,
    basePrice: 0,
    unitPrice: 0,
    totalPrice: 0,
    recipeLines: [] as string[],
    recipeOpen: false,
    favorite: false,
    imageFailed: false,
    // 滚动区高度上限（px）。部分机型内核不认 vh/flex 约束，
    // 内容一长（做法展开）会把底部「加购」顶出屏幕，这里用 px 兜底。
    bodyMaxHeight: 0,
    windowHeight: 0,
    // 键盘弹起时给 .sheet 的 max-height（px）：弹层被 mask 的 padding 顶到键盘上方后，
    // 高度必须同步缩到「视口 - 键盘」，否则顶部（含 × 关闭按钮）会被挤出屏幕
    sheetMaxHeight: 0,
    // 备注输入时的键盘高度（px），弹层整体上移避免盖住「加购」
    kbHeight: 0
  },

  attached() {
    this.measureBody()
  },

  observers: {
    'visible, dish': function (visible: boolean, dish: any) {
      if (visible && dish) {
        this.reset(dish)
      }
    }
  },

  methods: {
    measureBody() {
      let height = 0
      try {
        const info: any = getWindowInfoSafe()
        height = Number(info.windowHeight || info.screenHeight || 0)
      } catch (e) {
        height = 0
      }
      if (height > 0) {
        const bodyMaxHeight = Math.round(height * 0.46)
        if (
          bodyMaxHeight !== this.data.bodyMaxHeight ||
          height !== this.data.windowHeight
        ) {
          this.setData({ bodyMaxHeight, windowHeight: height })
        }
      }
    },

    reset(dish: any) {
      // 自定义组件属性里的空数组可能被序列化成对象，这里统一兜底；
      // 价格/加料在进入弹层时按服务端口径数值化，避免字符串拼接或 NaN 显示
      const spicyLevels = normalizeSpicyLevels(dish.spicyLevels)
      const addons = normalizeSkuAddons(dish.addons)
      const basePrice = normalizeSkuBasePrice(dish.price)
      const recipeLines = String(dish.recipe || '')
        .split('\n')
        .map((line: string) => line.trim())
        .filter(Boolean)
      this.setData({
        spicyIndex: 0,
        spicyLevels,
        addons,
        addonChecked: {},
        note: '',
        qty: 1,
        basePrice,
        unitPrice: basePrice,
        totalPrice: basePrice,
        recipeLines,
        recipeOpen: false,
        favorite: favorites.has(dish.id),
        imageFailed: false,
        kbHeight: 0,
        sheetMaxHeight: 0
      })
      if (!this.data.bodyMaxHeight) {
        this.measureBody()
      }
    },

    onImageError() {
      this.setData({ imageFailed: true })
    },

    recompute() {
      if (!this.data.dish) {
        return
      }
      const priced = computeSkuPrice(
        this.data.basePrice,
        this.data.addons,
        this.data.addonChecked,
        this.data.qty
      )
      this.setData({
        unitPrice: priced.unitPrice,
        totalPrice: priced.totalPrice
      })
    },

    onSpicy(e: any) {
      const index = Number(e.currentTarget.dataset.index)
      if (
        !Number.isInteger(index) ||
        index < 0 ||
        index >= this.data.spicyLevels.length
      ) {
        return
      }
      this.setData({ spicyIndex: index })
    },

    onToggleAddon(e: any) {
      const id = e.currentTarget.dataset.id
      const checked = { ...this.data.addonChecked }
      checked[id] = !checked[id]
      this.setData({ addonChecked: checked }, () => this.recompute())
    },

    onNote(e: any) {
      this.setData({ note: e.detail.value })
    },

    onNoteFocus(e: any) {
      this.applyKeyboard(Number((e.detail && e.detail.height) || 0))
    },

    onNoteBlur() {
      this.applyKeyboard(0)
    },

    onNoteKb(e: any) {
      this.applyKeyboard(Number((e.detail && e.detail.height) || 0))
    },

    applyKeyboard(rawHeight: number) {
      const kbHeight = rawHeight > 0 ? Math.round(rawHeight) : 0
      const windowHeight = this.data.windowHeight || 0
      const sheetMaxHeight =
        kbHeight > 0 && windowHeight > 0
          ? Math.max(160, Math.round(windowHeight - kbHeight - 16))
          : 0
      if (
        kbHeight === this.data.kbHeight &&
        sheetMaxHeight === this.data.sheetMaxHeight
      ) {
        return
      }
      this.setData({ kbHeight, sheetMaxHeight })
    },

    onToggleRecipe() {
      this.setData({ recipeOpen: !this.data.recipeOpen })
    },

    onToggleFavorite() {
      const dish = this.data.dish
      if (!dish) {
        return
      }
      const favorite = favorites.toggle(dish.id)
      this.setData({ favorite })
      wx.showToast({
        title: favorite ? '已收藏' : '已取消收藏',
        icon: 'none'
      })
    },

    onMinus() {
      if (this.data.qty <= 1) {
        return
      }
      this.setData({ qty: this.data.qty - 1 }, () => this.recompute())
    },

    onPlus() {
      if (this.data.qty >= MAX_LINE_QTY) {
        return
      }
      this.setData({ qty: this.data.qty + 1 }, () => this.recompute())
    },

    onClose() {
      this.triggerEvent('close')
    },

    noop() {},

    onConfirm() {
      const dish = this.data.dish
      if (!dish) {
        return
      }
      const qty = clampLineQty(this.data.qty)
      const priced = computeSkuPrice(
        this.data.basePrice,
        this.data.addons,
        this.data.addonChecked,
        qty
      )
      const specs = buildSkuSpecs(
        this.data.spicyLevels,
        this.data.spicyIndex,
        this.data.addons,
        this.data.addonChecked
      )
      this.triggerEvent('add', {
        line: {
          key: '',
          dishId: dish.id,
          name: dish.name,
          price: priced.unitPrice,
          qty,
          specs,
          note: normalizeSkuNote(this.data.note),
          color: dish.color
        }
      })
    }
  }
})
