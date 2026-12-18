import { test } from 'node:test'
import assert from 'node:assert/strict'

declare const require: any
declare const __dirname: string

const fs = require('fs')
const path = require('path')
const ROOT = path.resolve(__dirname, '..', '..')
const response = require('../../scripts/cloud-response')

const TYPES = `export interface MeInfo {
  openid: string
  isAdmin: boolean
  initialized: boolean
}

export interface Base {
  id: string
}

export interface Record2 extends Base {
  count: number
  note?: string
}

export type Summary = {
  total: number
  day: string
}

export type MaybeOrder = Summary | null
`

function analyze(apiSource: string, indexSource: string, extra?: any) {
  return response.analyzeCloudResponses({
    apiSource,
    indexSource,
    typesSource: TYPES,
    ...(extra || {})
  })
}

test('extractClientResponseCalls 解析内联 / 命名 / 跨行泛型并跳过函数定义与动态 action', () => {
  const api = `async function callApi<T>(action: string, payload?: any): Promise<T> {
  throw new Error('x')
}
export async function getMe() {
  return callApi<MeInfo>('getMe')
}
export async function getPage() {
  return callApi<{
    orders: string[]
    hasMore: boolean
    nextBeforeId?: string
  }>('getOrdersPage', { before: 0 })
}
function dynamic(action: string) {
  return callApi<any>(action)
}
`
  const calls = response.extractClientResponseCalls(api)
  assert.equal(calls.length, 2)
  assert.equal(calls[0].action, 'getMe')
  assert.equal(calls[0].typeText, 'MeInfo')
  assert.equal(calls[0].line, 5)
  assert.equal(calls[1].action, 'getOrdersPage')
  assert.ok(calls[1].typeText.indexOf('hasMore: boolean') > -1)
  assert.equal(calls[1].line, 8)
})

test('fieldsFromTypeText 支持 interface 继承 / 可选字段 / type 别名 / | null / 交叉类型', () => {
  const cloudPayload = require('../../scripts/cloud-payload')
  const ctx = cloudPayload.parseTypeDefs(TYPES)
  const record = response.fieldsFromTypeText('Record2', ctx, new Set())
  assert.deepEqual(record, [
    { name: 'count', optional: false },
    { name: 'note', optional: true },
    { name: 'id', optional: false }
  ])
  const inline = response.fieldsFromTypeText(
    '{ a: string; b?: number }',
    ctx,
    new Set()
  )
  assert.deepEqual(inline, [
    { name: 'a', optional: false },
    { name: 'b', optional: true }
  ])
  const maybe = response.fieldsFromTypeText('Summary | null', ctx, new Set())
  assert.deepEqual(maybe, [
    { name: 'total', optional: false },
    { name: 'day', optional: false }
  ])
  const inter = response.fieldsFromTypeText(
    '{ a: string } & { b?: number }',
    ctx,
    new Set()
  )
  assert.deepEqual(inter, [
    { name: 'a', optional: false },
    { name: 'b', optional: true }
  ])
  // 数组 / 泛型 / 未知命名类型无法静态确定结构 → null（跳过）
  assert.equal(response.fieldsFromTypeText('MeInfo[]', ctx, new Set()), null)
  assert.equal(
    response.fieldsFromTypeText('Array<MeInfo>', ctx, new Set()),
    null
  )
  assert.equal(
    response.fieldsFromTypeText('Partial<MeInfo>', ctx, new Set()),
    null
  )
  assert.equal(response.fieldsFromTypeText('any', ctx, new Set()), null)
})

test('extractHandlerReturnShapes 只统计处理函数自身 return 的对象字面量键', () => {
  const index = `async function getMe(openid) {
  try {
    return {
      openid,
      isAdmin: Boolean(openid) && 1 > 0,
      initialized: true
    }
  } catch (e) {
    if (e) {
      return { openid, isAdmin: false, initialized: false }
    }
    return null
  }
}

async function list(openid) {
  const rows = (res.data || []).map((row) => {
    return { id: row._id, secret: 'x' }
  })
  return {
    rows: rows.map((r) => r.id),
    total: rows.length
  }
}

async function opaque(x) {
  const out = withId(x)
  if (!out) {
    return null
  }
  return out
}

async function spreadReturn(x) {
  return { ...x, ok: true }
}

async function arrayReturn() {
  return []
}
`
  const shapes = response.extractHandlerReturnShapes(index)
  assert.deepEqual(shapes.getMe.keys.slice().sort(), [
    'initialized',
    'isAdmin',
    'openid'
  ])
  assert.equal(shapes.getMe.open, false)
  // 嵌套 map 回调里的 return 不计入，shorthand 键 rows/total 计入
  assert.deepEqual(shapes.list.keys.slice().sort(), ['rows', 'total'])
  assert.equal(shapes.list.open, false)
  // 返回变量 → open 跳过
  assert.equal(shapes.opaque.open, true)
  // 展开键 → open 跳过
  assert.equal(shapes.spreadReturn.open, true)
  // 没有任何对象字面量 return → open 跳过
  assert.equal(shapes.arrayReturn.open, true)
})

const ROUTE = `async function route(action, payload, openid) {
  switch (action) {
    case 'getMe':
      return getMe(openid)
    case 'getRecord2':
      return getRecord2()
    case 'getSummary':
      return getSummary()
    default:
      throw new Error('未知操作')
  }
}
`

test('analyzeCloudResponses 字段一致时通过，缺必填字段与多余字段都报错', () => {
  const index =
    `async function getMe(openid) {
  return { openid, isAdmin: true, initialized: false }
}
async function getRecord2() {
  return { count: 1, id: 'a' }
}
async function getSummary() {
  return { total: 3, day: '2026-12-18', extraField: 1 }
}
` + ROUTE
  const ok = analyze(`callApi<MeInfo>('getMe')`, index)
  assert.deepEqual(ok.problems, [])
  assert.deepEqual(ok.checked, ['getMe'])

  // note 是可选字段，服务端不返回不算错
  const optional = analyze(`callApi<Record2>('getRecord2')`, index)
  assert.deepEqual(optional.problems, [])

  const missing = analyze(
    `const x = 1
const y = callApi<{ openid: string; isAdmin: boolean; initialized: boolean; isBoss: boolean }>('getMe')`,
    index
  )
  assert.equal(missing.problems.length, 1)
  assert.ok(missing.problems[0].indexOf('action getMe') > -1)
  assert.ok(missing.problems[0].indexOf('api.ts:2') > -1)
  assert.ok(missing.problems[0].indexOf('"isBoss"') > -1)
  assert.ok(missing.problems[0].indexOf('getMe') > -1)

  const extra = analyze(`callApi<Summary>('getSummary')`, index)
  assert.equal(extra.problems.length, 1)
  assert.ok(extra.problems[0].indexOf('"extraField"') > -1)

  const exempt = analyze(`callApi<Summary>('getSummary')`, index, {
    allowExtraServerKeys: ['getSummary.extraField']
  })
  assert.deepEqual(exempt.problems, [])

  // 处理函数返回非字面量 → 跳过不误报
  const skipped = analyze(
    `callApi<MeInfo>('getMe')`,
    `async function getMe() {
  return build()
}
` + ROUTE
  )
  assert.deepEqual(skipped.problems, [])
  assert.deepEqual(skipped.checked, [])
  assert.equal(skipped.skipped.length, 1)
})

test('真实仓库云函数返回字段与客户端 callApi 期望字段一致', () => {
  const result = response.analyzeCloudResponses({
    apiSource: fs.readFileSync(
      path.join(ROOT, 'miniprogram', 'services', 'api.ts'),
      'utf8'
    ),
    indexSource: fs.readFileSync(
      path.join(ROOT, 'cloudfunctions', 'api', 'index.js'),
      'utf8'
    ),
    typesSource: fs.readFileSync(
      path.join(ROOT, 'miniprogram', 'services', 'types.ts'),
      'utf8'
    )
  })
  assert.deepEqual(
    result.problems,
    [],
    `返回字段不一致: ${result.problems.join('; ')}`
  )
  assert.ok(
    result.checked.length >= 15,
    `应至少校验 15 个 action，实际 ${result.checked.length}`
  )
  assert.ok(result.checked.indexOf('getStats') > -1)
  assert.ok(result.checked.indexOf('getKitchenReport') > -1)
  assert.ok(result.checked.indexOf('getOrdersPage') > -1)
  assert.ok(result.checked.indexOf('getWeekMenus') > -1)
})
