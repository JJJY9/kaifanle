import { test } from 'node:test'
import assert from 'node:assert/strict'

declare const require: any
declare const __dirname: string

const fs = require('fs')
const path = require('path')
const ROOT = path.resolve(__dirname, '..', '..')
const cloudRefs = require('../../scripts/cloud-refs')

test('extractClientActions 提取字面量动作并跳过注释、字符串与函数定义', () => {
  const source = `
    async function callApi<T>(action: string, payload?: any): Promise<T> {
      const url = 'callApi("notAnAction")'
      return action as any
    }
    // callApi('inComment')
    /* callApi('inBlockComment') */
    callApi<Category[]>('getCategories')
    callApi<{
      categoryId: string
      updated: number
    }>('batchUpdateDishCategory', { id })
    callApi<{ done: number; total: number }>('acceptPendingOrders')
    callApi<Map<string, Array<number>>>('getStats')
    callApi<{ fn: (x: number) => void }>('getMe')
    callApi('getCategories')
    const s = "callApi('inString')"
  `
  const result = cloudRefs.extractClientActions(source)
  assert.deepEqual(result.actions, [
    'getCategories',
    'batchUpdateDishCategory',
    'acceptPendingOrders',
    'getStats',
    'getMe'
  ])
  assert.equal(result.dynamic.length, 0)
})

test('extractClientActions 标出动态 action 参数', () => {
  const source = `
    callApi('getMe')
    callApi(actionName, payload)
    callApi<Order[]>(\`get\${kind}\`, payload)
    callApi<String>(x)
  `
  const result = cloudRefs.extractClientActions(source)
  assert.deepEqual(result.actions, ['getMe'])
  assert.equal(result.dynamic.length, 3)
  assert.ok(result.dynamic.every((d: any) => typeof d.line === 'number'))
  assert.equal(result.dynamic[0].line, 3)
})

test('extractServerRoutes 解析 case 与处理函数', () => {
  const source = `
async function route(action, payload, openid) {
  switch (action) {
    case 'getCategories':
      return getCategories()
    case 'createOrder':
      return createOrder(payload, openid)
    case 'asyncHandler':
      return await loadThing(payload)
    case 'broken':
      console.log('no return here')
      throw new Error('bad')
    default:
      throw new Error('未知操作: ' + action)
  }
}
function getCategories() {}
`
  const routes = cloudRefs.extractServerRoutes(source)
  assert.deepEqual(
    routes.map((r: any) => [r.action, r.handler]),
    [
      ['getCategories', 'getCategories'],
      ['createOrder', 'createOrder'],
      ['asyncHandler', 'loadThing'],
      ['broken', null]
    ]
  )
  assert.equal(routes[0].line, 4)
})

test('extractDefinedFunctions 识别顶层函数声明与变量定义', () => {
  const defined = cloudRefs.extractDefinedFunctions(`
const helper = (a) => a + 1
const MAX = 10
async function getMe() {}
function local() {
  const inner = 1
  return inner
}
`)
  assert.ok(defined.helper)
  assert.ok(defined.getMe)
  assert.ok(defined.local)
  assert.ok(defined.MAX)
  assert.ok(!defined.inner)
})

test('checkCloudRoutes 汇总各类路由问题', () => {
  const apiSource = `
    callApi('getMe')
    callApi('missingAction')
    callApi(dynAction)
  `
  const serverSource = `
async function route(action, payload, openid) {
  switch (action) {
    case 'getMe':
      return getMe(openid)
    case 'getMe':
      return getMe(openid)
    case 'typoHandler':
      return getMee(payload)
    case 'noReturn':
      console.log('oops')
    case 'deadAction':
      return deadAction()
    default:
      throw new Error('未知操作: ' + action)
  }
}
function getMe() {}
function deadAction() {}
`
  const problems = cloudRefs.checkCloudRoutes({ apiSource, serverSource })
  const joined = problems.join('\n')
  assert.ok(joined.includes('callApi 的 action 必须是字符串字面量'))
  assert.ok(joined.includes('客户端调用了未定义的服务端动作: missingAction'))
  assert.ok(joined.includes('route 重复定义了动作 getMe'))
  assert.ok(joined.includes('处理函数 getMee 未定义'))
  assert.ok(joined.includes('动作 noReturn 的 case 没有 return 调用处理函数'))
  assert.ok(joined.includes('服务端动作 deadAction 未被客户端调用'))
})

test('checkCloudRoutes 支持 allowUnusedActions 白名单', () => {
  const apiSource = `callApi('getMe')`
  const serverSource = `
async function route(action) {
  switch (action) {
    case 'getMe':
      return getMe()
    case 'timerOnly':
      return timerOnly()
    default:
      throw new Error('未知操作')
  }
}
function getMe() {}
function timerOnly() {}
`
  assert.equal(cloudRefs.checkCloudRoutes({ apiSource, serverSource }).length, 1)
  assert.deepEqual(
    cloudRefs.checkCloudRoutes({
      apiSource,
      serverSource,
      allowUnusedActions: ['timerOnly']
    }),
    []
  )
})

test('仓库现状：客户端动作与云函数路由完全对齐', () => {
  const apiSource = fs.readFileSync(
    path.join(ROOT, 'miniprogram', 'services', 'api.ts'),
    'utf8'
  )
  const serverSource = fs.readFileSync(
    path.join(ROOT, 'cloudfunctions', 'api', 'index.js'),
    'utf8'
  )
  const client = cloudRefs.extractClientActions(apiSource)
  const routes = cloudRefs.extractServerRoutes(serverSource)
  assert.ok(client.actions.length > 50)
  assert.equal(client.dynamic.length, 0)
  assert.equal(routes.length, client.actions.length)
  assert.ok(routes.every((r: any) => r.handler))
  assert.deepEqual(cloudRefs.checkCloudRoutes({ apiSource, serverSource }), [])
})
