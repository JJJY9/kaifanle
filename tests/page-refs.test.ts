import { test } from 'node:test'
import assert from 'node:assert/strict'

declare const require: any
declare const __dirname: string

const fs = require('fs')
const path = require('path')
const ROOT = path.resolve(__dirname, '..', '..')
const pageRefs = require('../../scripts/page-refs')

test('checkPageRegistration 必须恰好一次 Page()，注释与字符串里的不算', () => {
  assert.deepEqual(pageRefs.checkPageRegistration(`Page({ data: {} })`), [])
  assert.deepEqual(
    pageRefs.checkPageRegistration(`
      // Page({ 注释里的不算 })
      /* Component({ 注释里的也不算 }) */
      const tip = 'Page( 字符串里的不算 Component( '
      Page({ data: { tip } })
    `),
    []
  )
  // 仅注释里有 Page(，实际没注册
  const missing = pageRefs.checkPageRegistration(`// Page({})\nconst x = 1`)
  assert.equal(missing.length, 1)
  assert.ok(/未调用 Page/.test(missing[0]))
  // 注册了两次
  const twice = pageRefs.checkPageRegistration(`Page({})\nPage({})`)
  assert.equal(twice.length, 1)
  assert.ok(/调用了 2 次 Page/.test(twice[0]))
  // 页面误用 Component
  const wrong = pageRefs.checkPageRegistration(`Component({})`)
  assert.equal(wrong.length, 2)
  assert.ok(wrong.some((p: string) => /未调用 Page/.test(p)))
  assert.ok(wrong.some((p: string) => /不应调用 Component/.test(p)))
})

test('checkComponentRegistration 必须恰好一次 Component()，不能误用 Page()', () => {
  assert.deepEqual(pageRefs.checkComponentRegistration(`Component({ properties: {} })`), [])
  const missing = pageRefs.checkComponentRegistration(`const x = 1`)
  assert.equal(missing.length, 1)
  assert.ok(/未调用 Component/.test(missing[0]))
  const twice = pageRefs.checkComponentRegistration(`Component({})\nComponent({})`)
  assert.equal(twice.length, 1)
  assert.ok(/调用了 2 次 Component/.test(twice[0]))
  const wrong = pageRefs.checkComponentRegistration(`Page({ data: {} })`)
  assert.ok(wrong.some((p: string) => /未调用 Component/.test(p)))
  assert.ok(wrong.some((p: string) => /不应调用 Page/.test(p)))
})

test('hasPullDownHandler 识别多种方法定义写法并跳过注释', () => {
  assert.equal(pageRefs.hasPullDownHandler(`Page({ onPullDownRefresh() {} })`), true)
  assert.equal(
    pageRefs.hasPullDownHandler(`Page({ onPullDownRefresh: async function () {} })`),
    true
  )
  assert.equal(
    pageRefs.hasPullDownHandler(`Page({ onPullDownRefresh: () => {} })`),
    true
  )
  assert.equal(
    pageRefs.hasPullDownHandler(`Page({ async onPullDownRefresh() {} })`),
    true
  )
  assert.equal(
    pageRefs.hasPullDownHandler(`// onPullDownRefresh() {}\nPage({})`),
    false
  )
  assert.equal(
    pageRefs.hasPullDownHandler(`Page({ data: { tip: 'onPullDownRefresh()' } })`),
    false
  )
  assert.equal(pageRefs.hasPullDownHandler(`Page({ data: {} })`), false)
})

test('checkPullDownConfig 配置与方法必须成对出现', () => {
  const handler = `Page({ onPullDownRefresh() {} })`
  const noHandler = `Page({ data: {} })`
  assert.deepEqual(pageRefs.checkPullDownConfig({ enablePullDownRefresh: true }, handler), [])
  assert.deepEqual(pageRefs.checkPullDownConfig({}, noHandler), [])
  assert.deepEqual(pageRefs.checkPullDownConfig(null, noHandler), [])

  const enabledNoHandler = pageRefs.checkPullDownConfig({ enablePullDownRefresh: true }, noHandler)
  assert.equal(enabledNoHandler.length, 1)
  assert.ok(/没有 onPullDownRefresh 方法/.test(enabledNoHandler[0]))

  const handlerNoEnabled = pageRefs.checkPullDownConfig({}, handler)
  assert.equal(handlerNoEnabled.length, 1)
  assert.ok(/未启用 enablePullDownRefresh/.test(handlerNoEnabled[0]))

  // enablePullDownRefresh 写成非 true（如字符串）按未启用处理
  const wrongType = pageRefs.checkPullDownConfig({ enablePullDownRefresh: 'yes' }, handler)
  assert.equal(wrongType.length, 1)
})

test('findOrphanPages 报出未注册的页面并做路径归一化/去重', () => {
  const problems = pageRefs.findOrphanPages(
    [
      'pages/home/index',
      'pages/ghost/index',
      '/pages/ghost/index',
      'pages\\ghost2\\index',
      'pages/orders/index'
    ],
    ['pages/home/index', 'pages/orders/index']
  )
  assert.equal(problems.length, 2)
  assert.ok(/pages\/ghost\/index: .*未在 app\.json pages 注册/.test(problems[0]))
  assert.ok(/pages\/ghost2\/index: .*未在 app\.json pages 注册/.test(problems[1]))
  assert.deepEqual(pageRefs.findOrphanPages([], ['pages/home/index']), [])
})

test('findUnusedUsingComponents 报出声明了但 WXML 未使用的组件', () => {
  const problems = pageRefs.findUnusedUsingComponents([
    {
      rel: 'pages/a/index.json',
      json: { usingComponents: { 'dish-card': '/components/dish-card/index', 'ghost-card': '/x/y' } },
      wxml: `<view><dish-card dish="{{d}}" />\n<dish-card-x></dish-card-x></view>`
    },
    {
      // 仅在注释里出现过不算使用
      rel: 'pages/b/index.json',
      json: { usingComponents: { 'cart-bar': '/components/cart-bar/index' } },
      wxml: `<!-- <cart-bar /> -->\n<view></view>`
    },
    {
      // 无 WXML / 无 usingComponents / json 为 null 时跳过
      rel: 'components/c/index.json',
      json: { usingComponents: { 'empty-state': '/e' } },
      wxml: null
    },
    { rel: 'pages/d/index.json', json: { component: true }, wxml: '<view />' },
    { rel: 'pages/e/index.json', json: null, wxml: '<view />' }
  ])
  assert.equal(problems.length, 2)
  assert.ok(/pages\/a\/index\.json: .*ghost-card/.test(problems[0]))
  assert.ok(/pages\/b\/index\.json: .*cart-bar/.test(problems[1]))
})

test('checkCloudSwitch 仅在 USE_CLOUD 为 false 时告警', () => {
  assert.equal(pageRefs.checkCloudSwitch(`export const USE_CLOUD = true`), null)
  assert.equal(
    pageRefs.checkCloudSwitch(`// export const USE_CLOUD = false\nexport const USE_CLOUD = true`),
    null
  )
  const warning = pageRefs.checkCloudSwitch(`export const USE_CLOUD = false`)
  assert.ok(typeof warning === 'string' && /USE_CLOUD 为 false/.test(warning))
})

test('全仓库集成扫描：页面注册、下拉配置、孤儿页面、组件登记全部一致', () => {
  const MINI = path.join(ROOT, 'miniprogram')
  const appJson = JSON.parse(fs.readFileSync(path.join(MINI, 'app.json'), 'utf8'))
  const pages: string[] = appJson.pages || []
  assert.ok(pages.length > 0)

  for (const page of pages) {
    const tsSource = fs.readFileSync(path.join(MINI, page + '.ts'), 'utf8')
    assert.deepEqual(pageRefs.checkPageRegistration(tsSource), [], `${page}.ts`)
    const pageJson = JSON.parse(fs.readFileSync(path.join(MINI, page + '.json'), 'utf8'))
    assert.deepEqual(
      pageRefs.checkPullDownConfig(pageJson, tsSource),
      [],
      `${page} 下拉配置`
    )
  }

  const pageWxmlEntries: string[] = []
  const usingEntries: any[] = []
  const componentTsFiles: string[] = []
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) {
        walk(full)
      } else if (full.endsWith('.wxml')) {
        const rel = path.relative(MINI, full).replace(/\\/g, '/').replace(/\.wxml$/, '')
        if (rel.startsWith('pages/')) {
          pageWxmlEntries.push(rel)
        }
      } else if (full.endsWith('.json')) {
        const rel = path.relative(MINI, full).replace(/\\/g, '/')
        if (rel === 'app.json') {
          continue
        }
        const json = JSON.parse(fs.readFileSync(full, 'utf8'))
        const wxmlFile = full.replace(/\.json$/, '.wxml')
        usingEntries.push({
          rel,
          json,
          wxml: fs.existsSync(wxmlFile) ? fs.readFileSync(wxmlFile, 'utf8') : null
        })
        if (json && json.component === true && fs.existsSync(full.replace(/\.json$/, '.ts'))) {
          componentTsFiles.push(full.replace(/\.json$/, '.ts'))
        }
      }
    }
  }
  walk(MINI)

  assert.deepEqual(pageRefs.findOrphanPages(pageWxmlEntries, pages), [])
  assert.deepEqual(pageRefs.findUnusedUsingComponents(usingEntries), [])
  assert.ok(componentTsFiles.length > 0, '应扫描到自定义组件')
  for (const tsFile of componentTsFiles) {
    assert.deepEqual(
      pageRefs.checkComponentRegistration(fs.readFileSync(tsFile, 'utf8')),
      [],
      path.relative(MINI, tsFile)
    )
  }
  assert.equal(
    pageRefs.checkCloudSwitch(fs.readFileSync(path.join(MINI, 'config.ts'), 'utf8')),
    null
  )
})
