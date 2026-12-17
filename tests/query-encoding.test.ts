import { test } from 'node:test'
import assert from 'node:assert/strict'

declare const require: any
declare const __dirname: string

const fs = require('fs')
const path = require('path')
const ROOT = path.resolve(__dirname, '..', '..')
const queryEncoding = require('../../scripts/query-encoding')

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

test('extractRouteQueryValues 解析字面量、模板与拼接，跳过注释与动态路由', () => {
  const source = [
    "// wx.navigateTo({ url: '/pages/recipe/index?ghost=1' })",
    "/* wx.navigateTo({ url: '/pages/recipe/index?ghost=2' }) */",
    'navTo(`/pages/recipe/index?id=${dish.id}&meal=${',
    '  this.data.selectedMeal',
    '}&date=${this.data.selectedDate}`)',
    "openPage('/pages/kitchen/index?category=' + encodeURIComponent(id))",
    "openPage('/pages/recipe/index?id=' + id)",
    "wx.redirectTo({ url: '/pages/checkout/index?meal=lunch&date=2026-12-18' })",
    'navTo(`/pages/${name}/index?id=1`)',
    "navTo('/pages/orders/index?tag=' + encodeURIComponent(a + '&b=' + c))"
  ].join('\n')
  const entries = queryEncoding.extractRouteQueryValues(source)
  const flat = entries.map(
    (item: any) =>
      `${item.route}|${item.param}|${item.dynamic ? 'dyn' : 'static'}|${
        item.encoded ? 'enc' : 'raw'
      }`
  )
  assert.deepEqual(flat, [
    '/pages/recipe/index|id|dyn|raw',
    '/pages/recipe/index|meal|dyn|raw',
    '/pages/recipe/index|date|dyn|raw',
    '/pages/kitchen/index|category|dyn|enc',
    '/pages/recipe/index|id|dyn|raw',
    '/pages/checkout/index|meal|static|raw',
    '/pages/checkout/index|date|static|raw',
    '/pages/orders/index|tag|dyn|enc'
  ])
})

test('checkQueryEncoding 拦截未编码的自由文本动态参数，安全参数放行', () => {
  const files = [
    {
      rel: 'pages/home/index.ts',
      source: [
        'navTo(`/pages/kitchen/index?tag=${tag}`)',
        "openPage('/pages/dish-edit/index?name=' + name)",
        'navTo(`/pages/kitchen/index?category=${encodeURIComponent(id)}`)',
        "navTo('/pages/recipe/index?id=' + id)",
        'navTo(`/pages/orders/index?meal=${meal}&date=${date}`)',
        'navTo(`/pages/recipe/index?keyword=${kw}&copyFrom=${copyFrom}`)'
      ].join('\n')
    }
  ]
  const problems = queryEncoding.checkQueryEncoding(files, {})
  assert.equal(problems.length, 3)
  assert.ok(problems[0].indexOf('tag') > -1)
  assert.ok(problems[1].indexOf('name') > -1)
  assert.ok(problems[2].indexOf('keyword') > -1)
})

test('paramDecodedInOnLoad 识别直接解码、变量中转解码与解构别名解码', () => {
  const direct = `
    Page({
      onLoad(options: any) {
        const name = options.name ? decodeURIComponent(options.name).trim() : ''
        this.setData({ name })
      }
    })
  `
  assert.equal(queryEncoding.paramDecodedInOnLoad(direct, 'name'), true)
  assert.equal(queryEncoding.paramDecodedInOnLoad(direct, 'tag'), false)

  const variable = `
    Page({
      onLoad(options: any) {
        let tag = String((options && options.tag) || '')
        try {
          tag = decodeURIComponent(tag)
        } catch (e) {}
        const category = String((options && options.category) || '').trim()
        this.setData({ tag, category })
      }
    })
  `
  assert.equal(queryEncoding.paramDecodedInOnLoad(variable, 'tag'), true)
  assert.equal(queryEncoding.paramDecodedInOnLoad(variable, 'category'), false)

  const destructured = `
    Page({
      onLoad(options: any) {
        const { keyword: kw, tab } = options
        this.kw = decodeURIComponent(kw)
        this.tab = decodeURIComponent(options['tab'])
      },
      helper(options: any) {
        return decodeURIComponent(options.later)
      }
    })
  `
  assert.equal(queryEncoding.paramDecodedInOnLoad(destructured, 'keyword'), true)
  assert.equal(queryEncoding.paramDecodedInOnLoad(destructured, 'tab'), true)
  assert.equal(queryEncoding.paramDecodedInOnLoad(destructured, 'later'), false)
})

test('checkQueryEncoding 拦截编码了但目标页未解码的参数', () => {
  const files = [
    {
      rel: 'pages/report/index.ts',
      source: [
        'openPage(`/pages/kitchen/index?category=${encodeURIComponent(id)}`)',
        'openPage(`/pages/kitchen/index?tag=${encodeURIComponent(tag)}`)'
      ].join('\n')
    }
  ]
  const pageSources = {
    '/pages/kitchen/index': `
      Page({
        onLoad(options: any) {
          let tag = String((options && options.tag) || '')
          try { tag = decodeURIComponent(tag) } catch (e) {}
          const category = String((options && options.category) || '').trim()
          this.setData({ tag, category })
        }
      })
    `
  }
  const problems = queryEncoding.checkQueryEncoding(files, pageSources)
  assert.equal(problems.length, 1)
  assert.ok(problems[0].indexOf('category') > -1)
  assert.ok(problems[0].indexOf('decodeURIComponent') > -1)
  // 目标页未收录时跳过
  assert.deepEqual(queryEncoding.checkQueryEncoding(files, {}), [])
})

test('仓库内全部 TS 源码的跳转 query 编解码校验通过', () => {
  const appJson = JSON.parse(
    fs.readFileSync(path.join(ROOT, 'miniprogram', 'app.json'), 'utf8')
  )
  const pageSources: Record<string, string> = {}
  for (const page of appJson.pages || []) {
    const tsFile = path.join(ROOT, 'miniprogram', page + '.ts')
    if (fs.existsSync(tsFile)) {
      pageSources['/' + page] = fs.readFileSync(tsFile, 'utf8')
    }
  }
  const routeFiles = walk(path.join(ROOT, 'miniprogram'))
    .filter((file: string) => file.endsWith('.ts'))
    .map((file: string) => ({
      rel: path.relative(ROOT, file).replace(/\\/g, '/'),
      source: fs.readFileSync(file, 'utf8')
    }))
  const problems = queryEncoding.checkQueryEncoding(routeFiles, pageSources)
  assert.deepEqual(problems, [])
  const dynamicCount = queryEncoding.countDynamicQueryValues(routeFiles)
  assert.ok(dynamicCount >= 20, `动态 query 参数数量异常: ${dynamicCount}`)
})
