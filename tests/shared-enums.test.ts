import { test } from 'node:test'
import assert from 'node:assert/strict'

declare const require: any
declare const __dirname: string

const fs = require('fs')
const path = require('path')
const ROOT = path.resolve(__dirname, '..', '..')
const MINI = path.join(ROOT, 'miniprogram')
const sharedEnums = require('../../scripts/shared-enums')

test('解析器：字符串映射 / 数组映射 / 字符串数组 / 对象数组 id / 联合类型', () => {
  const source = `
  // const FAKE = { a: '1' }
  export const STATUS_STEP_TEXT = {
    pending: '已下单',
    // 注释掉的条目不算
    ready: '出锅啦',
    'quotedKey': "引号键，带 \\"转义\\""
  }
  export const NEXT_STATUS = {
    pending: 'accepted',
    accepted: 'cooking'
  }
  export const MEALS = [
    { id: 'breakfast', name: '早餐' },
    { id: 'lunch', name: '午餐' }
  ]
  `
  assert.deepEqual(sharedEnums.parseConstStringMap(source, 'STATUS_STEP_TEXT'), [
    ['pending', '已下单'],
    ['ready', '出锅啦'],
    ['quotedKey', '引号键，带 "转义"']
  ])
  assert.equal(sharedEnums.parseConstStringMap(source, 'FAKE'), null)
  assert.deepEqual(sharedEnums.parseConstStringMap(source, 'NEXT_STATUS'), [
    ['pending', 'accepted'],
    ['accepted', 'cooking']
  ])
  assert.deepEqual(sharedEnums.parseConstObjectIdArray(source, 'MEALS'), [
    'breakfast',
    'lunch'
  ])
  assert.equal(
    sharedEnums.parseConstStringArray(`const MEALS = ['a', 1]`, 'MEALS'),
    null
  )
  assert.deepEqual(
    sharedEnums.parseConstStringArray(`const MEALS = ['a', 'b',]`, 'MEALS'),
    ['a', 'b']
  )
  assert.deepEqual(
    sharedEnums.parseConstStringArrayMap(
      `const ALLOWED_TRANSITIONS = {\n  pending: ['accepted', 'cancelled'],\n  ready: ['completed']\n}`,
      'ALLOWED_TRANSITIONS'
    ),
    [
      ['pending', ['accepted', 'cancelled']],
      ['ready', ['completed']]
    ]
  )
})

test('联合类型：多行引导竖线 / 接口属性 / 混入标识符时返回 null', () => {
  const types = `
  export type OrderStatus =
    | 'pending'
    | 'accepted'
    | 'cancelled'

  export type Mixed = 'a' | number
  export type Alias = OtherType

  export interface Dish {
    id: string
    status: 'on' | 'soldout' | 'off'
    price: number
  }
  `
  assert.deepEqual(sharedEnums.extractTypeUnion(types, 'OrderStatus'), [
    'pending',
    'accepted',
    'cancelled'
  ])
  assert.equal(sharedEnums.extractTypeUnion(types, 'Mixed'), null)
  assert.equal(sharedEnums.extractTypeUnion(types, 'Alias'), null)
  assert.deepEqual(sharedEnums.extractInterfacePropUnion(types, 'Dish', 'status'), [
    'on',
    'soldout',
    'off'
  ])
  assert.equal(
    sharedEnums.extractInterfacePropUnion(types, 'Dish', 'missing'),
    null
  )
})

const CONSISTENT = {
  constantsSource: `
  export const MEALS = [
    { id: 'breakfast', name: '早餐' },
    { id: 'lunch', name: '午餐' },
    { id: 'dinner', name: '晚餐' }
  ]
  export const STATUS_STEP_TEXT = {
    pending: '已下单',
    accepted: '已接单',
    cooking: '制作中',
    cancelled: '已取消'
  }
  export const NEXT_STATUS = {
    pending: 'accepted',
    accepted: 'cooking'
  }
  `,
  typesSource: `
  export type MealId = 'breakfast' | 'lunch' | 'dinner'
  export type OrderStatus = 'pending' | 'accepted' | 'cooking' | 'cancelled'
  export type WishStatus = 'pending' | 'done'
  export interface Dish { status: 'on' | 'off' }
  `,
  cloudSource: `
  const RATING_TAGS = ['好吃', '准时']
  const STEP_TITLES = {
    pending: '已下单',
    accepted: '已接单',
    cooking: '制作中',
    cancelled: '已取消'
  }
  const ALLOWED_TRANSITIONS = {
    pending: ['accepted', 'cancelled'],
    accepted: ['cooking', 'cancelled']
  }
  const MEALS = ['breakfast', 'lunch', 'dinner']
  const MEAL_KEYS = ['breakfast', 'lunch', 'dinner']
  const DISH_STATUS = ['on', 'off']
  const WISH_STATUS = ['pending', 'done']
  `,
  orderDetailSource: `const RATING_TAGS = ['好吃', '准时']`
}

test('口径一致时 checkSharedEnums 返回空数组', () => {
  assert.deepEqual(sharedEnums.checkSharedEnums(CONSISTENT), [])
  // 任一侧缺失时跳过对应项，不误报
  assert.deepEqual(sharedEnums.checkSharedEnums({}), [])
})

test('探针：文案、流转、枚举、餐次顺序、评价标签漂移都会报错', () => {
  // 时间线文案不一致
  let problems = sharedEnums.checkSharedEnums({
    ...CONSISTENT,
    cloudSource: CONSISTENT.cloudSource.replace(
      `accepted: '已接单'`,
      `accepted: '已接单 · 锅已热'`
    )
  })
  assert.equal(problems.length, 1)
  assert.ok(problems[0].includes('已接单 · 锅已热'))

  // 客户端下一步不在云端允许流转里
  problems = sharedEnums.checkSharedEnums({
    ...CONSISTENT,
    constantsSource: CONSISTENT.constantsSource.replace(
      `pending: 'accepted'`,
      `pending: 'completed'`
    )
  })
  assert.equal(problems.length, 1)
  assert.ok(problems[0].includes('pending → completed'))

  // 云端新增状态客户端 OrderStatus 未跟上
  problems = sharedEnums.checkSharedEnums({
    ...CONSISTENT,
    cloudSource: CONSISTENT.cloudSource.replace(
      `accepted: ['cooking', 'cancelled']`,
      `accepted: ['cooking', 'cancelled', 'refunded']`
    )
  })
  assert.equal(problems.length, 1)
  assert.ok(problems[0].includes('refunded'))

  // 云端允许的流转起点客户端没有 NEXT_STATUS（状态枚举本身两边一致）
  problems = sharedEnums.checkSharedEnums({
    ...CONSISTENT,
    typesSource: CONSISTENT.typesSource.replace(
      `'pending' | 'accepted' | 'cooking' | 'cancelled'`,
      `'pending' | 'accepted' | 'cooking' | 'cancelled' | 'ready'`
    ),
    cloudSource: CONSISTENT.cloudSource.replace(
      `accepted: ['cooking', 'cancelled']`,
      `accepted: ['cooking', 'cancelled'],\n    ready: ['cancelled']`
    )
  })
  assert.equal(problems.length, 1)
  assert.ok(problems[0].includes('"ready"'))
  assert.ok(problems[0].includes('NEXT_STATUS 缺少'))

  // 餐次顺序 / 评价标签
  problems = sharedEnums.checkSharedEnums({
    ...CONSISTENT,
    constantsSource: CONSISTENT.constantsSource.replace(
      `{ id: 'breakfast', name: '早餐' },\n    { id: 'lunch', name: '午餐' }`,
      `{ id: 'lunch', name: '午餐' },\n    { id: 'breakfast', name: '早餐' }`
    ),
    orderDetailSource: `const RATING_TAGS = ['好吃']`
  })
  assert.equal(problems.length, 2)
  assert.ok(problems.some(p => p.includes('餐次列表')))
  assert.ok(problems.some(p => p.includes('评价标签')))
})

test('全仓库集成：客户端与云函数共享枚举口径一致，漂移探针可被检出', () => {
  const input: Record<string, string> = {
    constantsSource: fs.readFileSync(
      path.join(MINI, 'utils', 'constants.ts'),
      'utf8'
    ),
    typesSource: fs.readFileSync(
      path.join(MINI, 'services', 'types.ts'),
      'utf8'
    ),
    cloudSource: fs.readFileSync(
      path.join(ROOT, 'cloudfunctions', 'api', 'index.js'),
      'utf8'
    ),
    orderDetailSource: fs.readFileSync(
      path.join(MINI, 'pages', 'order-detail', 'index.ts'),
      'utf8'
    )
  }
  assert.deepEqual(sharedEnums.checkSharedEnums(input), [])

  // 探针：把云函数 cooking 的允许流转改成 cancelled，客户端 NEXT_STATUS 的 cooking → ready 就会失配
  const probeCloud = input.cloudSource.replace(
    `cooking: ['ready']`,
    `cooking: ['cancelled']`
  )
  assert.notEqual(probeCloud, input.cloudSource)
  const probeProblems = sharedEnums.checkSharedEnums({
    ...input,
    cloudSource: probeCloud
  })
  assert.equal(probeProblems.length, 1)
  assert.ok(probeProblems[0].includes('cooking → ready'))
})
