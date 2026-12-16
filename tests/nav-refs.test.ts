import { test } from 'node:test'
import assert from 'node:assert/strict'

declare const require: any
declare const __dirname: string

const fs = require('fs')
const path = require('path')
const ROOT = path.resolve(__dirname, '..', '..')
const navRefs = require('../../scripts/nav-refs')

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      walk(full, out)
    } else {
      out.push(full)
    }
  }
  return out
}

test('extractNavCalls 只取顶层 url 字面量，跳过注释、变量与回调里的嵌套跳转', () => {
  const source = `
    // wx.navigateTo({ url: '/pages/home/index' })
    /* wx.switchTab({ url: '/pages/cart/index' }) */
    wx.navigateTo({ url: '/pages/cart/index?from=1' })
    wx.navigateTo({ url, fail: () => wx.redirectTo({ url: '/pages/orders/index' }) })
    wx.navigateTo({ url: '/pages/recipe/index?id=' + id })
    wx.navigateTo({ url: \`/pages/recipe/index?id=\${id}\` })
    wx.switchTab({ url: '/pages/orders/index' })
  `
  assert.deepEqual(navRefs.extractNavCalls(source), [
    { method: 'navigateTo', url: '/pages/cart/index?from=1', hasQuery: true },
    { method: 'redirectTo', url: '/pages/orders/index', hasQuery: false },
    { method: 'navigateTo', url: '/pages/recipe/index?id=', hasQuery: true },
    {
      method: 'navigateTo',
      url: '/pages/recipe/index?id=${id}',
      hasQuery: true
    },
    { method: 'switchTab', url: '/pages/orders/index', hasQuery: false }
  ])
})

test('checkNavCalls 拦截 navigateTo/redirectTo 指向 tabBar 页', () => {
  const tabs = ['pages/home/index', 'pages/orders/index', 'pages/profile/index']
  assert.deepEqual(
    navRefs.checkNavCalls(
      `wx.navigateTo({ url: '/pages/recipe/index' })`,
      tabs
    ),
    []
  )
  const nav = navRefs.checkNavCalls(
    `wx.navigateTo({
      url: '/pages/orders/index',
      fail: () => wx.redirectTo({ url: '/pages/login/index' })
    })`,
    tabs
  )
  assert.equal(nav.length, 1)
  assert.ok(nav[0].indexOf('navigateTo') > -1)
  assert.ok(nav[0].indexOf('/pages/orders/index') > -1)
  const redirect = navRefs.checkNavCalls(
    `wx.redirectTo({ url: '/pages/recipe/index?a=1' })`,
    tabs
  )
  assert.equal(redirect.length, 0)
  const redirectTab = navRefs.checkNavCalls(
    `wx.redirectTo({ url: '/pages/profile/index' })`,
    tabs
  )
  assert.equal(redirectTab.length, 1)
  assert.ok(redirectTab[0].indexOf('redirectTo') > -1)
  // reLaunch 可以去 tabBar 页，不报错
  assert.deepEqual(
    navRefs.checkNavCalls(`wx.reLaunch({ url: '/pages/home/index' })`, tabs),
    []
  )
})

test('checkNavCalls 要求 switchTab 指向 tabBar 页且 url 不带 query', () => {
  const tabs = ['/pages/home/index', '/pages/orders/index']
  assert.deepEqual(
    navRefs.checkNavCalls(`wx.switchTab({ url: '/pages/home/index' })`, tabs),
    []
  )
  const notTab = navRefs.checkNavCalls(
    `wx.switchTab({ url: '/pages/cart/index' })`,
    tabs
  )
  assert.equal(notTab.length, 1)
  assert.ok(notTab[0].indexOf('/pages/cart/index') > -1)
  const withQuery = navRefs.checkNavCalls(
    `wx.switchTab({ url: '/pages/orders/index?tab=done' })`,
    tabs
  )
  assert.equal(withQuery.length, 1)
  assert.ok(withQuery[0].indexOf('不能带参数') > -1)
  // 动态路由无法判断是否 tab 页，但带 query 仍报错
  const dynamic = navRefs.checkNavCalls(
    `wx.switchTab({ url: \`/pages/\${name}/index\` })`,
    tabs
  )
  assert.deepEqual(dynamic, [])
})

test('仓库内全部 TS 源码的导航调用与 app.json tabBar 校验通过', () => {
  const appJson = JSON.parse(
    fs.readFileSync(path.join(ROOT, 'miniprogram', 'app.json'), 'utf8')
  )
  const tabs = ((appJson.tabBar && appJson.tabBar.list) || []).map(
    (item: { pagePath: string }) => item.pagePath
  )
  assert.ok(tabs.length >= 2, 'tabBar 配置缺失')
  const files = walk(path.join(ROOT, 'miniprogram')).filter(
    (file: string) => file.endsWith('.ts')
  )
  let navTotal = 0
  files.forEach((file: string) => {
    const source = fs.readFileSync(file, 'utf8')
    navTotal += navRefs.extractNavCalls(source).length
    const problems = navRefs.checkNavCalls(source, tabs)
    assert.deepEqual(
      problems,
      [],
      `${path.relative(ROOT, file)}: ${problems.join('; ')}`
    )
  })
  assert.ok(navTotal >= 50, `静态可解析的导航调用数量异常: ${navTotal}`)
})
