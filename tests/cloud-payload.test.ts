import { test } from 'node:test'
import assert from 'node:assert/strict'

declare const require: any
declare const __dirname: string

const fs = require('fs')
const path = require('path')
const ROOT = path.resolve(__dirname, '..', '..')
const cloudPayload = require('../../scripts/cloud-payload')

test('scanCode 等长抹掉注释/字符串/模板文本/正则并保留 ${} 表达式', () => {
  const source = [
    "const a = 'payload.ghost' // payload.fake",
    'const b = `x${payload.real}y` /* payload.block */',
    'const c = /^cloud:\\/\\//.test(s) && /["\']/.test(t)',
    'const d = a / b / c'
  ].join('\n')
  const code = cloudPayload.scanCode(source)
  assert.equal(code.length, source.length)
  assert.ok(code.indexOf('ghost') === -1)
  assert.ok(code.indexOf('fake') === -1)
  assert.ok(code.indexOf('block') === -1)
  assert.ok(code.indexOf('payload.real') > -1)
  // 正则整段被抹掉，避免里面的引号/反斜杠干扰后续扫描
  assert.ok(code.indexOf('/^cloud') === -1)
  // 普通除法不被当成正则
  assert.ok(code.indexOf('a / b / c') > -1)
})

test('extractClientPayloads 解析字面量、内联类型、types.ts 命名类型与动态 payload', () => {
  const api = `
    export async function f1(payload: { id: string; note?: string }): Promise<any> {
      return callApi<any>('inlineType', payload)
    }
    export async function f2(payload: DishInput): Promise<any> {
      return callApi<any>('namedType', payload)
    }
    export async function f3(id: string): Promise<any> {
      return callApi<any>('literal', { id, 'name': 1, extra: { deep: [1, 2] } })
    }
    export async function f4(): Promise<any> {
      return callApi<any>('noPayload')
    }
    export async function f5(payload: any): Promise<any> {
      return callApi<any>('spread', { ...payload, id: 1 })
    }
    export async function f6(x: string): Promise<any> {
      return callApi<any>('unknownIdent', x)
    }
  `
  const types = `
    export interface Base { baseKey: string }
    export interface DishInput extends Base {
      // id?: string
      'quoted-key': number
      name: string
      nested: Record<string, Array<{ a: number; b: number }>>
      fn?: (x: number) => { ret: string }
    }
    export type Alias = { one: string } | { two: number }
    export type Bad = string
    export interface Indexed { [key: string]: any }
  `
  const calls = cloudPayload.extractClientPayloads(api, types)
  assert.deepEqual(
    calls.inlineType.map((c: any) => c.keys),
    [['id', 'note']]
  )
  assert.deepEqual(
    calls.namedType.map((c: any) => c.keys),
    [['quoted-key', 'name', 'nested', 'fn', 'baseKey']]
  )
  assert.deepEqual(
    calls.literal.map((c: any) => c.keys),
    [['id', 'name', 'extra']]
  )
  assert.deepEqual(calls.noPayload.map((c: any) => c.keys), [[]])
  assert.deepEqual(calls.spread.map((c: any) => c.keys), [null])
  assert.deepEqual(calls.unknownIdent.map((c: any) => c.keys), [null])

  const ctx = cloudPayload.parseTypeDefs(types)
  assert.deepEqual(cloudPayload.keysFromTypeText('Alias', ctx, new Set()), [
    'one',
    'two'
  ])
  assert.equal(cloudPayload.keysFromTypeText('Bad', ctx, new Set()), null)
  assert.equal(cloudPayload.keysFromTypeText('Indexed', ctx, new Set()), null)
  assert.equal(cloudPayload.keysFromTypeText('string[]', ctx, new Set()), null)
})

test('extractRoutePayloads 解析直接读字段与整包透传位置', () => {
  const server = `
    async function route(action, payload, openid) {
      switch (action) {
        case 'direct':
          return getDish(payload.id, openid)
        case 'bracket':
          return getDish(payload['id'], openid)
        case 'whole':
          return saveThing(payload, openid)
        case 'none':
          return listThings(openid)
        case 'weird':
          return fn(payload || {}, openid)
        default:
          throw new Error('未知操作: ' + action)
      }
    }
    async function getDish(id, openid) { return id }
    async function saveThing(payload, openid) { return payload }
    async function listThings(openid) { return [] }
    function fn(a, b) { return a }
  `
  const routes = cloudPayload.extractRoutePayloads(server)
  assert.deepEqual(routes.direct.directKeys, ['id'])
  assert.equal(routes.direct.paramIndex, -1)
  assert.deepEqual(routes.bracket.directKeys, ['id'])
  assert.equal(routes.whole.handler, 'saveThing')
  assert.equal(routes.whole.paramIndex, 0)
  assert.equal(routes.none.handler, 'listThings')
  assert.equal(routes.none.paramIndex, -1)
  assert.equal(routes.weird.opaque, true)
})

function analyzeWith(server: string, fnName: string, paramIndex = 0) {
  const code = cloudPayload.scanCode(server)
  // 通过完整校验入口没法直接拿 fnTable，这里用导出的 analyzeCloudPayloads 间接覆盖，
  // 因此把处理函数和最小 route / api 一起喂进去
  return cloudPayload.analyzeCloudPayloads({
    apiSource: `
      export async function call(): Promise<any> {
        return callApi<any>('act', { a: 1 })
      }
    `,
    indexSource: `
      async function route(action, payload, openid) {
        switch (action) {
          case 'act':
            return ${fnName}(payload)
          default:
            throw new Error('x')
        }
      }
      ${server}
    `,
    typesSource: ''
  })
}

test('analyzeCloudPayloads 识别显式字段读取并把判空/守卫写法视为封闭', () => {
  const res = cloudPayload.analyzeCloudPayloads({
    apiSource: `
      export async function call(): Promise<any> {
        return callApi<any>('act', { a: 1, b: 1, c: 1, d: 1, e: 1, f: 1, h: 1 })
      }
    `,
    indexSource: `
    async function route(action, payload, openid) {
      switch (action) {
        case 'act':
          return act(payload)
        default:
          throw new Error('x')
      }
    }
    async function act(payload) {
      if (!payload) return null
      if (typeof payload === 'undefined' || payload === null) return null
      const a = payload.a
      const b = payload?.b
      const c = payload['c']
      const d = Number(payload && payload.d) || 0
      const { e, f: g = 1 } = payload
      const h = payload && payload.h ? payload.h : ''
      return [a, b, c, d, e, g, h]
    }
    `,
    typesSource: ''
  })
  assert.deepEqual(res.problems, [])
  assert.ok(res.checked.indexOf('act') > -1)
  const detail = res.details.find((d: any) => d.action === 'act')
  assert.deepEqual(detail.serverKeys, ['a', 'b', 'c', 'd', 'e', 'f', 'h'])
})

test('analyzeCloudPayloads 把透传给同文件顶层函数的字段并入读取集合', () => {
  const res = cloudPayload.analyzeCloudPayloads({
    apiSource: `
      export async function call(): Promise<any> {
        return callApi<any>('act', { id: '1', price: 2, priceBase: 2, priceOnly: true })
      }
    `,
    indexSource: `
      async function route(action, payload, openid) {
        switch (action) {
          case 'act':
            return saveDish(payload, openid)
          default:
            throw new Error('x')
        }
      }
      async function saveDish(payload, openid) {
        if (payload && payload.priceOnly) {
          return updatePriceOnly(payload)
        }
        return payload.id
      }
      async function updatePriceOnly(input) {
        return [input.id, input.price, input.priceBase]
      }
    `,
    typesSource: ''
  })
  // updatePriceOnly 的参数名是 input，与调用方 payload 不同名，但同一位置透传仍应被追踪
  assert.deepEqual(res.problems, [])
  const detail = res.details.find((d: any) => d.action === 'act')
  assert.deepEqual(detail.serverKeys, ['id', 'price', 'priceBase', 'priceOnly'])
})

test('analyzeCloudPayloads 遇到无法静态确定读取集合的写法标记 open 并跳过', () => {
  const cases = [
    'const x = Object.assign({}, payload)',
    'const x = { ...payload }',
    'const x = payload[key]',
    'const x = payload',
    'const x = normalize(payload || {})',
    'return saveSyncedDoc(payload)'
  ]
  cases.forEach((line) => {
    const res = analyzeWith(
      `
      async function act(payload) {
        if (!payload) return null
        ${line}
        return null
      }
      async function saveSyncedDoc(input) { return Object.keys(input) }
      `,
      'act'
    )
    // open 的 action 不进 checked，也不误报
    assert.equal(res.checked.indexOf('act'), -1, line)
    assert.equal(res.skipped.some((s: any) => s.action === 'act'), true, line)
    assert.deepEqual(res.problems, [], line)
  })
})

test('checkPayloadConsistency 双向报错：服务端读了客户端没传 / 客户端传了服务端不读', () => {
  const res = cloudPayload.analyzeCloudPayloads({
    apiSource: `
      export async function call(): Promise<any> {
        return callApi<any>('act', { id: '1', typo: 'x' })
      }
    `,
    indexSource: `
      async function route(action, payload, openid) {
        switch (action) {
          case 'act':
            return act(payload, openid)
          default:
            throw new Error('x')
        }
      }
      async function act(payload) {
        const id = payload.id
        const note = payload.note
        return [id, note]
      }
    `,
    typesSource: ''
  })
  assert.equal(res.problems.length, 2)
  assert.ok(
    res.problems.some(
      (p: string) => p.indexOf('act') > -1 && p.indexOf('payload.note') > -1
    )
  )
  assert.ok(
    res.problems.some(
      (p: string) => p.indexOf('"typo"') > -1 && p.indexOf('api.ts:3') > -1
    )
  )

  const allowed = cloudPayload.analyzeCloudPayloads({
    apiSource: `
      export async function call(): Promise<any> {
        return callApi<any>('act', { id: '1', extra: 'x' })
      }
    `,
    indexSource: `
      async function route(action, payload, openid) {
        switch (action) {
          case 'act':
            return act(payload, openid)
          default:
            throw new Error('x')
        }
      }
      async function act(payload) {
        return payload.id
      }
    `,
    typesSource: '',
    allowExtra: ['act.extra']
  })
  assert.deepEqual(allowed.problems, [])
})

test('checkPayloadConsistency 动态调用点跳过缺字段校验，但仍校验静态调用点多传字段', () => {
  const res = cloudPayload.analyzeCloudPayloads({
    apiSource: `
      export async function a(payload: any): Promise<any> {
        return callApi<any>('act', { id: '1', typo: 'x' })
      }
      export async function b(): Promise<any> {
        return callApi<any>('act', { ...rest })
      }
    `,
    indexSource: `
      async function route(action, payload, openid) {
        switch (action) {
          case 'act':
            return act(payload, openid)
          default:
            throw new Error('x')
        }
      }
      async function act(payload) {
        return [payload.id, payload.note]
      }
    `,
    typesSource: ''
  })
  assert.equal(res.problems.length, 1)
  assert.ok(res.problems[0].indexOf('"typo"') > -1)
})

test('checkPayloadConsistency 不与 cloud-refs 重复报死路由/无客户端调用的 action', () => {
  const res = cloudPayload.analyzeCloudPayloads({
    apiSource: `
      export async function call(): Promise<any> {
        return callApi<any>('act')
      }
    `,
    indexSource: `
      async function route(action, payload, openid) {
        switch (action) {
          case 'act':
            return act(payload)
          case 'dead':
            return dead(payload)
          default:
            throw new Error('x')
        }
      }
      async function act(payload) {
        return 1
      }
      async function dead(payload) {
        return payload.whatever
      }
    `,
    typesSource: ''
  })
  assert.deepEqual(res.problems, [])
})

test('真实仓库：api.ts payload 与云函数处理函数读取双向一致', () => {
  const res = cloudPayload.analyzeCloudPayloads({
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
  assert.deepEqual(res.problems, [])
  assert.ok(res.checked.length >= 60)
  // 整个 payload 交给动态归一化/合并函数的 action 必须明确落在跳过名单里
  const skippedActions = res.skipped.map((s: any) => s.action).sort()
  assert.deepEqual(skippedActions, [
    'saveEaten',
    'saveFavorites',
    'saveMyProfile',
    'updateBusiness'
  ])
  // 抽查两个代表性 action 的读取集合
  const saveDish = res.details.find((d: any) => d.action === 'saveDish')
  assert.ok(saveDish.serverKeys.indexOf('priceOnly') > -1)
  const createOrder = res.details.find((d: any) => d.action === 'createOrder')
  assert.ok(createOrder.clientKeys.indexOf('amount') > -1)
  assert.equal(createOrder.serverKeys.indexOf('amount'), -1)
  assert.ok(
    cloudPayload.ALLOW_EXTRA_CLIENT_KEYS.indexOf('createOrder.amount') > -1
  )
})
