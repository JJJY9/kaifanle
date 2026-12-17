import { countActiveCartLines, cart } from '../store/cart'
import { dateInputString } from '../utils/format'

Component({
  data: {
    selected: 0,
    cartCount: 0,
    // 弹层类浮层（规格弹层）打开时隐藏 tabBar：自定义 tabBar 渲染在页面 fixed 遮罩之上，
    // 不隐藏会盖住弹层底部操作栏
    hidden: false,
    list: [
      { pagePath: '/pages/home/index', text: '点餐' },
      { pagePath: '/pages/orders/index', text: '订单' },
      { pagePath: '/pages/profile/index', text: '我的' }
    ]
  },

  lifetimes: {
    attached() {
      // Component 顶层自定义字段会被框架忽略，运行时实例字段用 this as any 挂载
      ;(this as any)._unsub = cart.subscribe(lines => {
        const count = countActiveCartLines(lines, dateInputString())
        if (count !== this.data.cartCount) {
          this.setData({ cartCount: count })
        }
      })
    },
    detached() {
      const self = this as any
      if (self._unsub) {
        self._unsub()
        self._unsub = null
      }
    }
  },

  methods: {
    onSwitch(e: any) {
      const index = Number(e.currentTarget.dataset.index)
      const path = e.currentTarget.dataset.path
      if (!path || index === this.data.selected) {
        return
      }
      wx.switchTab({ url: String(path) })
    }
  }
})
