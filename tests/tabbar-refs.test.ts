import { test } from 'node:test'
import assert from 'node:assert/strict'

declare const require: any
declare const __dirname: string

const fs = require('fs')
const path = require('path')
const ROOT = path.resolve(__dirname, '..', '..')
const tabbarRefs = require('../../scripts/tabbar-refs')

test('extractCustomTabList 从 data.list 解析并跳过注释与非 data 块', () => {
  const ts = `
    Component({
      data: {
        selected: 0,
        // list: [{ pagePath: '/fake', text: '假' }],
        /* list: [{ pagePath: '/fake2', text: '假2' }], */
        list: [
          { pagePath: '/pages/home/index', text: '点餐' },
          { pagePath: '/pages/orders/index', text: '订单' },
          {
            pagePath: "/pages/profile/index",
            text: '我的'
          }
        ],
        hidden: false
      },
      methods: {
        list: [{ pagePath: '/not/data', text: '不是 data' }]
      }
    })
  `
  assert.deepEqual(tabbarRefs.extractCustomTabList(ts), [
    { pagePath: '/pages/home/index', text: '点餐' },
    { pagePath: '/pages/orders/index', text: '订单' },
    { pagePath: '/pages/profile/index', text: '我的' }
  ])
  assert.equal(
    tabbarRefs.extractCustomTabList(
      `Component({ data: { selected: 0 }, methods: { list: [{ pagePath: '/x', text: 'y' }] } })`
    ),
    null
  )
  assert.deepEqual(
    tabbarRefs.extractCustomTabList(`Component({ data: { list: [] } })`),
    []
  )
  // 缺字段时回落空串，由 checkCustomTabBar 报出
  assert.deepEqual(
    tabbarRefs.extractCustomTabList(`Component({ data: { list: [{ text: '只有文案' }] } })`),
    [{ pagePath: '', text: '只有文案' }]
  )
})

test('normalizeTabPath 统一前导斜杠并去掉空白/query/反斜杠', () => {
  assert.equal(tabbarRefs.normalizeTabPath('pages/home/index'), '/pages/home/index')
  assert.equal(tabbarRefs.normalizeTabPath('/pages/home/index'), '/pages/home/index')
  assert.equal(tabbarRefs.normalizeTabPath('  /pages/home/index?a=1#x '), '/pages/home/index')
  assert.equal(tabbarRefs.normalizeTabPath('pages\\home\\index'), '/pages/home/index')
  assert.equal(tabbarRefs.normalizeTabPath('//pages//home/index'), '/pages/home/index')
  assert.equal(tabbarRefs.normalizeTabPath(''), '')
  assert.equal(tabbarRefs.normalizeTabPath(null), '')
})

test('checkCustomTabBar 一致通过，错位/漏项/未注册/重复报错', () => {
  const appJson = {
    pages: ['pages/home/index', 'pages/orders/index', 'pages/profile/index', 'pages/cart/index'],
    tabBar: {
      custom: true,
      list: [
        { pagePath: 'pages/home/index', text: '点餐' },
        { pagePath: 'pages/orders/index', text: '订单' },
        { pagePath: 'pages/profile/index', text: '我的' }
      ]
    }
  }
  const okList = [
    { pagePath: '/pages/home/index', text: '点餐' },
    { pagePath: '/pages/orders/index', text: '订单' },
    { pagePath: '/pages/profile/index', text: '我的' }
  ]
  assert.deepEqual(tabbarRefs.checkCustomTabBar(appJson, okList), [])

  // text 不一致
  const badText = okList.map((item, i) =>
    i === 1 ? { ...item, text: '订单列表' } : item
  )
  const textProblems = tabbarRefs.checkCustomTabBar(appJson, badText)
  assert.equal(textProblems.length, 1)
  assert.ok(/第 2 项 text「订单列表」与 app\.json tabBar\.list 的「订单」不一致/.test(textProblems[0]))

  // pagePath 不一致 + 未注册
  const badPath = okList.map((item, i) =>
    i === 2 ? { ...item, pagePath: '/pages/mine/index' } : item
  )
  const pathProblems = tabbarRefs.checkCustomTabBar(appJson, badPath)
  assert.ok(
    pathProblems.some(p => /第 3 项 pagePath「\/pages\/mine\/index」与 app\.json tabBar\.list 的「pages\/profile\/index」不一致/.test(p))
  )

  // 漏项（app.json 新增 tab 页漏改自定义 tabBar）
  const shortList = okList.slice(0, 2)
  const shortProblems = tabbarRefs.checkCustomTabBar(appJson, shortList)
  assert.ok(shortProblems.some(p => /有 2 项，app\.json tabBar\.list 有 3 项/.test(p)))
  assert.ok(shortProblems.some(p => /第 3 项在 custom-tab-bar 中缺失/.test(p)))

  // 多项（自定义 tabBar 多出一个不在 app.json 的项）
  const extraList = [...okList, { pagePath: '/pages/cart/index', text: '购物车' }]
  const extraProblems = tabbarRefs.checkCustomTabBar(appJson, extraList)
  assert.ok(extraProblems.some(p => /有 4 项，app\.json tabBar\.list 有 3 项/.test(p)))
  assert.ok(extraProblems.some(p => /第 4 项（\/pages\/cart\/index 购物车）在 app\.json tabBar\.list 中没有对应项/.test(p)))

  // 重复 pagePath
  const dupList = [
    { pagePath: '/pages/home/index', text: '点餐' },
    { pagePath: '/pages/home/index', text: '订单' },
    { pagePath: '/pages/profile/index', text: '我的' }
  ]
  assert.ok(
    tabbarRefs.checkCustomTabBar(appJson, dupList).some(p => /第 2 项的 pagePath 重复/.test(p))
  )

  // 未启用自定义 tabBar 时跳过
  assert.deepEqual(
    tabbarRefs.checkCustomTabBar({ tabBar: { list: [] } }, null),
    []
  )
  // 启用了但解析不出来要报错
  assert.equal(tabbarRefs.checkCustomTabBar(appJson, null).length, 1)
})

test('checkComponentJsons 只校验组件配置并要求 component: true', () => {
  const problems = tabbarRefs.checkComponentJsons([
    { rel: 'components/dish-card/index.json', json: { component: true } },
    { rel: 'components/sku-sheet/index.json', json: {} },
    { rel: 'custom-tab-bar/index.json', json: { component: false } },
    { rel: 'pages/home/index.json', json: { navigationStyle: 'custom' } },
    { rel: 'app.json', json: { pages: [] } },
    { rel: 'components/empty-state/index.json', json: null }
  ])
  assert.equal(problems.length, 2)
  assert.ok(/components\/sku-sheet\/index\.json: .*component/.test(problems[0]))
  assert.ok(/custom-tab-bar\/index\.json: .*component/.test(problems[1]))
})

test('checkUsingComponents 指向的组件 json 必须声明 component: true', () => {
  const problems = tabbarRefs.checkUsingComponents([
    { from: 'app.json', name: 'dish-card', target: '/components/dish-card/index', json: { component: true } },
    { from: 'pages/x/index.json', name: 'foo', target: '../../components/foo/index', json: { styleIsolation: 'isolated' } },
    { from: 'pages/x/index.json', name: 'bar', target: '../../components/bar/index', json: null }
  ])
  assert.equal(problems.length, 1)
  assert.ok(/pages\/x\/index\.json: usingComponents\.foo 指向的 .*未声明 "component": true/.test(problems[0]))
})

test('全仓库集成扫描：自定义 tabBar 与组件声明一致', () => {
  const MINI = path.join(ROOT, 'miniprogram')
  const appJson = JSON.parse(fs.readFileSync(path.join(MINI, 'app.json'), 'utf8'))
  const tabTs = fs.readFileSync(
    path.join(MINI, 'custom-tab-bar', 'index.ts'),
    'utf8'
  )
  const list = tabbarRefs.extractCustomTabList(tabTs)
  assert.ok(Array.isArray(list) && list.length > 0, '应能解析出 custom-tab-bar 的 list')
  assert.deepEqual(tabbarRefs.checkCustomTabBar(appJson, list), [])

  const jsonFiles: string[] = []
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) {
        walk(full)
      } else if (full.endsWith('.json')) {
        jsonFiles.push(full)
      }
    }
  }
  walk(MINI)
  const entries = jsonFiles.map(f => ({
    rel: path.relative(MINI, f).replace(/\\/g, '/'),
    json: JSON.parse(fs.readFileSync(f, 'utf8'))
  }))
  assert.deepEqual(tabbarRefs.checkComponentJsons(entries), [])

  const byRel: Record<string, any> = {}
  for (const entry of entries) {
    byRel[entry.rel] = entry.json
  }
  const usages: any[] = []
  for (const entry of entries) {
    const using = entry.json && entry.json.usingComponents
    if (!using) {
      continue
    }
    const dir = path.posix.dirname(entry.rel)
    for (const name of Object.keys(using)) {
      const target = using[name]
      const rel = target.startsWith('/')
        ? target.slice(1)
        : path.posix.normalize(path.posix.join(dir, target))
      usages.push({ from: entry.rel, name, target, json: byRel[rel + '.json'] || null })
    }
  }
  assert.ok(usages.length > 0, '应扫描到 usingComponents 声明')
  assert.deepEqual(tabbarRefs.checkUsingComponents(usages), [])
})
