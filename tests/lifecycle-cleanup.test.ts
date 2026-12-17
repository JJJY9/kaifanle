import { test } from 'node:test'
import assert from 'node:assert/strict'

declare const require: any
declare const __dirname: string

const fs = require('fs')
const path = require('path')
const ROOT = path.resolve(__dirname, '..', '..')
const MINI = path.join(ROOT, 'miniprogram')
const cleanup = require('../../scripts/lifecycle-cleanup')

test('checkPullDownStop 校验 onPullDownRefresh 是否调用 stopPullDownRefresh', () => {
  // 正常：.then 里收起转圈
  assert.deepEqual(
    cleanup.checkPullDownStop(`
      Page({
        onPullDownRefresh() {
          this.load().then(() => wx.stopPullDownRefresh())
        }
      })
    `),
    []
  )
  // 漏调：转圈永不收起
  const missing = cleanup.checkPullDownStop(`
    Page({
      onPullDownRefresh() {
        this.load()
      }
    })
  `)
  assert.equal(missing.length, 1)
  assert.ok(missing[0].includes('stopPullDownRefresh'))
  // 注释/字符串里提到不算调用
  const fake = cleanup.checkPullDownStop(`
    Page({
      onPullDownRefresh() {
        // wx.stopPullDownRefresh()
        const tip = 'wx.stopPullDownRefresh()'
        this.load()
      }
    })
  `)
  assert.equal(fake.length, 1)
  // 没有定义该方法时不报
  assert.deepEqual(
    cleanup.checkPullDownStop(`Page({ onLoad() {} })`),
    []
  )
})

test('checkTimerCleanup 校验定时器创建与清理配对', () => {
  // 正常配对（含 setTimeout 与模块变量）
  assert.deepEqual(
    cleanup.checkTimerCleanup(`
      let syncTimer: any = null
      function schedule() {
        if (syncTimer) clearTimeout(syncTimer)
        syncTimer = setTimeout(() => {}, 100)
        if (syncTimer) clearTimeout(syncTimer)
      }
      Page({
        onShow() {
          this._eta = setInterval(() => {}, 1000)
        },
        onHide() {
          clearInterval(this._eta)
          this._eta = null
        }
      })
    `),
    []
  )
  // 从未清理
  const leaked = cleanup.checkTimerCleanup(`
    Page({
      onShow() {
        this._poll = setInterval(() => {}, 1000)
      }
    })
  `)
  assert.equal(leaked.length, 1)
  assert.ok(leaked[0].includes('this._poll'))
  assert.ok(leaked[0].includes('clearInterval'))
  // 清理函数写错（interval 用 clearTimeout）
  const wrong = cleanup.checkTimerCleanup(`
    Page({
      onShow() {
        (this as any)._poll = setInterval(() => {}, 1000)
      },
      onUnload() {
        clearTimeout(this._poll)
      }
    })
  `)
  assert.equal(wrong.length, 1)
  assert.ok(wrong[0].includes('clearTimeout'))
  // 未赋值的 setTimeout（Promise 包装）不参与
  assert.deepEqual(
    cleanup.checkTimerCleanup(`
      function sleep(ms: number) {
        return new Promise(resolve => setTimeout(resolve, ms))
      }
    `),
    []
  )
  // 注释里的调用不算清理
  const commented = cleanup.checkTimerCleanup(`
    Page({
      onShow() { this._t = setTimeout(() => {}, 10) }
      // clearTimeout(this._t)
    })
  `)
  assert.equal(commented.length, 1)
})

test('checkSubscriptionCleanup 校验 subscribe 绑定退订并在同文件调用', () => {
  assert.deepEqual(
    cleanup.checkSubscriptionCleanup(`
      Page({
        onLoad() {
          this._unsub = favorites.subscribe(() => {})
        },
        onUnload() {
          if (this._unsub) {
            this._unsub()
            this._unsub = null
          }
        }
      })
    `),
    []
  )
  // (this as any) 绑定 + self 别名调用
  assert.deepEqual(
    cleanup.checkSubscriptionCleanup(`
      Component({
        lifetimes: {
          attached() {
            ;(this as any)._unsub = cart.subscribe(() => {})
          },
          detached() {
            const self = this as any
            if (self._unsub) { self._unsub() }
          }
        }
      })
    `),
    []
  )
  // 保存了但从未调用
  const notCalled = cleanup.checkSubscriptionCleanup(`
    Page({
      onLoad() {
        this._unsub = favorites.subscribe(() => {})
      }
    })
  `)
  assert.equal(notCalled.length, 1)
  assert.ok(notCalled[0].includes('_unsub'))
  // 未保存退订函数
  const dropped = cleanup.checkSubscriptionCleanup(`
    Page({
      onLoad() {
        favorites.subscribe(() => {})
      }
    })
  `)
  assert.equal(dropped.length, 1)
  assert.ok(dropped[0].includes('退订函数'))
  // 没有订阅时不报
  assert.deepEqual(cleanup.checkSubscriptionCleanup(`Page({ onLoad() {} })`), [])
})

test('全仓库集成：所有 TS 的定时器/订阅/下拉刷新清理均配对，探针可检出问题', () => {
  const walk = (dir: string, out: string[] = []): string[] => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) {
        walk(full, out)
      } else if (full.endsWith('.ts') && !full.endsWith('.d.ts')) {
        out.push(full)
      }
    }
    return out
  }
  const files = walk(MINI)
  const pullDownPages: string[] = []
  for (const file of files) {
    const rel = path.relative(MINI, file).replace(/\\/g, '/')
    const source = fs.readFileSync(file, 'utf8')
    if (cleanup.checkPullDownStop(source).length) {
      pullDownPages.push(rel)
    }
    assert.deepEqual(
      cleanup.checkTimerCleanup(source),
      [],
      `${rel} 存在未清理或清理函数写错的定时器`
    )
    assert.deepEqual(
      cleanup.checkSubscriptionCleanup(source),
      [],
      `${rel} 存在未退订或丢弃退订函数的订阅`
    )
    assert.deepEqual(
      cleanup.checkPullDownStop(source),
      [],
      `${rel} 的 onPullDownRefresh 未调用 wx.stopPullDownRefresh()`
    )
  }
  assert.deepEqual(pullDownPages, [])
  // 仓库里确实存在被校验的样本，避免检查空转
  const homeSource = fs.readFileSync(
    path.join(MINI, 'pages', 'home', 'index.ts'),
    'utf8'
  )
  assert.ok(cleanup.extractTimerBindings(homeSource).length >= 2)
  assert.ok(cleanup.extractSubscriptionBindings(homeSource).length >= 2)

  // 探针：去掉首页 onPullDownRefresh 里的 stopPullDownRefresh 必须被检出
  const probe = homeSource.replace(
    /wx\.stopPullDownRefresh\(\)/g,
    'void 0'
  )
  assert.equal(cleanup.checkPullDownStop(probe).length, 1)
  // 探针：删掉首页所有 clearInterval 必须报定时器未清理
  const probeTimer = homeSource.replace(/clearInterval\(this\._etaTimer\)/g, 'void 0')
  assert.ok(cleanup.checkTimerCleanup(probeTimer).length >= 1)
})
