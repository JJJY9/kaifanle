import { test } from 'node:test'
import assert from 'node:assert/strict'

declare const require: any
declare const __dirname: string

const fs = require('fs')
const path = require('path')
const ROOT = path.resolve(__dirname, '..', '..')
const MINI = path.join(ROOT, 'miniprogram')
const pullDown = require('../../scripts/pull-down-config')

test('hasPullDownRefreshHandler 识别多种定义写法并跳过无关字样', () => {
  assert.equal(
    pullDown.hasPullDownRefreshHandler(`Page({
      onPullDownRefresh() { this.load().then(() => wx.stopPullDownRefresh()) }
    })`),
    true
  )
  assert.equal(
    pullDown.hasPullDownRefreshHandler(`Page({
      onPullDownRefresh: function () { wx.stopPullDownRefresh() }
    })`),
    true
  )
  assert.equal(
    pullDown.hasPullDownRefreshHandler(`Page({
      onPullDownRefresh: () => { wx.stopPullDownRefresh() }
    })`),
    true
  )
  assert.equal(
    pullDown.hasPullDownRefreshHandler(`Page({
      async onPullDownRefresh() { await this.load(); wx.stopPullDownRefresh() }
    })`),
    true
  )
  // 空方法体也算定义了处理函数（是否漏调 stopPullDownRefresh 由 8.31 节校验）
  assert.equal(
    pullDown.hasPullDownRefreshHandler(`Page({ onPullDownRefresh() {} })`),
    true
  )
  // 只有 stopPullDownRefresh 调用、注释或字符串里出现字样，不算处理函数
  assert.equal(
    pullDown.hasPullDownRefreshHandler(`Page({
      onLoad() { wx.stopPullDownRefresh() }
    })`),
    false
  )
  assert.equal(
    pullDown.hasPullDownRefreshHandler(`Page({
      // onPullDownRefresh() {}
      /* onPullDownRefresh: function () {} */
      onLoad() { const s = 'onPullDownRefresh() {}' }
    })`),
    false
  )
  assert.equal(pullDown.hasPullDownRefreshHandler(''), false)
})

test('规则 A：定义了 onPullDownRefresh 但未开启下拉刷新配置时报错', () => {
  const withHandler = `Page({ onPullDownRefresh() { wx.stopPullDownRefresh() } })`
  const problems = pullDown.checkPullDownConfig({
    pages: ['pages/demo/index'],
    pageSources: { 'pages/demo/index': withHandler },
    pageConfigs: { 'pages/demo/index': { navigationBarTitleText: '演示' } },
    appWindow: {}
  })
  assert.equal(problems.length, 1)
  assert.ok(/定义了 onPullDownRefresh 但未开启下拉刷新/.test(problems[0]))

  // 页面 json 显式开启 → 通过
  assert.deepEqual(
    pullDown.checkPullDownConfig({
      pages: ['pages/demo/index'],
      pageSources: { 'pages/demo/index': withHandler },
      pageConfigs: {
        'pages/demo/index': { enablePullDownRefresh: true }
      },
      appWindow: {}
    }),
    []
  )
  // app.json window 全局开启 → 页面继承通过
  assert.deepEqual(
    pullDown.checkPullDownConfig({
      pages: ['pages/demo/index'],
      pageSources: { 'pages/demo/index': withHandler },
      pageConfigs: {},
      appWindow: { enablePullDownRefresh: true }
    }),
    []
  )
  // 页面 json 显式 false 覆盖全局 true → 页面实际未开启，仍报错
  const overridden = pullDown.checkPullDownConfig({
    pages: ['pages/demo/index'],
    pageSources: { 'pages/demo/index': withHandler },
    pageConfigs: { 'pages/demo/index': { enablePullDownRefresh: false } },
    appWindow: { enablePullDownRefresh: true }
  })
  assert.equal(overridden.length, 1)
  assert.ok(/定义了 onPullDownRefresh 但未开启下拉刷新/.test(overridden[0]))
})

test('规则 B：开启了 enablePullDownRefresh 但没有处理函数时报错', () => {
  const noHandler = `Page({ onLoad() {} })`
  const problems = pullDown.checkPullDownConfig({
    pages: ['pages/demo/index'],
    pageSources: { 'pages/demo/index': noHandler },
    pageConfigs: { 'pages/demo/index': { enablePullDownRefresh: true } },
    appWindow: {}
  })
  assert.equal(problems.length, 1)
  assert.ok(/开启了 enablePullDownRefresh 但 TS 未定义 onPullDownRefresh/.test(problems[0]))

  // 全局开启但页面缺处理函数同样报错
  const inherited = pullDown.checkPullDownConfig({
    pages: ['pages/a/index', 'pages/b/index'],
    pageSources: {
      'pages/a/index': `Page({ onPullDownRefresh() { wx.stopPullDownRefresh() } })`,
      'pages/b/index': noHandler
    },
    pageConfigs: {},
    appWindow: { enablePullDownRefresh: true }
  })
  assert.equal(inherited.length, 1)
  assert.equal(inherited[0].startsWith('pages/b/index:'), true)

  // 页面 json 显式 false 且无处理函数 → 通过（什么都没开）
  assert.deepEqual(
    pullDown.checkPullDownConfig({
      pages: ['pages/demo/index'],
      pageSources: { 'pages/demo/index': noHandler },
      pageConfigs: { 'pages/demo/index': { enablePullDownRefresh: false } },
      appWindow: { enablePullDownRefresh: true }
    }),
    []
  )
  // 缺少 TS 源码按无处理函数处理；畸形 json 按未开启处理
  assert.equal(
    pullDown.checkPullDownConfig({
      pages: ['pages/demo/index'],
      pageSources: {},
      pageConfigs: { 'pages/demo/index': 'oops' },
      appWindow: {}
    }).length,
    0
  )
  assert.equal(
    pullDown.checkPullDownConfig({
      pages: [null, '', 42],
      pageSources: {},
      pageConfigs: {},
      appWindow: {}
    }).length,
    0
  )
})

test('countCheckedPages 去重字符串路由并跳过非法值', () => {
  assert.equal(
    pullDown.countCheckedPages(['pages/a/index', 'pages/a/index', 'pages/b/index', '', null]),
    2
  )
  assert.equal(pullDown.countCheckedPages(null), 0)
})

test('仓库页面下拉刷新配置与处理函数全部配套', () => {
  const appJson = JSON.parse(fs.readFileSync(path.join(MINI, 'app.json'), 'utf8'))
  const pages = appJson.pages || []
  const pageSources: Record<string, string> = {}
  const pageConfigs: Record<string, any> = {}
  for (const page of pages) {
    const tsPath = path.join(MINI, page + '.ts')
    if (fs.existsSync(tsPath)) {
      pageSources[page] = fs.readFileSync(tsPath, 'utf8')
    }
    const jsonPath = path.join(MINI, page + '.json')
    if (fs.existsSync(jsonPath)) {
      pageConfigs[page] = JSON.parse(fs.readFileSync(jsonPath, 'utf8'))
    }
  }
  const problems = pullDown.checkPullDownConfig({
    pages,
    pageSources,
    pageConfigs,
    appWindow: appJson.window || {}
  })
  assert.deepEqual(problems, [])
  assert.equal(pullDown.countCheckedPages(pages), pages.length)
  // 至少 10 个页面启用了下拉刷新且都定义了处理函数
  const enabled = pages.filter(page => pullDown.isPullDownEnabled(pageConfigs[page], appJson.window || {}))
  assert.ok(enabled.length >= 10)
  for (const page of enabled) {
    assert.equal(pullDown.hasPullDownRefreshHandler(pageSources[page]), true, page)
  }
})
