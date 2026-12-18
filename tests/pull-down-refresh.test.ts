import { test } from 'node:test'
import assert from 'node:assert/strict'

declare const require: any
declare const __dirname: string

const fs = require('fs')
const path = require('path')
const ROOT = path.resolve(__dirname, '..', '..')
const MINI = path.join(ROOT, 'miniprogram')
const refresh = require('../../scripts/pull-down-refresh')

test('.then 回调里调用 stopPullDownRefresh 且前面没有 .catch 兜底时报错并带行号', () => {
  const bad = `Page({
  onPullDownRefresh() {
    this.load().then(() => wx.stopPullDownRefresh())
  }
})`
  const problems = refresh.checkRefreshStop(bad)
  assert.equal(problems.length, 1)
  assert.ok(problems[0].includes('onPullDownRefresh 第 3 行'))
  assert.ok(problems[0].includes('wx.stopPullDownRefresh'))
  assert.ok(problems[0].includes('.catch'))
})

test('安全写法不报错：.catch 兜底后的 .then、.finally、双参 .then、末尾 .catch 也停、同步调用', () => {
  const good = `Page({
  onPullDownRefresh() {
    this.load().catch(() => {}).then(() => wx.stopPullDownRefresh())
  }
})
Page({
  async onPullDownRefresh() {
    await this.load()
  }
})
Page({
  onPullDownRefresh() {
    this.load()
      .catch(() => false)
      .then(() => wx.stopPullDownRefresh())
  }
})
Page({
  onPullDownRefresh() {
    this.load()
      .catch(() => {})
      .then(() => this.refreshList())
      .catch(() => {})
      .then(() => wx.stopPullDownRefresh())
  }
})
Page({
  onPullDownRefresh() {
    this.load().finally(() => wx.stopPullDownRefresh())
  }
})
Page({
  onPullDownRefresh() {
    this.load().then(
      () => wx.stopPullDownRefresh(),
      () => wx.stopPullDownRefresh()
    )
  }
})
Page({
  onPullDownRefresh() {
    this.load()
      .then(() => wx.stopPullDownRefresh())
      .catch(() => wx.stopPullDownRefresh())
  }
})
Page({
  onPullDownRefresh() {
    this.load()
    wx.stopPullDownRefresh()
  }
})`
  assert.deepEqual(refresh.checkRefreshStop(good), [])
})

test('中间隔了 .then 的链、只有失败分支 stop、只写 .catch、catch 重新抛出都要报错', () => {
  // .catch 在更早的链节点上，兜不住后面 .then 回调抛错
  const laterThen = `Page({
  onPullDownRefresh() {
    this.load()
      .catch(() => {})
      .then(() => this.refresh())
      .then(() => wx.stopPullDownRefresh())
  }
})`
  assert.equal(refresh.checkRefreshStop(laterThen).length, 1)

  // 只有 onRejected（第二参）里 stop，成功时不停止
  const onlyReject = `Page({
  onPullDownRefresh() {
    this.load().then(null, () => wx.stopPullDownRefresh())
  }
})`
  const p1 = refresh.checkRefreshStop(onlyReject)
  assert.equal(p1.length, 1)
  assert.ok(p1[0].includes('失败分支'))

  // 只有 .catch 里 stop，成功时不停止
  const onlyCatch = `Page({
  onPullDownRefresh() {
    this.load().catch(() => wx.stopPullDownRefresh())
  }
})`
  const p2 = refresh.checkRefreshStop(onlyCatch)
  assert.equal(p2.length, 1)
  assert.ok(p2[0].includes('.catch'))

  // .then 后的 .catch 不 stop，失败时仍不收起
  const catchNoStop = `Page({
  onPullDownRefresh() {
    this.load()
      .then(() => wx.stopPullDownRefresh())
      .catch(() => {})
  }
})`
  assert.equal(refresh.checkRefreshStop(catchNoStop).length, 1)

  // .catch 重新 throw 等于没兜住
  const rethrowCatch = `Page({
  onPullDownRefresh() {
    this.load()
      .catch(e => { throw e })
      .then(() => wx.stopPullDownRefresh())
  }
})`
  assert.equal(refresh.checkRefreshStop(rethrowCatch).length, 1)
})

test('async onPullDownRefresh：顶层 await 后直接 stop 报错；try/finally、catch 吞错后 stop 放行', () => {
  const topAwait = `Page({
  async onPullDownRefresh() {
    await this.load()
    wx.stopPullDownRefresh()
  }
})`
  const p0 = refresh.checkRefreshStop(topAwait)
  assert.equal(p0.length, 1)
  assert.ok(p0[0].includes('await'))
  assert.ok(p0[0].includes('第 4 行'))

  const good = `Page({
  async onPullDownRefresh() {
    try {
      await this.load()
    } finally {
      wx.stopPullDownRefresh()
    }
  }
})
Page({
  async onPullDownRefresh() {
    try {
      await this.load()
    } catch (e) {
      // 吞掉，下面统一收尾
    }
    wx.stopPullDownRefresh()
  }
})
Page({
  async onPullDownRefresh() {
    try {
      await this.load()
      this.setData({ done: true })
    } catch (e) {
      this.setData({ done: false })
      return
    } finally {
      wx.stopPullDownRefresh()
    }
  }
})`
  assert.deepEqual(refresh.checkRefreshStop(good), [])

  const tryAwaitUnprotected = `Page({
  async onPullDownRefresh() {
    try {
      await this.load()
      wx.stopPullDownRefresh()
    } catch (e) {
      wx.showToast({ title: '失败', icon: 'none' })
    }
  }
})`
  const p1 = refresh.checkRefreshStop(tryAwaitUnprotected)
  assert.equal(p1.length, 1)
  assert.ok(p1[0].includes('try'))

  const tryAwaitCatchRethrow = `Page({
  async onPullDownRefresh() {
    try {
      await this.load()
      wx.stopPullDownRefresh()
    } catch (e) {
      throw e
    }
  }
})`
  assert.equal(refresh.checkRefreshStop(tryAwaitCatchRethrow).length, 1)

  const catchOnlyStop = `Page({
  async onPullDownRefresh() {
    try {
      await this.load()
    } catch (e) {
      wx.stopPullDownRefresh()
    }
  }
})`
  const p2 = refresh.checkRefreshStop(catchOnlyStop)
  assert.equal(p2.length, 1)
  assert.ok(p2[0].includes('catch'))
})

test('注释/字符串里的假调用不算、没有 stop 交给 8.31、嵌套回调不误报、无 handler 返回空', () => {
  const masked = `Page({
  onPullDownRefresh() {
    // this.load().then(() => wx.stopPullDownRefresh())
    const tip = 'wx.stopPullDownRefresh()'
    this.load().then(() => {
      wx.showToast({ title: tip, icon: 'none' })
    })
  }
})`
  // 方法体里没有真正的 stop 调用，不归本检查管
  assert.deepEqual(refresh.checkRefreshStop(masked), [])

  const nestedCallback = `Page({
  onPullDownRefresh() {
    this.load()
    wx.showModal({
      title: '提示',
      success: () => {
        wx.stopPullDownRefresh()
      }
    })
  }
})`
  assert.deepEqual(refresh.checkRefreshStop(nestedCallback), [])

  const noHandler = `Page({
  onLoad() {
    this.load().then(() => wx.stopPullDownRefresh())
  }
})`
  assert.deepEqual(refresh.checkRefreshStop(noHandler), [])
})

test('真实仓库页面全部通过下拉刷新停止转圈检查', () => {
  const pagesDir = path.join(MINI, 'pages')
  let handlers = 0
  for (const name of fs.readdirSync(pagesDir)) {
    const file = path.join(pagesDir, name, 'index.ts')
    if (!fs.existsSync(file)) {
      continue
    }
    const source = fs.readFileSync(file, 'utf8')
    handlers += refresh.countPullDownRefreshHandlers(source)
    const problems = refresh.checkRefreshStop(source)
    assert.deepEqual(problems, [], `${name} 存在问题: ${problems.join('; ')}`)
  }
  assert.ok(handlers >= 10, `应至少扫描到 10 个 onPullDownRefresh，实际 ${handlers}`)
})
