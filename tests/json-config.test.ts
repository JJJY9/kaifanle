import { test } from 'node:test'
import assert from 'node:assert/strict'

declare const require: any
declare const __dirname: string

const fs = require('fs')
const path = require('path')
const ROOT = path.resolve(__dirname, '..', '..')
const jsonConfig = require('../../scripts/json-config')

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

function has(problems: string[], fragment: string): boolean {
  return problems.some(p => p.indexOf(fragment) > -1)
}

test('checkPageConfig 放行合法配置并报出拼错的键', () => {
  assert.deepEqual(
    jsonConfig.checkPageConfig(
      {
        navigationBarTitleText: '我的订单',
        enablePullDownRefresh: true,
        backgroundColor: '#FFFDF6',
        backgroundTextStyle: 'dark',
        navigationStyle: 'custom',
        usingComponents: { 'dish-card': '/components/dish-card/index' }
      },
      'pages/orders/index.json'
    ),
    []
  )
  const typo = jsonConfig.checkPageConfig(
    {
      navigationBarTitletext: '我的订单',
      enablePullDownrefresh: true
    },
    'pages/orders/index.json'
  )
  assert.equal(typo.length, 2)
  assert.ok(has(typo, 'navigationBarTitletext'))
  assert.ok(has(typo, 'enablePullDownrefresh'))
  assert.ok(has(typo, 'pages/orders/index.json'))
})

test('checkPageConfig 校验枚举、布尔、颜色与数字取值', () => {
  const bad = jsonConfig.checkPageConfig(
    {
      navigationStyle: 'fullscreen',
      navigationBarTextStyle: 'gray',
      backgroundTextStyle: 'auto',
      backgroundColor: 'white',
      navigationBarBackgroundColor: '#12345',
      enablePullDownRefresh: 'yes',
      navigationBarTitleText: 123,
      onReachBottomDistance: '50',
      animationDuration: '300',
      usingComponents: { 'dish-card': 1 }
    },
    'pages/home/index.json'
  )
  assert.ok(has(bad, 'navigationStyle'))
  assert.ok(has(bad, 'navigationBarTextStyle'))
  assert.ok(has(bad, 'backgroundTextStyle'))
  assert.ok(has(bad, 'backgroundColor'))
  assert.ok(has(bad, 'navigationBarBackgroundColor'))
  assert.ok(has(bad, 'enablePullDownRefresh'))
  assert.ok(has(bad, 'navigationBarTitleText'))
  assert.ok(has(bad, 'onReachBottomDistance'))
  assert.ok(has(bad, 'animationDuration'))
  assert.ok(has(bad, 'usingComponents.dish-card'))
  // 非对象直接报错
  assert.equal(jsonConfig.checkPageConfig(null, 'x.json').length, 1)
})

test('checkComponentConfig 校验组件配置键与 styleIsolation', () => {
  assert.deepEqual(
    jsonConfig.checkComponentConfig(
      { component: true, usingComponents: { 'cart-bar': '/components/cart-bar/index' } },
      'pages/home/index.json'
    ),
    []
  )
  const bad = jsonConfig.checkComponentConfig(
    { component: 'true', compnent: true, styleIsolation: 'none' },
    'components/dish-card/index.json'
  )
  assert.ok(has(bad, 'compnent'))
  assert.ok(has(bad, '.component 必须是布尔值'))
  assert.ok(has(bad, 'styleIsolation'))
})

test('checkAppConfig 校验顶层键、window 与 tabBar', () => {
  assert.deepEqual(
    jsonConfig.checkAppConfig({
      pages: ['pages/home/index'],
      window: {
        navigationBarTitleText: '开饭咯',
        navigationBarTextStyle: 'black',
        backgroundColor: '#FFFDF6',
        backgroundTextStyle: 'dark'
      },
      tabBar: {
        custom: true,
        color: '#5C5C5C',
        selectedColor: '#111111',
        backgroundColor: '#FFFDF6',
        list: [
          { pagePath: 'pages/home/index', text: '点餐' },
          { pagePath: 'pages/orders/index', text: '订单' }
        ]
      },
      usingComponents: { 'dish-card': '/components/dish-card/index' },
      style: 'v2',
      sitemapLocation: 'sitemap.json',
      lazyCodeLoading: 'requiredComponents'
    }),
    []
  )
  const bad = jsonConfig.checkAppConfig({
    pages: [],
    lazyCodeLoading: 'all',
    style: 'v3',
    window: { backgroundColor: 'red', enablePullDownRefresh: 1 },
    tabBar: {
      custom: 'yes',
      borderStyle: 'gray',
      position: 'middle',
      color: 'black',
      list: [{ pagePath: 'pages/home/index', titel: '点餐' }]
    }
  })
  assert.ok(has(bad, '.pages'))
  assert.ok(has(bad, 'lazyCodeLoading'))
  assert.ok(has(bad, '.style'))
  assert.ok(has(bad, 'window.backgroundColor'))
  assert.ok(has(bad, 'window.enablePullDownRefresh'))
  assert.ok(has(bad, 'tabBar.custom'))
  assert.ok(has(bad, 'tabBar.borderStyle'))
  assert.ok(has(bad, 'tabBar.position'))
  assert.ok(has(bad, 'tabBar.color'))
  assert.ok(has(bad, 'titel'))
})

test('checkSitemapConfig 校验规则键与 matching/params', () => {
  assert.deepEqual(
    jsonConfig.checkSitemapConfig({
      desc: '说明',
      rules: [
        { action: 'disallow', page: 'pages/profile/index' },
        { action: 'allow', page: 'pages/recipe/index', matching: 'inclusive', params: ['id'] },
        { action: 'allow', page: '*' }
      ]
    }),
    []
  )
  const bad = jsonConfig.checkSitemapConfig({
    rule: [],
    rules: [
      { action: 'allow', page: '*', matching: 'fuzzy', params: ['', 1] },
      { action: 'allow', page: '*', extra: true }
    ]
  })
  assert.ok(has(bad, '未知配置键（拼错会被小程序静默忽略）: rule'))
  assert.ok(has(bad, 'matching'))
  assert.ok(has(bad, 'params'))
  assert.ok(has(bad, ': extra'))
})

test('仓库内全部 JSON 配置通过白名单校验', () => {
  const miniRoot = path.join(ROOT, 'miniprogram')
  const appJson = JSON.parse(fs.readFileSync(path.join(miniRoot, 'app.json'), 'utf8'))
  const appProblems = jsonConfig.checkAppConfig(appJson)
  assert.deepEqual(appProblems, [], appProblems.join('; '))
  const sitemapPath = path.join(miniRoot, appJson.sitemapLocation || 'sitemap.json')
  const sitemap = JSON.parse(fs.readFileSync(sitemapPath, 'utf8'))
  const sitemapProblems = jsonConfig.checkSitemapConfig(sitemap)
  assert.deepEqual(sitemapProblems, [], sitemapProblems.join('; '))
  const files = walk(miniRoot).filter((file: string) => file.endsWith('.json'))
  let checked = 0
  files.forEach((file: string) => {
    const rel = path.relative(miniRoot, file).replace(/\\/g, '/')
    if (rel === 'app.json' || rel === (appJson.sitemapLocation || 'sitemap.json')) {
      return
    }
    const json = JSON.parse(fs.readFileSync(file, 'utf8'))
    const isComponent =
      rel.startsWith('components/') || rel.startsWith('custom-tab-bar/')
    const problems = isComponent
      ? jsonConfig.checkComponentConfig(json, rel)
      : rel.startsWith('pages/')
        ? jsonConfig.checkPageConfig(json, rel)
        : []
    assert.deepEqual(problems, [], `${rel}: ${problems.join('; ')}`)
    checked += 1
  })
  assert.ok(checked >= 29, `被校验的页面/组件 json 数量异常: ${checked}`)
})
