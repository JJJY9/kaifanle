import { test } from 'node:test'
import assert from 'node:assert/strict'

declare const require: any
declare const __dirname: string

const fs = require('fs')
const path = require('path')
const ROOT = path.resolve(__dirname, '..', '..')
const wxmlTags = require('../../scripts/wxml-tags')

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

test('extractCustomTags 跳过内置标签、注释与插值表达式并去重保序', () => {
  const source = `
    <!-- <ghost-card a="1"></ghost-card> -->
    <view class="wrap">
      <text wx:if="{{count<max}}">{{title}}</text>
      <sku-sheet visible="{{show}}" />
      <empty-state text="空" />
      <sku-sheet visible="{{again}}" />
      <view bindtap="go"><navigator url="/pages/home/index"></navigator></view>
    </view>
  `
  assert.deepEqual(wxmlTags.extractCustomTags(source), [
    'sku-sheet',
    'empty-state'
  ])
})

test('checkCustomTags 要求组件在 usingComponents 中声明', () => {
  const wxml = `<view><sku-sheet /><empty-state /></view>`
  assert.deepEqual(
    wxmlTags.checkCustomTags(wxml, {
      'sku-sheet': '/components/sku-sheet/index',
      'empty-state': '/components/empty-state/index'
    }),
    []
  )
  assert.deepEqual(
    wxmlTags.checkCustomTags(wxml, ['sku-sheet', 'empty-state']),
    []
  )
  const missing = wxmlTags.checkCustomTags(wxml, {
    'sku-sheet': '/components/sku-sheet/index'
  })
  assert.equal(missing.length, 1)
  assert.ok(missing[0].indexOf('<empty-state>') > -1)
  assert.ok(missing[0].indexOf('usingComponents') > -1)
})

test('checkTabBar 校验 pagePath 注册、重复、数量与图标文件存在', () => {
  const pages = ['pages/home/index', 'pages/orders/index', 'pages/profile/index']
  assert.deepEqual(
    wxmlTags.checkTabBar(
      {
        list: [
          { pagePath: 'pages/home/index', text: '点餐' },
          { pagePath: 'pages/orders/index', text: '订单' },
          { pagePath: 'pages/profile/index', text: '我的' }
        ]
      },
      pages
    ),
    []
  )
  // 未注册的 pagePath 与重复 tab
  const badPath = wxmlTags.checkTabBar(
    {
      list: [
        { pagePath: 'pages/home/index', text: '点餐' },
        { pagePath: 'pages/ghost/index', text: '幽灵' }
      ]
    },
    pages
  )
  assert.equal(badPath.length, 1)
  assert.ok(badPath[0].indexOf('pages/ghost/index') > -1)
  const dup = wxmlTags.checkTabBar(
    {
      list: [
        { pagePath: 'pages/home/index', text: '点餐' },
        { pagePath: 'pages/home/index', text: '重复' }
      ]
    },
    pages
  )
  assert.equal(dup.length, 1)
  assert.ok(dup[0].indexOf('重复') > -1)
  // 数量不足 2 个
  const tooFew = wxmlTags.checkTabBar(
    { list: [{ pagePath: 'pages/home/index', text: '点餐' }] },
    pages
  )
  assert.equal(tooFew.length, 1)
  assert.ok(tooFew[0].indexOf('2~5') > -1)
  // 图标文件缺失
  const missingIcon = wxmlTags.checkTabBar(
    {
      list: [
        {
          pagePath: 'pages/home/index',
          text: '点餐',
          iconPath: 'images/tab-home.png',
          selectedIconPath: 'images/tab-home-on.png'
        },
        { pagePath: 'pages/orders/index', text: '订单' }
      ]
    },
    pages,
    (rel: string) => rel === 'images/tab-home.png'
  )
  assert.equal(missingIcon.length, 1)
  assert.ok(missingIcon[0].indexOf('selectedIconPath') > -1)
  // 未配置 tabBar 时不报错
  assert.deepEqual(wxmlTags.checkTabBar(undefined, pages), [])
})

test('仓库内全部 WXML 自定义组件声明与 app.json tabBar 配置校验通过', () => {
  const appJson = JSON.parse(
    fs.readFileSync(path.join(ROOT, 'miniprogram', 'app.json'), 'utf8')
  )
  const globalComponents = appJson.usingComponents || {}
  const files = walk(path.join(ROOT, 'miniprogram')).filter((file: string) =>
    file.endsWith('.wxml')
  )
  let customTagTotal = 0
  files.forEach((file: string) => {
    const jsonPath = file.replace(/\.wxml$/, '.json')
    let ownComponents = {}
    if (fs.existsSync(jsonPath)) {
      ownComponents = JSON.parse(fs.readFileSync(jsonPath, 'utf8')).usingComponents || {}
    }
    const declared = Object.assign({}, globalComponents, ownComponents)
    const source = fs.readFileSync(file, 'utf8')
    customTagTotal += wxmlTags.extractCustomTags(source).length
    const problems = wxmlTags.checkCustomTags(source, declared)
    assert.deepEqual(
      problems,
      [],
      `${path.relative(ROOT, file)}: ${problems.join('; ')}`
    )
  })
  assert.ok(customTagTotal > 20, `自定义组件标签总数异常: ${customTagTotal}`)
  const tabProblems = wxmlTags.checkTabBar(
    appJson.tabBar,
    appJson.pages || [],
    (rel: string) => fs.existsSync(path.join(ROOT, 'miniprogram', rel))
  )
  assert.deepEqual(tabProblems, [], tabProblems.join('; '))
})
