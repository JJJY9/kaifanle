import { test } from 'node:test'
import assert from 'node:assert/strict'

declare const require: any
declare const __dirname: string

const fs = require('fs')
const path = require('path')
const ROOT = path.resolve(__dirname, '..', '..')
const projectRefs = require('../../scripts/project-refs')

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

test('extractPageRoutes 提取字符串路由并跳过注释与动态前缀', () => {
  const source = `
    // 注释里的示例 /pages/ghost/index 不算
    /*
     * 块注释 /pages/ghost2/index
     */
    wx.navigateTo({ url: '/pages/home/index' })
    wx.redirectTo({ url: \`/pages/order-detail/index?id=\${id}\` })
    wx.switchTab({ url: '/pages/orders/index' })
    const dyn = \`/pages/\${dir}/index\`
    const prefix = '/pages/' + name
    const again = '/pages/home/index#top'
  `
  assert.deepEqual(projectRefs.extractPageRoutes(source), [
    '/pages/home/index',
    '/pages/order-detail/index',
    '/pages/orders/index'
  ])
})

test('findUnknownRoutes 报出未在 app.json 注册的页面路由', () => {
  const files = [
    { rel: 'pages/home/index.ts', source: `wx.navigateTo({ url: '/pages/home/index' })` },
    {
      rel: 'pages/home/index.wxml',
      source: `<navigator url="/pages/not-exist/index"></navigator>`
    },
    {
      rel: 'pages/home/index.ts',
      source: `wx.navigateTo({ url: \`/pages/orders/index?id=\${1}\` })`
    }
  ]
  const problems = projectRefs.findUnknownRoutes(files, [
    'pages/home/index',
    'pages/orders/index'
  ])
  assert.equal(problems.length, 1)
  assert.ok(problems[0].indexOf('pages/not-exist/index') > -1)
  assert.ok(problems[0].indexOf('pages/home/index.wxml') > -1)
})

test('checkServiceParity 校验 api 与 demo 导出动作一一对应并支持别名', () => {
  const api = `
    export async function getCategories() {}
    export async function createOrder() {}
    export async function getFavoritesCloud() {}
  `
  const demo = `
    export async function getCategories() {}
    export async function getFavorites() {}
  `
  assert.deepEqual(
    projectRefs.checkServiceParity(api, demo, { getFavoritesCloud: 'getFavorites' }),
    ['api 动作 createOrder 在 demo 服务中缺少对应实现']
  )
  const demoExtra = `
    export async function getCategories() {}
    export async function createOrder() {}
    export async function getFavorites() {}
    export async function strayAction() {}
  `
  assert.deepEqual(
    projectRefs.checkServiceParity(api, demoExtra, {
      getFavoritesCloud: 'getFavorites'
    }),
    ['demo 动作 strayAction 在 api 服务中缺少对应封装']
  )
})

test('仓库内全部路由引用与 api/demo 动作对齐', () => {
  const appJsonPath = path.join(ROOT, 'miniprogram', 'app.json')
  const appJson = JSON.parse(fs.readFileSync(appJsonPath, 'utf8'))
  const files = walk(path.join(ROOT, 'miniprogram'))
    .filter((file: string) => /\.(ts|js|wxml)$/.test(file) && !file.endsWith('.d.ts'))
    .map((file: string) => ({
      rel: path.relative(ROOT, file),
      source: fs.readFileSync(file, 'utf8')
    }))
  const problems = projectRefs.findUnknownRoutes(files, appJson.pages || [])
  assert.deepEqual(problems, [], problems.join('; '))

  const apiPath = path.join(ROOT, 'miniprogram', 'services', 'api.ts')
  const demoPath = path.join(ROOT, 'miniprogram', 'services', 'demo.ts')
  const parity = projectRefs.checkServiceParity(
    fs.readFileSync(apiPath, 'utf8'),
    fs.readFileSync(demoPath, 'utf8'),
    {
      getFavoritesCloud: 'getFavorites',
      saveFavoritesCloud: 'saveFavorites',
      getEatenCloud: 'getEaten',
      saveEatenCloud: 'saveEaten'
    }
  )
  assert.deepEqual(parity, [], parity.join('; '))
  assert.ok(
    projectRefs.extractExportedFunctions(fs.readFileSync(apiPath, 'utf8')).length >= 60
  )
})
