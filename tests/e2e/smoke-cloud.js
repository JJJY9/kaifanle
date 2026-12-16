#!/usr/bin/env node
/**
 * 云函数本地冒烟测试：用内存数据库桩替代 wx-server-sdk，
 * 覆盖初始化、菜单读取、下单计价、权限校验、状态流转、售罄拦截。
 * 用法：node tests/e2e/smoke-cloud.js
 */
const assert = require('assert')
const path = require('path')
const Module = require('module')

const store = new Map()
const sentMessages = []
const imgSecCheckTypes = []
const deletedFiles = []
let currentOpenid = 'admin-openid'
let transactionsEnabled = true
let beforeQueryUpdate = null
let beforeQueryGet = null
let beforeDocGet = null
let beforeDocRemove = null
let beforeAdd = null
let afterAdd = null

function chinaDate(offset) {
  const d = new Date(
    Date.now() + 8 * 60 * 60 * 1000 + (offset || 0) * 24 * 60 * 60 * 1000
  )
  return d.toISOString().slice(0, 10)
}

function ensure(name) {
  if (!store.has(name)) {
    store.set(name, new Map())
  }
  return store.get(name)
}

function clone(value) {
  return JSON.parse(JSON.stringify(value))
}

const command = {
  in(values) {
    return { __op: 'in', values }
  },
  push(values) {
    return { __op: 'push', values }
  },
  gte(value) {
    return { __op: 'gte', value }
  },
  lt(value) {
    return { __op: 'lt', value }
  },
  lte(value) {
    return { __op: 'lte', value }
  },
  exists(value) {
    return { __op: 'exists', value }
  },
  neq(value) {
    return { __op: 'neq', value }
  },
  inc(value) {
    return { __op: 'inc', value }
  },
  or(list) {
    return { __op: 'or', list }
  }
}

function matches(doc, cond) {
  if (cond && cond.__op === 'or') {
    return (cond.list || []).some(sub => matches(doc, sub))
  }
  return Object.keys(cond).every(key => {
    const expected = cond[key]
    const actual = doc[key]
    if (expected && expected.__op === 'in') {
      return expected.values.indexOf(actual) > -1
    }
    if (expected && expected.__op === 'gte') {
      return actual >= expected.value
    }
    if (expected && expected.__op === 'lt') {
      return actual < expected.value
    }
    if (expected && expected.__op === 'lte') {
      return actual <= expected.value
    }
    if (expected && expected.__op === 'exists') {
      return expected.value ? actual !== undefined : actual === undefined
    }
    if (expected && expected.__op === 'neq') {
      return actual !== expected.value
    }
    return actual === expected
  })
}

function applyData(doc, data) {
  Object.keys(data).forEach(key => {
    const value = data[key]
    if (value && value.__op === 'push') {
      doc[key] = (doc[key] || []).concat(value.values)
    } else if (value && value.__op === 'inc') {
      doc[key] = Number(doc[key] || 0) + Number(value.value)
    } else {
      doc[key] = value
    }
  })
}

function makeQuery(name, cond, order, limit) {
  return {
    where(nextCond) {
      return makeQuery(name, nextCond, order, limit)
    },
    orderBy(field, dir) {
      const orders = (Array.isArray(order) ? order : []).concat([
        { field, dir }
      ])
      return makeQuery(name, cond, orders, limit)
    },
    limit(n) {
      return makeQuery(name, cond, order, n)
    },
    async get() {
      if (typeof beforeQueryGet === 'function') {
        const hook = beforeQueryGet
        beforeQueryGet = null
        hook(name, cond)
      }
      let docs = Array.from(ensure(name).values())
        .filter(doc => matches(doc, cond))
        .map(clone)
      if (order && order.length) {
        docs.sort((a, b) => {
          for (const item of order) {
            const av = a[item.field]
            const bv = b[item.field]
            if (av === bv) {
              continue
            }
            return (av > bv ? 1 : -1) * (item.dir === 'desc' ? -1 : 1)
          }
          return 0
        })
      }
      if (typeof limit === 'number') {
        docs = docs.slice(0, limit)
      }
      return { data: docs }
    },
    async count() {
      return {
        total: Array.from(ensure(name).values()).filter(doc =>
          matches(doc, cond)
        ).length
      }
    },
    async update({ data }) {
      if (typeof beforeQueryUpdate === 'function') {
        const hook = beforeQueryUpdate
        beforeQueryUpdate = null
        hook(name, cond)
      }
      let updated = 0
      for (const doc of ensure(name).values()) {
        if (!matches(doc, cond)) {
          continue
        }
        applyData(doc, data)
        updated++
      }
      return { stats: { updated } }
    }
  }
}

function makeCollection(name) {
  ensure(name)
  return {
    doc(id) {
      return {
        async get() {
          if (typeof beforeDocGet === 'function') {
            const hook = beforeDocGet
            beforeDocGet = null
            hook(name, id)
          }
          const doc = ensure(name).get(id)
          if (!doc) {
            const err = new Error('document does not exist')
            err.errCode = -1
            throw err
          }
          return { data: clone(doc) }
        },
        async set({ data }) {
          ensure(name).set(id, Object.assign({ _id: id }, data))
          return { _id: id }
        },
        async update({ data }) {
          const doc = ensure(name).get(id)
          if (!doc) {
            throw new Error('document does not exist')
          }
          applyData(doc, data)
          return { stats: { updated: 1 } }
        },
        async remove() {
          if (typeof beforeDocRemove === 'function') {
            const hook = beforeDocRemove
            beforeDocRemove = null
            hook(name, id)
          }
          const existed = ensure(name).delete(id)
          return { stats: { removed: existed ? 1 : 0 } }
        }
      }
    },
    async add(args) {
      if (typeof beforeAdd === 'function') {
        const hook = beforeAdd
        beforeAdd = null
        hook(name, args)
      }
      // 支持自定义 _id（真实云数据库行为）：重复 _id 写入报错
      const customId = args && args.data && args.data._id
      const id = customId || `${name}-${Math.random().toString(36).slice(2, 10)}`
      if (ensure(name).has(id)) {
        const err = new Error('document already exists: ' + id)
        err.errCode = -502001
        throw err
      }
      ensure(name).set(id, Object.assign({}, args.data, { _id: id }))
      if (typeof afterAdd === 'function') {
        const hook = afterAdd
        afterAdd = null
        hook(name, args, id)
      }
      return { _id: id }
    },
    async count() {
      return { total: ensure(name).size }
    },
    where(cond) {
      return makeQuery(name, cond)
    },
    orderBy(field, dir) {
      return makeQuery(name, {}).orderBy(field, dir)
    },
    limit(n) {
      return makeQuery(name, {}).limit(n)
    },
    async get() {
      return makeQuery(name, {}).get()
    }
  }
}

const fakeSdk = {
  DYNAMIC_CURRENT_ENV: 'test-env',
  init() {},
  database() {
    const api = {
      command,
      async createCollection(name) {
        ensure(name)
      },
      collection: makeCollection
    }
    if (transactionsEnabled) {
      // 事务在当前单线程假库里退化为直接操作，接口保持一致
      api.startTransaction = async () => {
        if (!transactionsEnabled) {
          throw new Error('transaction disabled')
        }
        return {
          collection: makeCollection,
          async commit() {},
          async rollback() {}
        }
      }
    }
    return api
  },
  openapi: {
    subscribeMessage: {
      async send(payload) {
        sentMessages.push(payload)
        return { errCode: 0 }
      }
    },
    security: {
      async msgSecCheck({ content }) {
        if (String(content).indexOf('违规') > -1) {
          return { errCode: 0, result: { suggest: 'risky' } }
        }
        return { errCode: 0, result: { suggest: 'pass' } }
      },
      async imgSecCheck({ media }) {
        imgSecCheckTypes.push(String((media && media.contentType) || ''))
        const content = String((media && media.value) || '')
        if (content.indexOf('risky-throw') > -1) {
          const err = new Error(
            'openapi.security.imgSecCheck:fail risky content'
          )
          err.errCode = 87014
          throw err
        }
        if (content.indexOf('risky') > -1) {
          return { errCode: 87014 }
        }
        return { errCode: 0 }
      }
    }
  },
  async deleteFile({ fileList }) {
    ;(fileList || []).forEach(fileID => deletedFiles.push(String(fileID)))
    return { fileList: [] }
  },
  async downloadFile({ fileID }) {
    const id = String(fileID || '')
    if (id.indexOf('unavailable') > -1) {
      throw new Error('download failed')
    }
    if (id.indexOf('photo.jpg') > -1) {
      return {
        fileContent: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10])
      }
    }
    let content = 'safe-image'
    if (id.indexOf('throw') > -1) {
      content = 'risky-throw'
    } else if (id.indexOf('risky') > -1) {
      content = 'risky-image'
    }
    return { fileContent: Buffer.from(content) }
  },
  getWXContext() {
    return { OPENID: currentOpenid }
  }
}

const originalLoad = Module._load
Module._load = function (request, parent, isMain) {
  if (request === 'wx-server-sdk') {
    return fakeSdk
  }
  return originalLoad.apply(this, arguments)
}

// 打开订阅消息开关，验证通知逻辑（模板 ID 仅在测试进程内存里改）
const templatesPath = path.join(
  __dirname,
  '..',
  '..',
  'cloudfunctions',
  'api',
  'templates.js'
)
const templates = require(templatesPath)
templates.NEW_ORDER_TEMPLATE_ID = 'tpl-new-order'
templates.ORDER_STATUS_TEMPLATE_ID = 'tpl-order-status'
templates.MINIPROGRAM_STATE = 'trial'

const api = require(path.join(__dirname, '..', '..', 'cloudfunctions', 'api', 'index.js'))

async function call(action, payload, openid) {
  currentOpenid = openid
  return api.main({ action, payload })
}

async function run() {
  let res = await call('getMe', {}, 'admin-openid')
  assert.strictEqual(res.ok, true)
  assert.strictEqual(res.data.initialized, false)
  assert.strictEqual(res.data.isAdmin, false)

  res = await call('initDb', {}, 'admin-openid')
  assert.strictEqual(res.ok, true)
  assert.strictEqual(res.data.initialized, true)
  assert.strictEqual(res.data.isAdmin, true)

  res = await call('initDb', {}, 'admin-openid')
  assert.strictEqual(res.ok, true)
  assert.strictEqual(res.data.already, true)

  // 测试期间把三餐都开到 23:59，避免测试受当前时间影响
  res = await call(
    'updateBusiness',
    {
      breakfast: { open: true, deadline: '23:59' },
      lunch: { open: true, deadline: '23:59' },
      dinner: { open: true, deadline: '23:59' },
      closedNote: '测试休息',
      notice: '今晚有炖汤',
      noticeFrom: '2000-01-01',
      noticeUntil: '2099-01-01',
      recommendText: '雨天暖胃',
      lowStockThreshold: 7,
      dailyGoal: 200,
      monthlyGoal: 5000
    },
    'admin-openid'
  )
  assert.strictEqual(res.ok, true)
  assert.strictEqual(res.data.recommendText, '雨天暖胃')
  assert.strictEqual(res.data.lowStockThreshold, 7)
  assert.strictEqual(res.data.dailyGoal, 200)
  assert.strictEqual(res.data.monthlyGoal, 5000)
  assert.strictEqual(res.data.noticeFrom, '2000-01-01')
  assert.strictEqual(res.data.noticeUntil, '2099-01-01')

  res = await call('getBusiness', {}, 'girl-openid')
  assert.strictEqual(res.data.lunch.open, true)
  assert.strictEqual(res.data.lunch.deadline, '23:59')
  assert.strictEqual(res.data.notice, '今晚有炖汤')
  assert.strictEqual(res.data.recommendText, '雨天暖胃')
  assert.strictEqual(res.data.lowStockThreshold, 7)
  assert.strictEqual(res.data.noticeFrom, '2000-01-01')
  assert.strictEqual(res.data.noticeUntil, '2099-01-01')
  // 顾客端不返回营收目标
  res = await call('getBusiness', {}, 'girl-openid')
  assert.strictEqual(res.data.dailyGoal, undefined)
  assert.strictEqual(res.data.monthlyGoal, undefined)

  // 公告开始日期不能晚于截止日期
  res = await call(
    'updateBusiness',
    { noticeFrom: '2099-01-02', noticeUntil: '2099-01-01' },
    'admin-openid'
  )
  assert.strictEqual(res.ok, false)

  res = await call('getCategories', {}, 'girl-openid')
  assert.strictEqual(res.ok, true)
  assert.strictEqual(res.data.length, 5)

  // 分类管理：权限、增改删、有菜品的分类不能删
  res = await call(
    'saveCategory',
    { name: '夜宵', color: '#2D9CFF' },
    'girl-openid'
  )
  assert.strictEqual(res.ok, false)
  res = await call(
    'saveCategory',
    { name: '夜宵', color: '#2D9CFF' },
    'admin-openid'
  )
  assert.strictEqual(res.ok, true)
  const newCategoryId = res.data.id
  res = await call('getCategories', {}, 'girl-openid')
  assert.ok(res.data.some(item => item.id === newCategoryId))
  const categoryIndex = res.data.findIndex(item => item.id === newCategoryId)
  res = await call(
    'moveCategory',
    { id: newCategoryId, direction: 'up' },
    'girl-openid'
  )
  assert.strictEqual(res.ok, false)
  res = await call(
    'moveCategory',
    { id: newCategoryId, direction: 'up' },
    'admin-openid'
  )
  assert.strictEqual(res.ok, true)
  assert.strictEqual(res.data.moved, true)
  res = await call('getCategories', {}, 'admin-openid')
  assert.strictEqual(
    res.data.findIndex(item => item.id === newCategoryId),
    categoryIndex - 1
  )
  res = await call(
    'moveCategory',
    { id: newCategoryId, direction: 'down' },
    'admin-openid'
  )
  assert.strictEqual(res.data.moved, true)
  res = await call('getCategories', {}, 'admin-openid')
  assert.strictEqual(
    res.data.findIndex(item => item.id === newCategoryId),
    categoryIndex
  )
  res = await call(
    'saveCategory',
    { id: newCategoryId, name: '主食', color: '#FF5C8A' },
    'admin-openid'
  )
  assert.strictEqual(res.ok, false)
  res = await call(
    'saveCategory',
    { id: newCategoryId, name: '夜宵啦', color: '#FF5C8A' },
    'admin-openid'
  )
  assert.strictEqual(res.data.name, '夜宵啦')
  res = await call('deleteCategory', { id: 'staple' }, 'admin-openid')
  assert.strictEqual(res.ok, false)
  res = await call('deleteCategory', { id: newCategoryId }, 'admin-openid')
  assert.strictEqual(res.ok, true)

  // 批量改分类：权限、结果与恢复
  res = await call(
    'batchUpdateDishCategory',
    { ids: ['d01', 'd02'], categoryId: 'soup' },
    'girl-openid'
  )
  assert.strictEqual(res.ok, false)
  res = await call(
    'batchUpdateDishCategory',
    { ids: ['d01', 'd02'], categoryId: 'soup' },
    'admin-openid'
  )
  assert.strictEqual(res.ok, true)
  assert.strictEqual(res.data.updated, 2)
  res = await call('getDish', { id: 'd01' }, 'admin-openid')
  assert.strictEqual(res.data.categoryId, 'soup')
  res = await call(
    'batchUpdateDishCategory',
    { ids: ['d01', 'd02'], categoryId: 'staple' },
    'admin-openid'
  )
  assert.strictEqual(res.ok, true)
  res = await call(
    'batchUpdateDishCategory',
    { ids: ['d01'], categoryId: 'no-such' },
    'admin-openid'
  )
  assert.strictEqual(res.ok, false)
  assert.ok(String(res.error).indexOf('分类不存在') > -1)

  // 分类相关动作：缺失文档报「分类不存在」，读取瞬时失败原样上抛（不误报不存在）
  res = await call('deleteCategory', { id: 'no-such-cat' }, 'admin-openid')
  assert.strictEqual(res.ok, false)
  assert.ok(String(res.error).indexOf('分类不存在') > -1)
  res = await call(
    'saveCategory',
    { id: 'no-such-cat', name: '幽灵分类', color: '#FF5C8A' },
    'admin-openid'
  )
  assert.strictEqual(res.ok, false)
  assert.ok(String(res.error).indexOf('分类不存在') > -1)
  res = await call(
    'saveCategory',
    { name: '临时分类', color: '#FF5C8A' },
    'admin-openid'
  )
  assert.strictEqual(res.ok, true)
  const tmpCategoryId = res.data.id
  const failCategoryRead = name => {
    if (name === 'categories') {
      beforeDocGet = null
      throw new Error('模拟读取失败')
    }
    beforeDocGet = failCategoryRead
  }
  beforeDocGet = failCategoryRead
  res = await call('deleteCategory', { id: tmpCategoryId }, 'admin-openid')
  beforeDocGet = null
  assert.strictEqual(res.ok, false)
  assert.ok(String(res.error).indexOf('模拟读取失败') > -1)
  beforeDocGet = failCategoryRead
  res = await call(
    'saveCategory',
    { id: tmpCategoryId, name: '临时分类改', color: '#FF5C8A' },
    'admin-openid'
  )
  beforeDocGet = null
  assert.strictEqual(res.ok, false)
  assert.ok(String(res.error).indexOf('模拟读取失败') > -1)
  beforeDocGet = failCategoryRead
  res = await call(
    'batchUpdateDishCategory',
    { ids: ['d01'], categoryId: tmpCategoryId },
    'admin-openid'
  )
  beforeDocGet = null
  assert.strictEqual(res.ok, false)
  assert.ok(String(res.error).indexOf('模拟读取失败') > -1)
  beforeDocGet = failCategoryRead
  res = await call(
    'saveDish',
    { name: '分类读取失败菜', price: 5, categoryId: tmpCategoryId, meals: ['lunch'] },
    'admin-openid'
  )
  beforeDocGet = null
  assert.strictEqual(res.ok, false)
  assert.ok(String(res.error).indexOf('模拟读取失败') > -1)
  // 读取失败没有误删分类，恢复后可正常删掉
  res = await call('deleteCategory', { id: tmpCategoryId }, 'admin-openid')
  assert.strictEqual(res.ok, true)
  res = await call(
    'saveDish',
    { name: '无分类菜', price: 5, categoryId: 'no-such', meals: ['lunch'] },
    'admin-openid'
  )
  assert.strictEqual(res.ok, false)
  assert.ok(String(res.error).indexOf('分类不存在') > -1)

  res = await call('getDishes', {}, 'girl-openid')
  assert.strictEqual(res.ok, true)
  assert.strictEqual(res.data.length, 14)

  // 菜品排序：相邻交换、越界不动、权限校验
  const firstDishId = res.data[0].id
  const secondDishId = res.data[1].id
  res = await call('moveDish', { id: secondDishId, direction: 'down' }, 'girl-openid')
  assert.strictEqual(res.ok, false)
  res = await call('moveDish', { id: secondDishId, direction: 'up' }, 'admin-openid')
  assert.strictEqual(res.ok, true)
  res = await call('getDishes', {}, 'admin-openid')
  assert.strictEqual(res.data[0].id, secondDishId)
  assert.strictEqual(res.data[1].id, firstDishId)
  res = await call('moveDish', { id: secondDishId, direction: 'down' }, 'admin-openid')
  assert.strictEqual(res.ok, true)
  res = await call('getDishes', {}, 'admin-openid')
  assert.strictEqual(res.data[0].id, firstDishId)
  res = await call('moveDish', { id: firstDishId, direction: 'up' }, 'admin-openid')
  assert.strictEqual(res.data.moved, false)

  // 菜品管理：权限、创建、编辑、下架
  const dishPayload = {
    name: '测试菜',
    desc: '测试用',
    price: 12,
    cost: 3.5,
    categoryId: 'staple',
    tags: ['测试'],
    spicyLevels: [],
    addons: [],
    color: '#FFD23F',
    meals: ['lunch'],
    status: 'on',
    isRecommended: false,
    image: 'cloud://test.env/dishes/test.jpg',
    recipe: '第一步切菜\n第二步开火',
    ingredients: ['番茄 2个', '盐 适量'],
    allergens: ['花生', '牛奶']
  }

  res = await call('saveDish', dishPayload, 'girl-openid')
  assert.strictEqual(res.ok, false)

  res = await call('saveDish', dishPayload, 'admin-openid')
  assert.strictEqual(res.ok, true)
  const createdDishId = res.data.id
  assert.strictEqual(res.data.char, '测')
  assert.strictEqual(res.data.cost, 3.5)
  assert.strictEqual(res.data.image, 'cloud://test.env/dishes/test.jpg')
  assert.strictEqual(res.data.recipe, '第一步切菜\n第二步开火')
  assert.deepStrictEqual(res.data.ingredients, ['番茄 2个', '盐 适量'])
  assert.deepStrictEqual(res.data.allergens, ['花生', '牛奶'])

  // 同名菜品不能重复创建
  res = await call('saveDish', dishPayload, 'admin-openid')
  assert.strictEqual(res.ok, false)

  // 编辑改成别的菜同名也要拦（与新建/分类编辑口径一致）
  res = await call('getDishes', {}, 'admin-openid')
  const seedDish = res.data.find(item => item.name !== '测试菜')
  res = await call(
    'saveDish',
    {
      id: createdDishId,
      name: seedDish.name,
      desc: '改',
      price: 12,
      categoryId: 'staple',
      meals: ['lunch'],
      status: 'on',
      isRecommended: false
    },
    'admin-openid'
  )
  assert.strictEqual(res.ok, false)
  assert.ok(String(res.error).indexOf('已经有同名菜品了') > -1)

  res = await call(
    'saveDish',
    {
      id: createdDishId,
      name: '测试菜改',
      desc: '改',
      price: 15,
      priceBase: 12,
      categoryId: 'staple',
      tags: [],
      spicyLevels: [],
      addons: [],
      color: '#2D9CFF',
      meals: ['lunch', 'dinner'],
      status: 'off',
      isRecommended: false
    },
    'admin-openid'
  )
  assert.strictEqual(res.ok, true)
  assert.strictEqual(res.data.price, 15)
  assert.strictEqual(res.data.cost, 3.5)
  assert.strictEqual(res.data.status, 'off')
  // 编辑时不传 recipe 表示保持原做法
  assert.strictEqual(res.data.recipe, '第一步切菜\n第二步开火')

  res = await call('getDish', { id: createdDishId }, 'admin-openid')
  assert.strictEqual(res.data.priceHistory.length, 1)
  assert.strictEqual(res.data.priceHistory[0].from, 12)
  assert.strictEqual(res.data.priceHistory[0].to, 15)

  // 厨房补库存/上下架不带 priceBase，不能把旧价格覆盖回来
  res = await call(
    'saveDish',
    {
      id: createdDishId,
      name: '测试菜改',
      desc: '改',
      price: 12,
      categoryId: 'staple',
      tags: [],
      spicyLevels: [],
      addons: [],
      color: '#2D9CFF',
      meals: ['lunch', 'dinner'],
      status: 'off',
      stock: 5,
      stockBase: -1,
      isRecommended: false
    },
    'admin-openid'
  )
  assert.strictEqual(res.ok, true)
  res = await call('getDish', { id: createdDishId }, 'admin-openid')
  assert.strictEqual(res.data.price, 15)
  assert.strictEqual(res.data.cost, 3.5)
  assert.strictEqual(res.data.stock, 5)
  assert.strictEqual(res.data.priceHistory.length, 1)

  // 批量改价时价格基线已过期：不能覆盖别人刚改的价格，也不写价格历史
  res = await call(
    'saveDish',
    {
      id: createdDishId,
      name: '测试菜改',
      desc: '改',
      price: 18,
      priceBase: 12,
      categoryId: 'staple',
      tags: [],
      spicyLevels: [],
      addons: [],
      color: '#2D9CFF',
      meals: ['lunch', 'dinner'],
      status: 'off',
      isRecommended: false
    },
    'admin-openid'
  )
  assert.strictEqual(res.ok, true)
  assert.strictEqual(res.data.price, 15)
  res = await call('getDish', { id: createdDishId }, 'admin-openid')
  assert.strictEqual(res.data.price, 15)
  assert.strictEqual(res.data.priceHistory.length, 1)

  // 批量改价只写价格：不覆盖图片、状态、名称等其他字段
  res = await call(
    'saveDish',
    {
      id: createdDishId,
      price: 18,
      priceBase: 15,
      priceOnly: true
    },
    'admin-openid'
  )
  assert.strictEqual(res.ok, true)
  assert.strictEqual(res.data.price, 18)
  assert.strictEqual(res.data.cost, 3.5)
  assert.strictEqual(res.data.name, '测试菜改')
  assert.strictEqual(res.data.status, 'off')
  assert.strictEqual(res.data.image, 'cloud://test.env/dishes/test.jpg')
  assert.strictEqual(res.data.priceHistory.length, 2)
  // 价格基线过期时，priceOnly 也不改价
  res = await call(
    'saveDish',
    {
      id: createdDishId,
      price: 22,
      priceBase: 15,
      priceOnly: true
    },
    'admin-openid'
  )
  assert.strictEqual(res.ok, true)
  assert.strictEqual(res.data.price, 18)
  res = await call('getDish', { id: createdDishId }, 'admin-openid')
  assert.strictEqual(res.data.price, 18)
  assert.strictEqual(res.data.cost, 3.5)
  assert.strictEqual(res.data.priceHistory.length, 2)

  res = await call('getDishes', {}, 'admin-openid')
  assert.ok(
    res.data.some(dish => dish.id === createdDishId && dish.status === 'off')
  )

  res = await call('deleteDish', { id: createdDishId }, 'admin-openid')
  assert.strictEqual(res.ok, true)
  res = await call('getDishes', {}, 'admin-openid')
  assert.ok(!res.data.some(dish => dish.id === createdDishId))

  const d01ForAllergy = await call('getDish', { id: 'd01' }, 'admin-openid')
  res = await call(
    'saveDish',
    { ...d01ForAllergy.data, allergens: ['花生'] },
    'admin-openid'
  )
  assert.strictEqual(res.ok, true)
  assert.deepStrictEqual(res.data.allergens, ['花生'])

  const created = await call(
    'createOrder',
    {
      items: [
        { dishId: 'd01', qty: 2, specs: ['微辣', '溏心蛋'], note: '少葱' }
      ],
      meal: 'lunch',
      expectedTime: '12:00',
      mode: '在家吃',
      note: '辛苦啦'
    },
    'girl-openid'
  )
  assert.strictEqual(created.ok, true)
  assert.strictEqual(created.data._openid, undefined)
  assert.strictEqual(created.data.amount, 40)
  assert.strictEqual(created.data.items[0].price, 20)
  assert.deepStrictEqual(created.data.items[0].allergens, ['花生'])
  assert.strictEqual(created.data.status, 'pending')
  assert.strictEqual(created.data.no, '001')

  // 订单留言：双方可发，外人不行，内容留存在订单里
  res = await call(
    'sendOrderMessage',
    { id: created.data.id, content: '记得少放辣' },
    'girl-openid'
  )
  assert.strictEqual(res.ok, true)
  assert.strictEqual(res.data.message.role, 'customer')
  res = await call('getAllOrders', {}, 'admin-openid')
  let messageOrder = res.data.find(order => order.id === created.data.id)
  assert.strictEqual(Number(messageOrder.adminUnread), 1)
  assert.strictEqual(Number(messageOrder.customerUnread), 0)
  res = await call(
    'sendOrderMessage',
    { id: created.data.id, content: '收到，马上做' },
    'admin-openid'
  )
  assert.strictEqual(res.ok, true)
  assert.strictEqual(res.data.message.role, 'admin')
  res = await call('getAllOrders', {}, 'admin-openid')
  messageOrder = res.data.find(order => order.id === created.data.id)
  assert.strictEqual(Number(messageOrder.customerUnread), 1)
  assert.strictEqual(Number(messageOrder.adminUnread), 1)
  res = await call('getOrder', { id: created.data.id }, 'girl-openid')
  assert.strictEqual(res.data.messages.length, 2)
  assert.strictEqual(res.data.messages[0].content, '记得少放辣')
  assert.strictEqual(Number(res.data.customerUnread), 0)
  assert.strictEqual(res.data.viewerRole, 'customer')
  assert.ok(
    Number(res.data.customerReadAt) >= Number(res.data.messages[1].at),
    '顾客打开后应记录已读时间'
  )
  res = await call('getAllOrders', {}, 'admin-openid')
  messageOrder = res.data.find(order => order.id === created.data.id)
  assert.strictEqual(Number(messageOrder.customerUnread), 0)
  assert.ok(
    Number(messageOrder.customerReadAt) >=
      Number(messageOrder.messages[1].at),
    '已读时间应落库'
  )
  res = await call('getOrder', { id: created.data.id }, 'admin-openid')
  assert.strictEqual(Number(res.data.adminUnread), 0)
  assert.strictEqual(res.data.viewerRole, 'admin')
  assert.ok(
    Number(res.data.adminReadAt) >= Number(res.data.messages[0].at),
    '掌勺人打开后应记录已读时间'
  )
  res = await call('getAllOrders', {}, 'admin-openid')
  messageOrder = res.data.find(order => order.id === created.data.id)
  assert.ok(
    Number(messageOrder.adminReadAt) >= Number(messageOrder.messages[0].at),
    '掌勺人已读时间应落库'
  )
  res = await call(
    'sendOrderMessage',
    { id: created.data.id, content: '我也要说' },
    'stranger-openid'
  )
  assert.strictEqual(res.ok, false)
  res = await call(
    'sendOrderMessage',
    { id: created.data.id, content: '   ' },
    'girl-openid'
  )
  assert.strictEqual(res.ok, false)

  // 给不存在的订单留言：直接报「订单不存在」
  res = await call(
    'sendOrderMessage',
    { id: 'no-such-order-id', content: '在吗' },
    'girl-openid'
  )
  assert.strictEqual(res.ok, false)
  assert.ok(String(res.error).indexOf('订单不存在') > -1)
  // 读单之后、追加留言之前订单被删（事务读不到文档）：同样立即报「订单不存在」，
  // 不再空转重试三次后把底层数据库错误抛给用户
  const messageOrderId = created.data.id
  const messageOrderSnapshot = clone(ensure('orders').get(messageOrderId))
  let messageOrderGets = 0
  const watchMessageDoc = (name, id) => {
    if (name === 'orders' && id === messageOrderId) {
      messageOrderGets++
      if (messageOrderGets === 1) {
        beforeDocGet = watchMessageDoc
        return
      }
      ensure('orders').delete(messageOrderId)
      return
    }
    beforeDocGet = watchMessageDoc
  }
  beforeDocGet = watchMessageDoc
  res = await call(
    'sendOrderMessage',
    { id: messageOrderId, content: '还在吗' },
    'girl-openid'
  )
  beforeDocGet = null
  ensure('orders').set(messageOrderId, messageOrderSnapshot)
  assert.strictEqual(res.ok, false)
  assert.strictEqual(String(res.error), '订单不存在')

  // 新订单通知发给管理员
  assert.strictEqual(sentMessages.length, 1)
  assert.strictEqual(sentMessages[0].touser, 'admin-openid')
  assert.strictEqual(sentMessages[0].templateId, 'tpl-new-order')
  assert.strictEqual(sentMessages[0].page, 'pages/kitchen/index')
  assert.strictEqual(sentMessages[0].miniprogramState, 'trial')
  assert.strictEqual(sentMessages[0].data.number2.value, '1')
  assert.strictEqual(sentMessages[0].data.amount3.value, '¥40.00')
  assert.ok(
    sentMessages[0].data.thing11.value.includes('番茄牛腩饭')
  )

  // 模板字段压成单行：备注换行/多余空白不会让订阅消息报 47003 整条失败
  const tplData = templates.newOrderData({
    items: [{ name: '番茄牛腩饭\n加蛋', qty: 2 }],
    no: '007',
    amount: 40,
    note: '多放辣\n少放盐   谢谢',
    createdAt: Date.now()
  })
  assert.strictEqual(tplData.thing4.value.indexOf('\n'), -1)
  assert.ok(tplData.thing4.value.length <= 20)
  assert.strictEqual(tplData.thing11.value.indexOf('\n'), -1)
  assert.ok(tplData.thing11.value.length <= 20)

  // 订阅消息字段健壮性：事务降级订单号带后缀、空白备注、emoji 截断、坏金额/时间
  const hasLoneSurrogate = text => {
    for (let i = 0; i < text.length; i++) {
      const c = text.charCodeAt(i)
      if (c >= 0xd800 && c <= 0xdbff) {
        const next = text.charCodeAt(i + 1)
        if (next >= 0xdc00 && next <= 0xdfff) {
          i++
        } else {
          return true
        }
      } else if (c >= 0xdc00 && c <= 0xdfff) {
        return true
      }
    }
    return false
  }
  const tplFallback = templates.newOrderData({
    items: [
      { name: '🍅番茄牛腩饭加蛋不要葱', qty: 2 },
      { name: '🥣紫菜蛋花汤', qty: 1 },
      { name: '小菜', qty: 1 }
    ],
    no: '042-k3x',
    amount: 0.1 + 0.2,
    note: '   \n  ',
    createdAt: NaN
  })
  assert.strictEqual(tplFallback.number2.value, '42')
  assert.strictEqual(tplFallback.amount3.value, '¥0.30')
  assert.strictEqual(tplFallback.thing4.value, '没有备注')
  assert.ok(Array.from(tplFallback.thing11.value).length <= 20)
  assert.strictEqual(hasLoneSurrogate(tplFallback.thing11.value), false)
  assert.ok(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(tplFallback.time36.value))

  const tplEmojiNote = templates.newOrderData({
    items: [{ name: '蛋炒饭', qty: 1 }],
    no: '007',
    amount: 12,
    note: '😀'.repeat(25),
    createdAt: Date.now()
  })
  assert.strictEqual(Array.from(tplEmojiNote.thing4.value).length, 20)
  assert.strictEqual(hasLoneSurrogate(tplEmojiNote.thing4.value), false)

  const tplStatus = templates.orderStatusData({
    items: [{ name: '🍜牛肉面', qty: 1 }],
    no: undefined
  })
  assert.strictEqual(tplStatus.character_string6.value, '-')
  assert.strictEqual(hasLoneSurrogate(tplStatus.thing1.value), false)

  res = await call('getOrders', {}, 'girl-openid')
  assert.strictEqual(res.data.length, 1)

  // 订单分页：按 createdAt 倒序游标，before 取上一页最后一条
  res = await call('getOrdersPage', { limit: 1 }, 'girl-openid')
  assert.strictEqual(res.ok, true)
  assert.strictEqual(res.data.orders.length, 1)
  assert.ok(res.data.nextBefore > 0)
  res = await call(
    'getOrdersPage',
    { limit: 1, before: res.data.nextBefore },
    'girl-openid'
  )
  assert.strictEqual(res.ok, true)
  assert.strictEqual(res.data.orders.length, 0)
  assert.strictEqual(res.data.hasMore, false)

  // 订单分页：同一毫秒多单跨页不丢单（before + beforeId 二级游标），hasMore 精确、非法 limit 兜底
  const tieBase = 1700000000000
  ;['e', 'd', 'c', 'b', 'a'].forEach(suffix => {
    const id = `pg-tie-${suffix}`
    ensure('orders').set(id, {
      _openid: 'page-openid',
      _id: id,
      no: id,
      items: [],
      amount: 1,
      meal: 'lunch',
      status: 'completed',
      createdAt: tieBase,
      timeline: []
    })
  })
  ensure('orders').set('pg-tie-old', {
    _openid: 'page-openid',
    _id: 'pg-tie-old',
    no: 'pg-tie-old',
    items: [],
    amount: 1,
    meal: 'lunch',
    status: 'completed',
    createdAt: tieBase - 1000,
    timeline: []
  })
  const pagedIds = []
  let pagedCursor = { before: undefined, beforeId: undefined }
  let pagedMore = true
  let pagedPages = 0
  while (pagedMore && pagedPages < 10) {
    res = await call(
      'getOrdersPage',
      {
        limit: 2,
        before: pagedCursor.before,
        beforeId: pagedCursor.beforeId
      },
      'page-openid'
    )
    assert.strictEqual(res.ok, true)
    res.data.orders.forEach(o => pagedIds.push(o.id))
    pagedMore = res.data.hasMore
    pagedCursor = {
      before: res.data.nextBefore,
      beforeId: res.data.nextBeforeId
    }
    pagedPages++
  }
  assert.deepStrictEqual(pagedIds, [
    'pg-tie-e',
    'pg-tie-d',
    'pg-tie-c',
    'pg-tie-b',
    'pg-tie-a',
    'pg-tie-old'
  ])
  assert.strictEqual(pagedMore, false)
  // 剩余条数刚好等于页大小时不虚报 hasMore
  res = await call(
    'getOrdersPage',
    { limit: 3, before: tieBase, beforeId: 'pg-tie-c' },
    'page-openid'
  )
  assert.strictEqual(res.ok, true)
  assert.deepStrictEqual(
    res.data.orders.map(o => o.id),
    ['pg-tie-b', 'pg-tie-a', 'pg-tie-old']
  )
  assert.strictEqual(res.data.hasMore, false)
  // 非法 limit（NaN）不再让查询返回空页，按默认 20 兜底
  res = await call('getOrdersPage', { limit: 'abc' }, 'page-openid')
  assert.strictEqual(res.ok, true)
  assert.strictEqual(res.data.orders.length, 6)
  assert.strictEqual(res.data.hasMore, false)
  ;['pg-tie-e', 'pg-tie-d', 'pg-tie-c', 'pg-tie-b', 'pg-tie-a', 'pg-tie-old'].forEach(
    id => ensure('orders').delete(id)
  )

  res = await call('getLastOrder', {}, 'girl-openid')
  assert.strictEqual(res.ok, true)
  assert.strictEqual(res.data.id, created.data.id)
  res = await call('getLastOrder', {}, 'admin-openid')
  assert.strictEqual(res.ok, true)
  assert.strictEqual(res.data, null)
  res = await call('getMyActiveOrder', {}, 'girl-openid')
  assert.strictEqual(res.ok, true)
  assert.strictEqual(res.data.id, created.data.id)
  assert.strictEqual(res.data.status, 'pending')
  res = await call('getMyActiveOrder', {}, 'admin-openid')
  assert.strictEqual(res.ok, true)
  assert.strictEqual(res.data, null)

  // 改整单备注：本人、开火前、内容安全
  res = await call(
    'updateOrderNote',
    { id: created.data.id, note: '多加饭' },
    'girl-openid'
  )
  assert.strictEqual(res.ok, true)
  assert.strictEqual(res.data.note, '多加饭')
  res = await call(
    'updateOrderNote',
    { id: created.data.id, note: '违规备注' },
    'girl-openid'
  )
  assert.strictEqual(res.ok, false)
  res = await call(
    'updateOrderNote',
    { id: created.data.id, note: '别人改的' },
    'stranger-openid'
  )
  assert.strictEqual(res.ok, false)
  res = await call('getOrder', { id: created.data.id }, 'girl-openid')
  assert.strictEqual(res.data.note, '多加饭')

  // 早餐专属菜品不能点成午餐（即使没有排菜单）
  res = await call(
    'createOrder',
    {
      items: [{ dishId: 'd06', qty: 1, specs: [] }],
      meal: 'lunch',
      expectedTime: '12:00',
      mode: '在家吃'
    },
    'girl-openid'
  )
  assert.strictEqual(res.ok, false)

  res = await call('getOrders', {}, 'admin-openid')
  assert.strictEqual(res.data.length, 0)

  res = await call('getAllOrders', {}, 'admin-openid')
  assert.strictEqual(res.data.length, 1)

  res = await call('getAllOrders', {}, 'girl-openid')
  assert.strictEqual(res.ok, false)

  res = await call('getActiveOrders', {}, 'admin-openid')
  assert.strictEqual(res.ok, true)
  assert.ok(res.data.some(order => order.id === created.data.id))
  res = await call('getActiveOrders', {}, 'girl-openid')
  assert.strictEqual(res.ok, false)

  res = await call('getOrder', { id: created.data.id }, 'girl-openid')
  assert.strictEqual(res.ok, true)
  assert.strictEqual(res.data._openid, undefined)

  res = await call('updateOrderStatus', { id: created.data.id, status: 'accepted' }, 'girl-openid')
  assert.strictEqual(res.ok, false)
  // 缺失订单统一报「订单不存在」而不是底层数据库错误
  res = await call('updateOrderStatus', { id: 'no-such-order', status: 'accepted' }, 'admin-openid')
  assert.strictEqual(res.ok, false)
  assert.ok(String(res.error).indexOf('订单不存在') > -1)

  res = await call('updateOrderStatus', { id: created.data.id, status: 'accepted' }, 'admin-openid')
  assert.strictEqual(res.ok, true)
  assert.strictEqual(res.data.status, 'accepted')
  assert.strictEqual(res.data.timeline.length, 2)

  res = await call('updateOrderStatus', { id: created.data.id, status: 'ready' }, 'admin-openid')
  assert.strictEqual(res.ok, false)

  res = await call('updateOrderStatus', { id: created.data.id, status: 'cooking' }, 'admin-openid')
  assert.strictEqual(res.ok, true)

  res = await call('updateOrderStatus', { id: created.data.id, status: 'ready' }, 'admin-openid')
  assert.strictEqual(res.ok, true)

  // 出锅通知发给顾客
  const readyMessage = sentMessages.find(
    message => message.templateId === 'tpl-order-status'
  )
  assert.ok(readyMessage)
  assert.strictEqual(readyMessage.touser, 'girl-openid')
  assert.strictEqual(readyMessage.data.phrase2.value, '已出锅')
  assert.strictEqual(readyMessage.data.character_string6.value, '001')
  assert.ok(readyMessage.data.thing1.value.includes('番茄牛腩饭'))
  assert.ok(readyMessage.data.time16.value)
  assert.strictEqual(
    readyMessage.page,
    'pages/order-detail/index?id=' + created.data.id
  )

  res = await call(
    'updateOrderStatus',
    { id: created.data.id, status: 'completed' },
    'admin-openid'
  )
  assert.strictEqual(res.ok, true)

  res = await call('getMyPendingReviewCount', {}, 'girl-openid')
  assert.strictEqual(res.ok, true)
  assert.ok(res.data.count >= 1)
  res = await call('getMyPendingReviewCount', {}, 'admin-openid')
  assert.strictEqual(res.data.count, 0)

  // 已完成单超过 100 条时仍统计全部待评价（旧实现只取前 100 条会漏算）
  for (let i = 0; i < 110; i++) {
    ensure('orders').set(`pm-rated-${i}`, {
      _openid: 'pm-openid',
      status: 'completed',
      rating: 3,
      items: []
    })
  }
  for (let i = 0; i < 10; i++) {
    ensure('orders').set(`pm-unrated-${i}`, {
      _openid: 'pm-openid',
      status: 'completed',
      items: []
    })
  }
  res = await call('getMyPendingReviewCount', {}, 'pm-openid')
  assert.strictEqual(res.ok, true)
  assert.strictEqual(res.data.count, 10)
  for (let i = 0; i < 110; i++) {
    ensure('orders').delete(`pm-rated-${i}`)
  }
  for (let i = 0; i < 10; i++) {
    ensure('orders').delete(`pm-unrated-${i}`)
  }

  // 回复评价：已完成但还没评分时不能回复，也不能写库
  res = await call(
    'replyRating',
    { id: created.data.id, reply: '谢谢' },
    'admin-openid'
  )
  assert.strictEqual(res.ok, false)
  assert.ok(String(res.error).indexOf('还没评价') > -1)
  res = await call('getOrder', { id: created.data.id }, 'admin-openid')
  assert.strictEqual(res.data.ownerReply, undefined)
  assert.strictEqual(res.data.rating, undefined)

  // 评价：只能本人评、分数受限、内容安全
  res = await call(
    'rateOrder',
    { id: created.data.id, rating: 3, feedback: '好吃' },
    'stranger-openid'
  )
  assert.strictEqual(res.ok, false)
  res = await call(
    'rateOrder',
    { id: created.data.id, rating: 5 },
    'girl-openid'
  )
  assert.strictEqual(res.ok, false)
  res = await call(
    'rateOrder',
    {
      id: created.data.id,
      rating: 3,
      feedback: '超好吃',
      tags: ['好吃', '分量足', '不存在的标签'],
      images: [
        'cloud://ok/a.jpg',
        'https://example.com/b.jpg',
        'bad-path',
        'cloud://ok/a.jpg'
      ]
    },
    'girl-openid'
  )
  assert.strictEqual(res.ok, true)
  assert.strictEqual(res.data.rating, 3)
  assert.strictEqual(res.data.feedback, '超好吃')
  assert.deepStrictEqual(res.data.ratingTags, ['好吃', '分量足'])
  assert.deepStrictEqual(res.data.ratingImages, ['cloud://ok/a.jpg'])
  // 晒图内容安全：涉敏图片拒绝，审核接口不可用时不拦截
  res = await call(
    'rateOrder',
    {
      id: created.data.id,
      rating: 3,
      feedback: '超好吃',
      images: ['cloud://ok/risky.jpg']
    },
    'girl-openid'
  )
  assert.strictEqual(res.ok, false)
  assert.ok(String(res.error).indexOf('敏感') > -1)
  res = await call('getOrder', { id: created.data.id }, 'girl-openid')
  assert.deepStrictEqual(res.data.ratingImages, ['cloud://ok/a.jpg'])
  // 审核接口以异常形式抛 87014 也要拦截
  res = await call(
    'rateOrder',
    {
      id: created.data.id,
      rating: 3,
      feedback: '超好吃',
      images: ['cloud://ok/risky-throw.jpg']
    },
    'girl-openid'
  )
  assert.strictEqual(res.ok, false)
  assert.ok(String(res.error).indexOf('敏感') > -1)
  // jpg 图片按 image/jpeg 送审
  res = await call(
    'rateOrder',
    {
      id: created.data.id,
      rating: 3,
      feedback: '超好吃',
      images: ['cloud://ok/photo.jpg']
    },
    'girl-openid'
  )
  assert.strictEqual(res.ok, true)
  assert.ok(
    imgSecCheckTypes.indexOf('image/jpeg') > -1,
    'jpg 应按 image/jpeg 送审'
  )
  res = await call(
    'rateOrder',
    {
      id: created.data.id,
      rating: 3,
      feedback: '超好吃',
      images: ['cloud://ok/unavailable.jpg']
    },
    'girl-openid'
  )
  assert.strictEqual(res.ok, true)
  assert.deepStrictEqual(res.data.ratingImages, ['cloud://ok/unavailable.jpg'])
  res = await call(
    'rateOrder',
    {
      id: created.data.id,
      rating: 3,
      feedback: '超好吃',
      images: ['cloud://ok/a.jpg']
    },
    'girl-openid'
  )
  assert.strictEqual(res.ok, true)
  assert.deepStrictEqual(res.data.ratingImages, ['cloud://ok/a.jpg'])
  res = await call(
    'rateOrder',
    { id: created.data.id, rating: 3, feedback: '违规评价' },
    'girl-openid'
  )
  assert.strictEqual(res.ok, false)

  // 掌勺人回复：管理员专属、只能回已评价订单、内容安全
  res = await call('replyRating', {}, 'admin-openid')
  assert.strictEqual(res.ok, false)
  assert.ok(String(res.error).indexOf('缺少订单') > -1)
  res = await call(
    'replyRating',
    { id: created.data.id, reply: '谢谢喜欢' },
    'girl-openid'
  )
  assert.strictEqual(res.ok, false)
  assert.ok(String(res.error).indexOf('权限') > -1)
  res = await call(
    'replyRating',
    { id: created.data.id, reply: '谢谢喜欢' },
    'stranger-openid'
  )
  assert.strictEqual(res.ok, false)
  res = await call(
    'replyRating',
    { id: 'no-such-order', reply: '谢谢' },
    'admin-openid'
  )
  assert.strictEqual(res.ok, false)
  assert.ok(String(res.error).indexOf('订单不存在') > -1)
  res = await call(
    'replyRating',
    { id: created.data.id, reply: '违规回复' },
    'admin-openid'
  )
  assert.strictEqual(res.ok, false)
  assert.ok(String(res.error).indexOf('不太合适') > -1)
  res = await call('getOrder', { id: created.data.id }, 'admin-openid')
  assert.strictEqual(res.data.ownerReply, '')
  const timelineBeforeReply = res.data.timeline.length
  res = await call(
    'replyRating',
    { id: created.data.id, reply: '谢谢喜欢，下次给你多加个蛋' },
    'admin-openid'
  )
  assert.strictEqual(res.ok, true)
  assert.strictEqual(res.data.ownerReply, '谢谢喜欢，下次给你多加个蛋')
  assert.ok(Number(res.data.ownerReplyAt) > 0)
  res = await call('getOrder', { id: created.data.id }, 'girl-openid')
  assert.strictEqual(res.data.ownerReply, '谢谢喜欢，下次给你多加个蛋')
  assert.strictEqual(res.data.rating, 3)
  assert.strictEqual(res.data.feedback, '超好吃')
  assert.strictEqual(res.data.status, 'completed')
  assert.ok(Number(res.data.ratedAt) > 0)
  res = await call('getOrder', { id: created.data.id }, 'stranger-openid')
  assert.strictEqual(res.ok, false)

  // 超长回复按字符截断且不切断 emoji；空回复不能擦掉已有回复
  res = await call(
    'replyRating',
    { id: created.data.id, reply: 'a'.repeat(49) + '😀'.repeat(10) },
    'admin-openid'
  )
  assert.strictEqual(res.ok, true)
  assert.strictEqual(Array.from(res.data.ownerReply).length, 50)
  assert.ok(res.data.ownerReply.endsWith('😀'))
  assert.ok(res.data.ownerReply.indexOf('�') === -1)
  res = await call(
    'replyRating',
    { id: created.data.id, reply: '   ' },
    'admin-openid'
  )
  assert.strictEqual(res.ok, false)
  assert.ok(String(res.error).indexOf('不能为空') > -1)
  res = await call('getOrder', { id: created.data.id }, 'girl-openid')
  assert.strictEqual(Array.from(res.data.ownerReply).length, 50)
  assert.ok(res.data.ownerReply.endsWith('😀'))

  // 重复回复按覆盖处理；不影响评分、时间轴与进行中列表
  res = await call(
    'replyRating',
    { id: created.data.id, reply: '改一句：谢谢你' },
    'admin-openid'
  )
  assert.strictEqual(res.ok, true)
  assert.strictEqual(res.data.ownerReply, '改一句：谢谢你')
  const overwriteReplyAt = res.data.ownerReplyAt
  res = await call('getOrder', { id: created.data.id }, 'admin-openid')
  assert.strictEqual(res.data.ownerReply, '改一句：谢谢你')
  assert.strictEqual(res.data.ownerReplyAt, overwriteReplyAt)
  assert.strictEqual(res.data.rating, 3)
  assert.strictEqual(res.data.feedback, '超好吃')
  assert.strictEqual(res.data.status, 'completed')
  assert.strictEqual(res.data.timeline.length, timelineBeforeReply)
  const oldRatedAt = res.data.ratedAt

  // 保证改评时间戳与旧快照不同（同毫秒内连续调用会让条件更新误通过）
  await new Promise(resolve => setTimeout(resolve, 5))

  // 顾客改评后旧回复应清空，旧评价快照不能再回复
  res = await call(
    'rateOrder',
    { id: created.data.id, rating: 1, feedback: '糊了' },
    'girl-openid'
  )
  assert.strictEqual(res.ok, true)
  assert.strictEqual(res.data.ownerReply, '')
  assert.strictEqual(res.data.ownerReplyAt, 0)
  assert.deepStrictEqual(res.data.ratingTags, [])
  assert.deepStrictEqual(res.data.ratingImages, [])
  const newRatedAt = res.data.ratedAt
  res = await call('getOrder', { id: created.data.id }, 'admin-openid')
  assert.strictEqual(res.data.rating, 1)
  assert.strictEqual(res.data.feedback, '糊了')
  assert.strictEqual(res.data.ownerReply, '')

  // 菜谱页公开统计：聚合最近 90 天点单与评分
  res = await call('getDishStats', { dishId: 'd01' }, 'girl-openid')
  assert.strictEqual(res.ok, true)
  assert.ok(res.data.orders >= 1)
  assert.ok(res.data.qty >= 2)
  assert.ok(
    Number(res.data.lastAt) > 0,
    '菜品统计应返回最近一次被点时间'
  )
  assert.strictEqual(res.data.ratedCount, 1)
  assert.strictEqual(res.data.avgRating, 1)
  assert.strictEqual(res.data.goodRate, 0)
  assert.strictEqual(typeof res.data.orders, 'number')
  assert.ok(!('_openid' in res.data))
  assert.ok(!('items' in res.data))
  assert.ok(!('feedback' in res.data))
  res = await call('getDishStats', { dishId: 'no-such-dish' }, 'girl-openid')
  assert.strictEqual(res.ok, true)
  assert.strictEqual(res.data.orders, 0)
  assert.strictEqual(res.data.qty, 0)
  assert.strictEqual(Number(res.data.lastAt), 0)
  res = await call('getDishStats', {}, 'girl-openid')
  assert.strictEqual(res.ok, false)
  assert.ok(String(res.error).indexOf('缺少菜品') > -1)
  res = await call(
    'replyRating',
    {
      id: created.data.id,
      reply: '旧评价回复',
      ratedAt: oldRatedAt
    },
    'admin-openid'
  )
  assert.strictEqual(res.ok, false)
  assert.ok(String(res.error).indexOf('评价刚刚更新') > -1)

  // 读后写窗口里评价被改：条件更新必须拒绝
  beforeQueryUpdate = name => {
    if (name !== 'orders') {
      return
    }
    const doc = ensure('orders').get(created.data.id)
    if (doc) {
      doc.ratedAt = Number(doc.ratedAt || 0) + 1
    }
  }
  res = await call(
    'replyRating',
    { id: created.data.id, reply: '并发回复', ratedAt: newRatedAt },
    'admin-openid'
  )
  beforeQueryUpdate = null
  assert.strictEqual(res.ok, false)
  assert.ok(String(res.error).indexOf('订单刚刚变了') > -1)

  // 改回 3 分后重新回复，后续统计仍按 3 分
  res = await call(
    'rateOrder',
    { id: created.data.id, rating: 3, feedback: '超好吃' },
    'girl-openid'
  )
  assert.strictEqual(res.ok, true)
  assert.strictEqual(res.data.ownerReply, '')
  const restoredRatedAt = res.data.ratedAt
  res = await call(
    'replyRating',
    {
      id: created.data.id,
      reply: '新评价回复',
      ratedAt: restoredRatedAt
    },
    'admin-openid'
  )
  assert.strictEqual(res.ok, true)
  res = await call('getOrder', { id: created.data.id }, 'admin-openid')
  assert.strictEqual(res.data.ownerReply, '新评价回复')
  assert.strictEqual(res.data.rating, 3)
  assert.strictEqual(res.data.feedback, '超好吃')

  res = await call('getStats', {}, 'admin-openid')
  assert.strictEqual(res.data.avgRating, 3)
  res = await call('getAllOrders', {}, 'admin-openid')
  const repliedOrder = res.data.find(order => order.id === created.data.id)
  assert.strictEqual(repliedOrder.ownerReply, '新评价回复')
  res = await call('getActiveOrders', {}, 'admin-openid')
  assert.ok(!res.data.some(order => order.id === created.data.id))

  // 原样重复提交评价：不写库、不刷新 ratedAt、不清掉已有回复
  res = await call(
    'rateOrder',
    { id: created.data.id, rating: 3, feedback: '超好吃' },
    'girl-openid'
  )
  assert.strictEqual(res.ok, true)
  assert.strictEqual(res.data.ownerReply, '新评价回复')
  res = await call('getOrder', { id: created.data.id }, 'girl-openid')
  assert.strictEqual(res.data.ratedAt, restoredRatedAt)
  assert.strictEqual(res.data.ownerReply, '新评价回复')

  // 读后写窗口里掌勺人刚给旧评价写了回复：顾客改评仍要把它清掉，不能错配到新评价上
  beforeQueryUpdate = name => {
    if (name !== 'orders') {
      return
    }
    const doc = ensure('orders').get(created.data.id)
    if (doc) {
      doc.ownerReply = '并发写上的旧回复'
    }
  }
  res = await call(
    'rateOrder',
    { id: created.data.id, rating: 2, feedback: '有点咸' },
    'girl-openid'
  )
  beforeQueryUpdate = null
  assert.strictEqual(res.ok, true)
  assert.strictEqual(res.data.ownerReply, '')
  assert.strictEqual(res.data.ownerReplyAt, 0)
  res = await call('getOrder', { id: created.data.id }, 'admin-openid')
  assert.strictEqual(res.data.rating, 2)
  assert.strictEqual(res.data.feedback, '有点咸')
  assert.strictEqual(res.data.ownerReply, '')

  // 读后写窗口里评价被别的请求改过（ratedAt 变了）：条件更新拒绝覆盖
  beforeQueryUpdate = name => {
    if (name !== 'orders') {
      return
    }
    const doc = ensure('orders').get(created.data.id)
    if (doc) {
      doc.ratedAt = Number(doc.ratedAt || 0) + 1
    }
  }
  res = await call(
    'rateOrder',
    { id: created.data.id, rating: 1, feedback: '又改了' },
    'girl-openid'
  )
  beforeQueryUpdate = null
  assert.strictEqual(res.ok, false)
  assert.ok(String(res.error).indexOf('评价刚刚变了') > -1)
  res = await call('getOrder', { id: created.data.id }, 'admin-openid')
  assert.strictEqual(res.data.rating, 2)
  assert.strictEqual(res.data.feedback, '有点咸')

  // 改回 3 分，后续今日看板仍按好评统计
  res = await call(
    'rateOrder',
    { id: created.data.id, rating: 3, feedback: '超好吃' },
    'girl-openid'
  )
  assert.strictEqual(res.ok, true)
  assert.strictEqual(res.data.rating, 3)

  res = await call('toggleDishStatus', { id: 'd01' }, 'admin-openid')
  assert.strictEqual(res.ok, true)
  assert.strictEqual(res.data.status, 'soldout')

  res = await call(
    'createOrder',
    {
      items: [{ dishId: 'd01', qty: 1, specs: [] }],
      meal: 'lunch',
      expectedTime: '12:00',
      mode: '在家吃'
    },
    'girl-openid'
  )
  assert.strictEqual(res.ok, false)

  res = await call(
    'createOrder',
    {
      items: [{ dishId: 'd02', qty: 0, specs: [] }],
      meal: 'lunch',
      expectedTime: '12:00',
      mode: '在家吃'
    },
    'girl-openid'
  )
  assert.strictEqual(res.ok, false)

  res = await call('getMe', {}, 'girl-openid')
  assert.strictEqual(res.data.isAdmin, false)

  // 顾客取消未接单订单
  const order2 = await call(
    'createOrder',
    {
      items: [{ dishId: 'd02', qty: 1, specs: [] }],
      meal: 'lunch',
      expectedTime: '12:30',
      mode: '在家吃',
      note: ''
    },
    'girl-openid'
  )
  assert.strictEqual(order2.ok, true)
  // 失败的订单不会占用订单号，成功订单连续递增
  assert.strictEqual(order2.data.no, '002')

  // 未完成的订单不能评价
  res = await call(
    'rateOrder',
    { id: order2.data.id, rating: 3 },
    'girl-openid'
  )
  assert.strictEqual(res.ok, false)

  // 未完成订单不能回复评价
  res = await call(
    'replyRating',
    { id: order2.data.id, reply: '谢谢' },
    'admin-openid'
  )
  assert.strictEqual(res.ok, false)
  assert.ok(String(res.error).indexOf('吃完才能回复') > -1)

  // 催单：只有本人能催，5 分钟内不能重复
  res = await call('urgeOrder', {}, 'girl-openid')
  assert.strictEqual(res.ok, false)
  assert.ok(String(res.error).indexOf('缺少订单 ID') > -1)
  res = await call('urgeOrder', { id: 'no-such-order-id' }, 'girl-openid')
  assert.strictEqual(res.ok, false)
  assert.ok(String(res.error).indexOf('订单不存在') > -1)
  res = await call('urgeOrder', { id: order2.data.id }, 'stranger-openid')
  assert.strictEqual(res.ok, false)
  res = await call('urgeOrder', { id: order2.data.id }, 'girl-openid')
  assert.strictEqual(res.ok, true)
  assert.strictEqual(res.data.urgeCount, 1)
  assert.ok(res.data.urgedAt > 0)
  res = await call('urgeOrder', { id: order2.data.id }, 'girl-openid')
  assert.strictEqual(res.ok, false)
  res = await call('urgeOrder', { id: order2.data.id }, 'admin-openid')
  assert.strictEqual(res.ok, false)

  // 冷却按真实 5 分钟时间差算：刚在上一时间桶里催过 10 秒仍被拦；
  // 同一时间桶里已过 6 分钟则允许再催（旧实现只看整 5 分钟桶号会误判）
  const urgeDoc = ensure('orders').get(order2.data.id)
  const bucketNow = Math.floor(Date.now() / (5 * 60 * 1000))
  urgeDoc.urgedAt = Date.now() - 10 * 1000
  urgeDoc.urgeBucket = bucketNow - 1
  res = await call('urgeOrder', { id: order2.data.id }, 'girl-openid')
  assert.strictEqual(res.ok, false)
  assert.ok(String(res.error).indexOf('刚催过') > -1)
  urgeDoc.urgedAt = Date.now() - 6 * 60 * 1000
  urgeDoc.urgeBucket = bucketNow
  res = await call('urgeOrder', { id: order2.data.id }, 'girl-openid')
  assert.strictEqual(res.ok, true)
  assert.strictEqual(res.data.urgeCount, 2)
  res = await call('urgeOrder', { id: order2.data.id }, 'girl-openid')
  assert.strictEqual(res.ok, false)

  res = await call('cancelOrder', { id: order2.data.id }, 'stranger-openid')
  assert.strictEqual(res.ok, false)

  res = await call(
    'cancelOrder',
    { id: order2.data.id, reason: '临时有事' },
    'girl-openid'
  )
  assert.strictEqual(res.ok, true)
  assert.strictEqual(res.data.status, 'cancelled')
  assert.strictEqual(res.data.cancelReason, '临时有事')
  assert.strictEqual(res.data.cancelledBy, 'customer')
  res = await call('getOrder', { id: order2.data.id }, 'admin-openid')
  assert.strictEqual(res.data.cancelReason, '临时有事')
  assert.strictEqual(res.data.cancelledBy, 'customer')

  res = await call('cancelOrder', { id: order2.data.id }, 'admin-openid')
  assert.strictEqual(res.ok, false)

  // 事务不可用时退化为原子自增，订单号继续递增
  transactionsEnabled = false
  res = await call(
    'createOrder',
    {
      items: [{ dishId: 'd02', qty: 1, specs: [] }],
      meal: 'lunch',
      expectedTime: '12:00',
      mode: '在家吃'
    },
    'girl-openid'
  )
  assert.strictEqual(res.ok, true)
  assert.ok(res.data.no.indexOf('003') === 0)
  assert.ok(res.data.no.length > 3)
  const fallbackOrderId = res.data.id
  res = await call(
    'sendOrderMessage',
    { id: fallbackOrderId, content: '事务关闭时也能留言' },
    'girl-openid'
  )
  assert.strictEqual(res.ok, true)
  res = await call('getOrder', { id: fallbackOrderId }, 'girl-openid')
  assert.ok(
    res.data.messages.some(item => item.content === '事务关闭时也能留言')
  )
  res = await call('getOrder', { id: fallbackOrderId }, 'admin-openid')
  assert.strictEqual(Number(res.data.adminUnread), 0)
  assert.ok(
    Number(res.data.adminReadAt) >= Number(res.data.messages[0].at),
    '无事务时也应记录已读时间'
  )
  res = await call('getAllOrders', {}, 'admin-openid')
  const fallbackOrder = res.data.find(order => order.id === fallbackOrderId)
  assert.ok(
    Number(fallbackOrder.adminReadAt) >=
      Number(fallbackOrder.messages[0].at),
    '无事务时已读时间应落库'
  )
  // 无事务时的云同步写入也要能合并落库
  res = await call('getFavorites', {}, 'fallback-openid')
  const fallbackFavBase = Number(res.data.updatedAt)
  res = await call(
    'saveFavorites',
    {
      ids: ['d10'],
      times: { d10: Date.now() },
      removed: {},
      baseUpdatedAt: fallbackFavBase
    },
    'fallback-openid'
  )
  assert.strictEqual(res.ok, true)
  assert.ok(res.data.ids.indexOf('d10') > -1)
  res = await call('getEaten', {}, 'fallback-openid')
  const fallbackEatenBase = Number(res.data.updatedAt)
  res = await call(
    'saveEaten',
    {
      map: { d11: Date.now() },
      ops: { d11: Date.now() },
      removed: {},
      baseUpdatedAt: fallbackEatenBase
    },
    'fallback-openid'
  )
  assert.strictEqual(res.ok, true)
  assert.ok(Object.prototype.hasOwnProperty.call(res.data.map, 'd11'))
  transactionsEnabled = true

  // 厨房拒单可带原因，顾客能看到
  const adminCancelId = fallbackOrderId
  res = await call(
    'updateOrderStatus',
    { id: adminCancelId, status: 'cancelled', reason: '今天太忙了' },
    'admin-openid'
  )
  assert.strictEqual(res.ok, true)
  assert.strictEqual(res.data.cancelReason, '今天太忙了')
  assert.strictEqual(res.data.cancelledBy, 'admin')
  res = await call('getOrder', { id: adminCancelId }, 'girl-openid')
  assert.strictEqual(res.data.cancelReason, '今天太忙了')
  assert.strictEqual(res.data.cancelledBy, 'admin')

  // 评价反馈与拒单原因按码点截断：60 个 emoji 只留 50 个且不切断代理对
  const loneSurrogate = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/
  ensure('orders').set('emoji-smoke-completed', {
    _id: 'emoji-smoke-completed',
    _openid: 'girl-openid',
    status: 'completed',
    items: [],
    timeline: [],
    createdAt: Date.now()
  })
  res = await call(
    'rateOrder',
    {
      id: 'emoji-smoke-completed',
      rating: 3,
      feedback: '😀'.repeat(60)
    },
    'girl-openid'
  )
  assert.strictEqual(res.ok, true, String(res.error))
  assert.strictEqual(Array.from(res.data.feedback).length, 50)
  assert.strictEqual(loneSurrogate.test(res.data.feedback), false)
  ensure('orders').delete('emoji-smoke-completed')

  ensure('orders').set('emoji-smoke-pending', {
    _id: 'emoji-smoke-pending',
    _openid: 'girl-openid',
    status: 'pending',
    items: [],
    timeline: [],
    createdAt: Date.now()
  })
  res = await call(
    'updateOrderStatus',
    {
      id: 'emoji-smoke-pending',
      status: 'cancelled',
      reason: '😀'.repeat(60)
    },
    'admin-openid'
  )
  assert.strictEqual(res.ok, true)
  assert.strictEqual(Array.from(res.data.cancelReason).length, 50)
  assert.strictEqual(loneSurrogate.test(res.data.cancelReason), false)
  ensure('orders').delete('emoji-smoke-pending')

  // 编辑菜品时库存按基线差量处理，不覆盖下单已扣的库存
  res = await call(
    'saveDish',
    {
      name: '库存基线测试',
      desc: '',
      price: 8,
      categoryId: 'staple',
      tags: [],
      spicyLevels: [],
      addons: [],
      color: '#FFD23F',
      meals: ['lunch'],
      status: 'on',
      stock: 10,
      isRecommended: false
    },
    'admin-openid'
  )
  const baseDishId = res.data.id
  res = await call(
    'createOrder',
    {
      items: [{ dishId: baseDishId, qty: 2, specs: [] }],
      meal: 'lunch',
      expectedTime: '12:00',
      mode: '在家吃'
    },
    'girl-openid'
  )
  assert.strictEqual(res.ok, true)
  const baseOrderId = res.data.id
  res = await call('getDish', { id: baseDishId }, 'admin-openid')
  assert.strictEqual(res.data.stock, 8)
  res = await call(
    'saveDish',
    {
      id: baseDishId,
      name: '库存基线测试改',
      desc: '',
      price: 8,
      categoryId: 'staple',
      tags: [],
      spicyLevels: [],
      addons: [],
      color: '#FFD23F',
      meals: ['lunch'],
      status: 'on',
      stock: 10,
      stockBase: 10,
      isRecommended: false
    },
    'admin-openid'
  )
  assert.strictEqual(res.ok, true)
  res = await call('getDish', { id: baseDishId }, 'admin-openid')
  assert.strictEqual(res.data.stock, 8)
  res = await call(
    'saveDish',
    {
      id: baseDishId,
      name: '库存基线测试改',
      desc: '',
      price: 8,
      categoryId: 'staple',
      tags: [],
      spicyLevels: [],
      addons: [],
      color: '#FFD23F',
      meals: ['lunch'],
      status: 'on',
      stock: 15,
      stockBase: 10,
      isRecommended: false
    },
    'admin-openid'
  )
  assert.strictEqual(res.ok, true)
  res = await call('getDish', { id: baseDishId }, 'admin-openid')
  assert.strictEqual(res.data.stock, 13)
  res = await call(
    'updateOrderStatus',
    { id: baseOrderId, status: 'accepted' },
    'admin-openid'
  )
  assert.strictEqual(res.ok, true)
  res = await call(
    'updateOrderStatus',
    { id: baseOrderId, status: 'cancelled', reason: '临时休息' },
    'admin-openid'
  )
  assert.strictEqual(res.ok, true)
  assert.strictEqual(res.data.cancelReason, '临时休息')
  res = await call('getDish', { id: baseDishId }, 'admin-openid')
  assert.strictEqual(res.data.stock, 15)
  await call('deleteDish', { id: baseDishId }, 'admin-openid')

  // 我的统计：总数（不含已取消）、本月、最常点
  res = await call('getMyStats', {}, 'girl-openid')
  assert.strictEqual(res.ok, true)
  assert.ok(res.data.total >= 1)
  assert.ok(res.data.month >= 1)
  assert.strictEqual(typeof res.data.favorite, 'string')
  assert.strictEqual(typeof res.data.monthSpend, 'number')
  assert.ok(res.data.monthSpend > 0)
  assert.strictEqual(typeof res.data.week, 'number')
  assert.strictEqual(typeof res.data.weekSpend, 'number')
  assert.strictEqual(typeof res.data.weekFavorite, 'string')

  // 本周小结按用餐日期归周：周日晚订的周一单计入，未来预订单与已取消单不计
  {
    const todayStr = chinaDate(0)
    const weekDay = new Date(todayStr + 'T00:00:00Z').getUTCDay()
    const weekOffset = (weekDay + 6) % 7
    const weekStartStr = chinaDate(-weekOffset)
    const weekStartTs = Date.parse(weekStartStr + 'T00:00:00+08:00')
    ensure('orders').set('week-sun-1', {
      _openid: 'week-openid',
      status: 'completed',
      scheduledDate: weekStartStr,
      createdAt: weekStartTs - 60 * 60 * 1000,
      amount: 20,
      items: [{ dishId: 'd01', name: '周日晚订的饭', qty: 2 }]
    })
    ensure('orders').set('week-future-1', {
      _openid: 'week-openid',
      status: 'completed',
      scheduledDate: chinaDate(1),
      createdAt: Date.now(),
      amount: 30,
      items: [{ dishId: 'd01', name: '明天的饭', qty: 1 }]
    })
    ensure('orders').set('week-cancelled-1', {
      _openid: 'week-openid',
      status: 'cancelled',
      scheduledDate: todayStr,
      createdAt: Date.now(),
      amount: 40,
      items: [{ dishId: 'd01', name: '取消的饭', qty: 1 }]
    })
    res = await call('getMyStats', {}, 'week-openid')
    assert.strictEqual(res.ok, true)
    assert.strictEqual(res.data.week, 1)
    assert.strictEqual(res.data.weekSpend, 20)
    assert.strictEqual(res.data.weekFavorite, '周日晚订的饭')
    assert.strictEqual(res.data.weekFavoriteQty, 2)
    assert.strictEqual(res.data.total, 2)
    ensure('orders').delete('week-sun-1')
    ensure('orders').delete('week-future-1')
    ensure('orders').delete('week-cancelled-1')
  }

  // 许愿池
  res = await call('createWish', { content: '想吃火锅' }, 'girl-openid')
  assert.strictEqual(res.ok, true)
  const wishId = res.data.id

  // 内容安全：违规内容会被拦截
  res = await call('createWish', { content: '这是违规内容' }, 'girl-openid')
  assert.strictEqual(res.ok, false)

  res = await call('getWishes', {}, 'girl-openid')
  assert.strictEqual(res.data.length, 1)

  res = await call('getWishes', {}, 'admin-openid')
  assert.strictEqual(res.data.length, 1)

  res = await call(
    'updateWish',
    { id: wishId, status: 'planned', plannedDate: '明天晚餐' },
    'girl-openid'
  )
  assert.strictEqual(res.ok, false)

  res = await call(
    'updateWish',
    { id: wishId, status: 'planned', plannedDate: '明天晚餐' },
    'admin-openid'
  )
  assert.strictEqual(res.ok, true)
  assert.strictEqual(res.data.status, 'planned')
  assert.strictEqual(res.data.plannedDate, '明天晚餐')

  // 愿望删除：别人不能删；本人只能撤回待安排的；管理员可删任意
  res = await call('deleteWish', { id: wishId }, 'stranger-openid')
  assert.strictEqual(res.ok, false)
  res = await call('deleteWish', { id: wishId }, 'girl-openid')
  assert.strictEqual(res.ok, false)
  res = await call('createWish', { content: '想喝奶茶' }, 'girl-openid')
  const tempWishId = res.data.id
  res = await call('deleteWish', { id: tempWishId }, 'girl-openid')
  assert.strictEqual(res.ok, true)

  // 缺失愿望报「愿望不存在」；读取瞬时失败原样上抛且不改不删
  res = await call('updateWish', { id: 'no-such-wish', status: 'done' }, 'admin-openid')
  assert.strictEqual(res.ok, false)
  assert.ok(String(res.error).indexOf('愿望不存在') > -1)
  res = await call('deleteWish', { id: 'no-such-wish' }, 'admin-openid')
  assert.strictEqual(res.ok, false)
  assert.ok(String(res.error).indexOf('愿望不存在') > -1)
  const failWishRead = name => {
    if (name === 'wishes') {
      beforeDocGet = null
      throw new Error('模拟读取失败')
    }
    beforeDocGet = failWishRead
  }
  beforeDocGet = failWishRead
  res = await call('updateWish', { id: wishId, status: 'done' }, 'admin-openid')
  beforeDocGet = null
  assert.strictEqual(res.ok, false)
  assert.ok(String(res.error).indexOf('模拟读取失败') > -1)
  beforeDocGet = failWishRead
  res = await call('deleteWish', { id: wishId }, 'admin-openid')
  beforeDocGet = null
  assert.strictEqual(res.ok, false)
  assert.ok(String(res.error).indexOf('模拟读取失败') > -1)
  res = await call('getWishes', {}, 'admin-openid')
  assert.strictEqual(res.ok, true)
  const stillWish = res.data.find(item => item.id === wishId)
  assert.ok(stillWish && stillWish.status === 'planned')

  // 回复去空白、日期去空白后落库；空白回复不会误写
  res = await call(
    'updateWish',
    { id: wishId, plannedDate: '  2026-12-20  ', reply: '  收到啦  ' },
    'admin-openid'
  )
  assert.strictEqual(res.ok, true)
  assert.strictEqual(res.data.plannedDate, '2026-12-20')
  assert.strictEqual(res.data.reply, '收到啦')
  res = await call('updateWish', { id: wishId, reply: '   ' }, 'admin-openid')
  assert.strictEqual(res.ok, true)
  assert.strictEqual(res.data.reply, '')

  // 营业设置：非管理员不能改；关掉的餐次不能下单；截单时间后不能下单
  res = await call(
    'updateBusiness',
    {
      breakfast: { open: true, deadline: '23:59' },
      lunch: { open: true, deadline: '23:59' },
      dinner: { open: false, deadline: '23:59' },
      closedNote: '今天休息'
    },
    'girl-openid'
  )
  assert.strictEqual(res.ok, false)

  res = await call(
    'updateBusiness',
    {
      breakfast: { open: true, deadline: '23:59' },
      lunch: { open: true, deadline: '23:59' },
      dinner: { open: false, deadline: '23:59' },
      closedNote: '今天休息'
    },
    'admin-openid'
  )
  assert.strictEqual(res.ok, true)
  assert.strictEqual(res.data.dinner.open, false)
  // 旧客户端不传低库存阈值/公告截止/营收目标时保留之前配置
  assert.strictEqual(res.data.lowStockThreshold, 7)
  assert.strictEqual(res.data.noticeUntil, '2099-01-01')
  assert.strictEqual(res.data.dailyGoal, 200)
  assert.strictEqual(res.data.monthlyGoal, 5000)
  assert.strictEqual(res.data.noticeFrom, '2000-01-01')
  res = await call('getBusiness', {}, 'girl-openid')
  assert.strictEqual(res.data.lowStockThreshold, 7)
  assert.strictEqual(res.data.noticeUntil, '2099-01-01')
  assert.strictEqual(res.data.dailyGoal, undefined)
  assert.strictEqual(res.data.monthlyGoal, undefined)
  assert.strictEqual(res.data.noticeFrom, '2000-01-01')

  // 休息日：指定日期不能下单
  const closedDate = chinaDate(5)
  const businessWithClosed = {
    breakfast: { open: true, deadline: '23:59' },
    lunch: { open: true, deadline: '23:59' },
    dinner: { open: false, deadline: '23:59' },
    closedNote: '今天休息',
    closedDates: [closedDate]
  }
  res = await call('updateBusiness', businessWithClosed, 'admin-openid')
  assert.strictEqual(res.ok, true)
  res = await call('getBusiness', {}, 'girl-openid')
  assert.deepStrictEqual(res.data.closedDates, [closedDate])
  res = await call(
    'createOrder',
    {
      items: [{ dishId: 'd02', qty: 1, specs: [] }],
      meal: 'lunch',
      expectedTime: '12:00',
      mode: '在家吃',
      scheduledDate: closedDate
    },
    'girl-openid'
  )
  assert.strictEqual(res.ok, false)
  res = await call(
    'updateBusiness',
    Object.assign({}, businessWithClosed, { closedDates: [] }),
    'admin-openid'
  )
  assert.strictEqual(res.ok, true)

  // 每周固定休息：按星期拦截
  const weeklyDate = chinaDate(6)
  const weeklyDay = new Date(
    Date.parse(weeklyDate + 'T00:00:00+08:00') + 8 * 60 * 60 * 1000
  ).getUTCDay()
  res = await call(
    'updateBusiness',
    Object.assign({}, businessWithClosed, {
      closedDates: [],
      weeklyClosed: [weeklyDay]
    }),
    'admin-openid'
  )
  assert.strictEqual(res.ok, true)
  res = await call('getBusiness', {}, 'girl-openid')
  assert.deepStrictEqual(res.data.weeklyClosed, [weeklyDay])
  res = await call(
    'createOrder',
    {
      items: [{ dishId: 'd02', qty: 1, specs: [] }],
      meal: 'lunch',
      expectedTime: '12:00',
      mode: '在家吃',
      scheduledDate: weeklyDate
    },
    'girl-openid'
  )
  assert.strictEqual(res.ok, false)
  res = await call(
    'updateBusiness',
    Object.assign({}, businessWithClosed, {
      closedDates: [],
      weeklyClosed: []
    }),
    'admin-openid'
  )
  assert.strictEqual(res.ok, true)

  res = await call(
    'createOrder',
    {
      items: [{ dishId: 'd02', qty: 1, specs: [] }],
      meal: 'dinner',
      expectedTime: '18:00',
      mode: '在家吃',
      note: ''
    },
    'girl-openid'
  )
  assert.strictEqual(res.ok, false)

  res = await call(
    'updateBusiness',
    {
      breakfast: { open: true, deadline: '23:59' },
      lunch: { open: true, deadline: '00:00' },
      dinner: { open: true, deadline: '23:59' },
      closedNote: '测试休息'
    },
    'admin-openid'
  )
  assert.strictEqual(res.ok, true)

  res = await call(
    'createOrder',
    {
      items: [{ dishId: 'd02', qty: 1, specs: [] }],
      meal: 'lunch',
      expectedTime: '12:00',
      mode: '在家吃',
      note: ''
    },
    'girl-openid'
  )
  assert.strictEqual(res.ok, false)

  // 未来日期不受当天截单时间限制
  res = await call(
    'createOrder',
    {
      items: [{ dishId: 'd02', qty: 1, specs: [] }],
      meal: 'lunch',
      expectedTime: '12:00',
      mode: '在家吃',
      note: '',
      scheduledDate: chinaDate(1)
    },
    'girl-openid'
  )
  assert.strictEqual(res.ok, true)
  res = await call('cancelOrder', { id: res.data.id }, 'girl-openid')
  assert.strictEqual(res.ok, true)

  res = await call(
    'updateBusiness',
    {
      breakfast: { open: true, deadline: '23:59' },
      lunch: { open: true, deadline: '23:59' },
      dinner: { open: true, deadline: '23:59' },
      closedNote: '测试休息'
    },
    'admin-openid'
  )
  assert.strictEqual(res.ok, true)

  // 每日菜单
  const todayKey = chinaDate(0)
  res = await call(
    'getMenuForDate',
    { date: todayKey, meal: 'lunch' },
    'admin-openid'
  )
  assert.strictEqual(res.ok, true)
  assert.strictEqual(res.data.exists, false)

  res = await call(
    'saveMenu',
    { date: todayKey, meal: 'lunch', dishIds: ['d02'], open: true },
    'girl-openid'
  )
  assert.strictEqual(res.ok, false)

  res = await call(
    'saveMenu',
    { date: todayKey, meal: 'lunch', dishIds: ['d02'], open: true },
    'admin-openid'
  )
  assert.strictEqual(res.ok, true)
  assert.deepStrictEqual(res.data.dishIds, ['d02'])

  res = await call(
    'getMenuForDate',
    { date: todayKey, meal: 'lunch' },
    'girl-openid'
  )
  assert.strictEqual(res.data.exists, true)
  assert.deepStrictEqual(res.data.dishIds, ['d02'])

  // 保存菜单保留传入的菜品顺序（周饭表按 dishIds 顺序展示）
  res = await call(
    'saveMenu',
    { date: todayKey, meal: 'lunch', dishIds: ['d02', 'd01'], open: true },
    'admin-openid'
  )
  assert.strictEqual(res.ok, true)
  assert.deepStrictEqual(res.data.dishIds, ['d02', 'd01'])
  res = await call(
    'getMenuForDate',
    { date: todayKey, meal: 'lunch' },
    'girl-openid'
  )
  assert.strictEqual(res.ok, true)
  assert.deepStrictEqual(res.data.dishIds, ['d02', 'd01'])

  res = await call(
    'createOrder',
    {
      items: [{ dishId: 'd09', qty: 1, specs: [] }],
      meal: 'lunch',
      expectedTime: '12:00',
      mode: '在家吃',
      note: ''
    },
    'girl-openid'
  )
  assert.strictEqual(res.ok, false)

  res = await call(
    'createOrder',
    {
      items: [{ dishId: 'd02', qty: 1, specs: [] }],
      meal: 'lunch',
      expectedTime: '12:00',
      mode: '在家吃',
      note: ''
    },
    'girl-openid'
  )
  assert.strictEqual(res.ok, true)
  res = await call('cancelOrder', { id: res.data.id }, 'girl-openid')
  assert.strictEqual(res.ok, true)

  res = await call(
    'deleteMenu',
    { date: todayKey, meal: 'lunch' },
    'admin-openid'
  )
  assert.strictEqual(res.ok, true)
  res = await call(
    'getMenuForDate',
    { date: todayKey, meal: 'lunch' },
    'admin-openid'
  )
  assert.strictEqual(res.data.exists, false)

  // 定时任务：把今天的菜单滚动复制到明天，只补空缺
  res = await call(
    'saveMenu',
    { date: todayKey, meal: 'lunch', dishIds: ['d02'], open: true },
    'admin-openid'
  )
  assert.strictEqual(res.ok, true)
  const tomorrowKey = chinaDate(1)
  // 客户端伪造 Timer 事件（带 openid）会被拒绝
  currentOpenid = 'girl-openid'
  const forgedTimer = await api.main({ Type: 'Timer' })
  assert.strictEqual(forgedTimer.ok, false)
  currentOpenid = ''
  const timerRoll = await api.main({ Type: 'Timer' })
  assert.strictEqual(timerRoll.ok, true)
  assert.strictEqual(timerRoll.data.skipped, false)
  assert.deepStrictEqual(timerRoll.data.menus, ['lunch'])
  res = await call(
    'getMenuForDate',
    { date: tomorrowKey, meal: 'lunch' },
    'admin-openid'
  )
  assert.strictEqual(res.data.exists, true)
  assert.deepStrictEqual(res.data.dishIds, ['d02'])
  // 同一天重复跑定时任务会直接跳过
  currentOpenid = ''
  const timerAgain = await api.main({ Type: 'Timer' })
  assert.strictEqual(timerAgain.data.skipped, true)
  assert.deepStrictEqual(timerAgain.data.menus, [])

  // 同一天删掉明天的菜单后，重复 Timer 不会把它补回来
  await call('deleteMenu', { date: tomorrowKey, meal: 'lunch' }, 'admin-openid')
  currentOpenid = ''
  const timerAfterDelete = await api.main({ Type: 'Timer' })
  assert.strictEqual(timerAfterDelete.data.skipped, true)
  res = await call(
    'getMenuForDate',
    { date: tomorrowKey, meal: 'lunch' },
    'admin-openid'
  )
  assert.strictEqual(res.data.exists, false)

  // 定时任务同时会把售罄菜品恢复供应，但同一天只做一次
  res = await call(
    'saveDish',
    {
      name: '定时测试菜',
      desc: '',
      price: 5,
      categoryId: 'staple',
      tags: [],
      spicyLevels: [],
      addons: [],
      color: '#FFD23F',
      meals: ['lunch'],
      status: 'on',
      isRecommended: false
    },
    'admin-openid'
  )
  const timerDishId = res.data.id
  await call('toggleDishStatus', { id: timerDishId }, 'admin-openid')
  currentOpenid = ''
  const timerSameDay = await api.main({ Type: 'Timer' })
  assert.strictEqual(timerSameDay.data.skipped, true)
  res = await call('getDish', { id: timerDishId }, 'admin-openid')
  assert.strictEqual(res.data.status, 'soldout')
  // 模拟第二天：清掉滚动记录后再跑
  const configDoc = ensure('config').get('app')
  if (configDoc) {
    configDoc.lastRollDate = ''
  }
  currentOpenid = ''
  const timerReset = await api.main({ Type: 'Timer' })
  assert.strictEqual(timerReset.data.skipped, false)
  assert.ok(timerReset.data.restored >= 1)
  res = await call('getDish', { id: timerDishId }, 'admin-openid')
  assert.strictEqual(res.data.status, 'on')
  await call('deleteDish', { id: timerDishId }, 'admin-openid')

  // 管理员补跑每日滚动；非管理员不行
  res = await call('rollMenu', {}, 'girl-openid')
  assert.strictEqual(res.ok, false)
  res = await call('rollMenu', {}, 'admin-openid')
  assert.strictEqual(res.ok, true)
  // 清理菜单，避免影响后续下单用例
  await call('deleteMenu', { date: tomorrowKey, meal: 'lunch' }, 'admin-openid')
  await call('deleteMenu', { date: todayKey, meal: 'lunch' }, 'admin-openid')

  // 菜单模板云同步：管理员读写、字段清洗
  res = await call('getMenuTemplates', {}, 'girl-openid')
  assert.strictEqual(res.ok, false)
  res = await call(
    'saveMenuTemplates',
    { templates: [] },
    'girl-openid'
  )
  assert.strictEqual(res.ok, false)
  res = await call(
    'saveMenuTemplates',
    {
      templates: [
        {
          id: 'tpl-1',
          name: '午餐A',
          meal: 'lunch',
          dishIds: ['d01', 'd02'],
          updatedAt: 1
        },
        {
          id: 'tpl-2',
          name: '',
          meal: 'bad',
          dishIds: [],
          updatedAt: 2
        }
      ]
    },
    'admin-openid'
  )
  assert.strictEqual(res.ok, true)
  assert.strictEqual(res.data.length, 1)
  assert.strictEqual(res.data[0].name, '午餐A')
  assert.strictEqual(res.data[0].meal, 'lunch')
  assert.deepStrictEqual(res.data[0].dishIds, ['d01', 'd02'])
  res = await call('getMenuTemplates', {}, 'admin-openid')
  assert.strictEqual(res.data.length, 1)
  res = await call(
    'saveMenuTemplates',
    { templates: [] },
    'admin-openid'
  )
  assert.strictEqual(res.data.length, 0)

  // 模板 updatedAt 为非数字字符串时不能落库成 NaN
  res = await call(
    'saveMenuTemplates',
    {
      templates: [
        {
          id: 'tpl-nan',
          name: '晚餐B',
          meal: 'dinner',
          dishIds: ['d01'],
          updatedAt: 'abc'
        }
      ]
    },
    'admin-openid'
  )
  assert.strictEqual(res.ok, true)
  assert.ok(
    Number.isFinite(res.data[0].updatedAt) && res.data[0].updatedAt > 0,
    'updatedAt 应为有效时间戳'
  )
  res = await call('saveMenuTemplates', { templates: [] }, 'admin-openid')
  assert.strictEqual(res.data.length, 0)

  // 畸形菜单文档（dishIds 非数组/open 非布尔）读取时按空菜单与默认接单兜底
  ensure('menus').set(todayKey + '_breakfast', {
    _id: todayKey + '_breakfast',
    date: todayKey,
    meal: 'breakfast',
    dishIds: 'bad',
    open: 'yes'
  })
  res = await call(
    'getMenuForDate',
    { date: todayKey, meal: 'breakfast' },
    'admin-openid'
  )
  assert.strictEqual(res.ok, true)
  assert.deepStrictEqual(res.data.dishIds, [])
  assert.strictEqual(res.data.open, true)
  ensure('menus').delete(todayKey + '_breakfast')

  // 周饭表同样过滤 dishIds 里的非字符串脏值
  ensure('menus').set(todayKey + '_breakfast', {
    _id: todayKey + '_breakfast',
    date: todayKey,
    meal: 'breakfast',
    dishIds: ['d02', 5, null, 'd01'],
    open: true
  })
  res = await call('getWeekMenus', {}, 'girl-openid')
  assert.strictEqual(res.ok, true)
  assert.deepStrictEqual(res.data.days[0].menus[0].dishIds, ['d02', 'd01'])
  ensure('menus').delete(todayKey + '_breakfast')

  // 非法日历日期（2 月 31 日会被 Date 翻滚到下月）直接拒绝，不落库成查不到的菜单
  res = await call(
    'saveMenu',
    { date: '2026-02-31', meal: 'lunch', dishIds: ['d01'], open: true },
    'admin-openid'
  )
  assert.strictEqual(res.ok, false)
  assert.ok(String(res.error).indexOf('只能安排今天到 7 天内') > -1)
  res = await call(
    'getMenuForDate',
    { date: '2026-13-01', meal: 'lunch' },
    'girl-openid'
  )
  assert.strictEqual(res.ok, false)

  // 删除菜单遇到瞬时数据库错误要原样上抛，不能吞掉假报成功；缺文档仍视为已删除
  res = await call(
    'saveMenu',
    { date: todayKey, meal: 'dinner', dishIds: ['d01'], open: true },
    'admin-openid'
  )
  assert.strictEqual(res.ok, true)
  beforeDocRemove = () => {
    throw new Error('模拟删除失败')
  }
  res = await call(
    'deleteMenu',
    { date: todayKey, meal: 'dinner' },
    'admin-openid'
  )
  assert.strictEqual(res.ok, false)
  assert.ok(String(res.error).indexOf('模拟删除失败') > -1)
  res = await call(
    'getMenuForDate',
    { date: todayKey, meal: 'dinner' },
    'admin-openid'
  )
  assert.strictEqual(res.data.exists, true)
  beforeDocRemove = () => {
    throw new Error('document does not exist')
  }
  res = await call(
    'deleteMenu',
    { date: todayKey, meal: 'dinner' },
    'admin-openid'
  )
  assert.strictEqual(res.ok, true)
  res = await call(
    'deleteMenu',
    { date: todayKey, meal: 'dinner' },
    'admin-openid'
  )
  assert.strictEqual(res.ok, true)
  res = await call(
    'getMenuForDate',
    { date: todayKey, meal: 'dinner' },
    'admin-openid'
  )
  assert.strictEqual(res.data.exists, false)

  // 数据备份：仅管理员，返回配置与各集合快照
  res = await call('exportData', {}, 'girl-openid')
  assert.strictEqual(res.ok, false)
  res = await call('exportData', {}, 'admin-openid')
  assert.strictEqual(res.ok, true)
  assert.strictEqual(res.data.version, '1.0')
  assert.ok(res.data.exportedAt > 0)
  assert.ok(res.data.counts.dishes >= 1)
  assert.ok(Array.isArray(res.data.data.dishes))
  assert.ok(Array.isArray(res.data.data.orders))
  assert.ok(res.data.data.orders.length <= 200)
  assert.ok(res.data.data.config && res.data.data.config.business)
  assert.ok(!('_id' in res.data.data.config))
  res.data.data.dishes.forEach(dish => {
    assert.ok(!('_openid' in dish))
  })
  // 读取失败（非集合不存在）时备份直接报错，不能把空集合悄悄当成完整备份
  beforeQueryGet = () => {
    throw new Error('database request limit exceeded')
  }
  res = await call('exportData', {}, 'admin-openid')
  assert.strictEqual(res.ok, false)
  assert.ok(String(res.error).indexOf('database request limit exceeded') > -1)

  // 周饭表：公开读取今天起 7 天 × 3 餐，缺失的补占位
  res = await call('getWeekMenus', {}, 'girl-openid')
  assert.strictEqual(res.ok, true)
  assert.strictEqual(res.data.days.length, 7)
  assert.strictEqual(res.data.startDate, chinaDate(0))
  assert.strictEqual(res.data.endDate, chinaDate(6))
  const weekDays = res.data.days
  weekDays.forEach((day, index) => {
    assert.strictEqual(day.date, chinaDate(index))
    // 独立按日历日期算星期，避免服务端整体偏移时相对断言仍通过
    assert.strictEqual(
      day.weekday,
      new Date(chinaDate(index) + 'T00:00:00Z').getUTCDay()
    )
    assert.strictEqual(day.weekday, (weekDays[0].weekday + index) % 7)
    assert.deepStrictEqual(
      day.menus.map(menu => menu.meal),
      ['breakfast', 'lunch', 'dinner']
    )
    day.menus.forEach(menu => {
      assert.strictEqual(menu.exists, false)
      assert.deepStrictEqual(menu.dishIds, [])
      assert.strictEqual(menu.open, true)
    })
  })

  await call(
    'saveMenu',
    { date: chinaDate(0), meal: 'lunch', dishIds: ['d02'], open: true },
    'admin-openid'
  )
  await call(
    'saveMenu',
    { date: chinaDate(2), meal: 'dinner', dishIds: ['d01'], open: false },
    'admin-openid'
  )
  res = await call('getWeekMenus', {}, 'girl-openid')
  assert.strictEqual(res.ok, true)
  assert.strictEqual(res.data.days[0].menus[1].exists, true)
  assert.deepStrictEqual(res.data.days[0].menus[1].dishIds, ['d02'])
  assert.strictEqual(res.data.days[2].menus[2].exists, true)
  assert.strictEqual(res.data.days[2].menus[2].open, false)
  assert.strictEqual(res.data.days[1].menus[1].exists, false)
  await call(
    'deleteMenu',
    { date: chinaDate(0), meal: 'lunch' },
    'admin-openid'
  )
  await call(
    'deleteMenu',
    { date: chinaDate(2), meal: 'dinner' },
    'admin-openid'
  )

  // 库存扣减与取消回补
  res = await call(
    'saveDish',
    {
      name: '限量菜',
      desc: '',
      price: 10,
      categoryId: 'staple',
      tags: [],
      spicyLevels: [],
      addons: [],
      color: '#FFD23F',
      meals: ['lunch'],
      status: 'on',
      stock: 5,
      isRecommended: false
    },
    'admin-openid'
  )
  assert.strictEqual(res.ok, true)
  const limitedId = res.data.id
  assert.strictEqual(res.data.stock, 5)

  // 违规备注在扣库存前被拦截，库存不变
  res = await call(
    'createOrder',
    {
      items: [{ dishId: limitedId, qty: 2, specs: [] }],
      meal: 'lunch',
      expectedTime: '12:00',
      mode: '在家吃',
      note: '违规备注'
    },
    'girl-openid'
  )
  assert.strictEqual(res.ok, false)
  res = await call('getDish', { id: limitedId }, 'admin-openid')
  assert.strictEqual(res.data.stock, 5)

  // 单品备注同样会被内容安全拦截
  res = await call(
    'createOrder',
    {
      items: [{ dishId: limitedId, qty: 1, specs: [], note: '违规单品备注' }],
      meal: 'lunch',
      expectedTime: '12:00',
      mode: '在家吃'
    },
    'girl-openid'
  )
  assert.strictEqual(res.ok, false)
  res = await call('getDish', { id: limitedId }, 'admin-openid')
  assert.strictEqual(res.data.stock, 5)

  // 地址和规格同样纳入内容安全
  res = await call(
    'createOrder',
    {
      items: [{ dishId: limitedId, qty: 1, specs: [] }],
      meal: 'lunch',
      expectedTime: '12:00',
      mode: '在家吃',
      address: '违规地址'
    },
    'girl-openid'
  )
  assert.strictEqual(res.ok, false)
  res = await call('getDish', { id: limitedId }, 'admin-openid')
  assert.strictEqual(res.data.stock, 5)
  res = await call(
    'createOrder',
    {
      items: [{ dishId: limitedId, qty: 1, specs: ['违规规格'] }],
      meal: 'lunch',
      expectedTime: '12:00',
      mode: '在家吃'
    },
    'girl-openid'
  )
  assert.strictEqual(res.ok, false)
  res = await call('getDish', { id: limitedId }, 'admin-openid')
  assert.strictEqual(res.data.stock, 5)

  // 长备注不能把地址/规格挤出审核范围（拼接串此前截断 500 字，靠后的违规地址会漏审）
  res = await call(
    'createOrder',
    {
      items: [{ dishId: limitedId, qty: 1, specs: [], note: '好'.repeat(400) }],
      meal: 'lunch',
      expectedTime: '12:00',
      mode: '在家吃',
      note: '要'.repeat(100),
      address: '违规地址'
    },
    'girl-openid'
  )
  assert.strictEqual(res.ok, false)
  assert.ok(String(res.error).indexOf('内容') > -1)
  res = await call('getDish', { id: limitedId }, 'admin-openid')
  assert.strictEqual(res.data.stock, 5)

  // 写单失败时，已经扣掉的库存要回补
  beforeAdd = name => {
    if (name === 'orders') {
      throw new Error('模拟写单失败')
    }
  }
  res = await call(
    'createOrder',
    {
      items: [{ dishId: limitedId, qty: 2, specs: [] }],
      meal: 'lunch',
      expectedTime: '12:00',
      mode: '在家吃'
    },
    'girl-openid'
  )
  beforeAdd = null
  assert.strictEqual(res.ok, false)
  res = await call('getDish', { id: limitedId }, 'admin-openid')
  assert.strictEqual(res.data.stock, 5)

  res = await call(
    'createOrder',
    {
      items: [{ dishId: limitedId, qty: 6, specs: [] }],
      meal: 'lunch',
      expectedTime: '12:00',
      mode: '在家吃',
      note: ''
    },
    'girl-openid'
  )
  assert.strictEqual(res.ok, false)

  res = await call('getDish', { id: limitedId }, 'girl-openid')
  assert.strictEqual(res.data.stock, 5)

  const stockOrder = await call(
    'createOrder',
    {
      items: [{ dishId: limitedId, qty: 2, specs: [] }],
      meal: 'lunch',
      expectedTime: '12:00',
      mode: '在家吃',
      note: ''
    },
    'girl-openid'
  )
  assert.strictEqual(stockOrder.ok, true)

  res = await call('getDish', { id: limitedId }, 'girl-openid')
  assert.strictEqual(res.data.stock, 3)

  res = await call('cancelOrder', { id: stockOrder.data.id }, 'girl-openid')
  assert.strictEqual(res.ok, true)

  res = await call('getDish', { id: limitedId }, 'girl-openid')
  assert.strictEqual(res.data.stock, 5)

  res = await call('deleteDish', { id: limitedId }, 'admin-openid')
  assert.strictEqual(res.ok, true)

  // 菜品在取消前被删掉时，取消订单仍要成功，库存回补只记日志
  res = await call(
    'saveDish',
    {
      name: '删菜回补测试',
      desc: '',
      price: 6,
      categoryId: 'staple',
      tags: [],
      spicyLevels: [],
      addons: [],
      color: '#FFD23F',
      meals: ['lunch'],
      status: 'on',
      stock: 3,
      isRecommended: false
    },
    'admin-openid'
  )
  const goneDishId = res.data.id
  const goneOrder = await call(
    'createOrder',
    {
      items: [{ dishId: goneDishId, qty: 1, specs: [] }],
      meal: 'lunch',
      expectedTime: '12:00',
      mode: '在家吃'
    },
    'girl-openid'
  )
  assert.strictEqual(goneOrder.ok, true)
  res = await call('deleteDish', { id: goneDishId }, 'admin-openid')
  assert.strictEqual(res.ok, true)
  // 缺失菜品报「菜品不存在」；读取瞬时失败原样上抛且不删菜
  res = await call('deleteDish', { id: 'no-such-dish' }, 'admin-openid')
  assert.strictEqual(res.ok, false)
  assert.ok(String(res.error).indexOf('菜品不存在') > -1)
  const failDishRead = name => {
    if (name === 'dishes') {
      beforeDocGet = null
      throw new Error('模拟读取失败')
    }
    beforeDocGet = failDishRead
  }
  beforeDocGet = failDishRead
  res = await call('deleteDish', { id: 'd01' }, 'admin-openid')
  beforeDocGet = null
  assert.strictEqual(res.ok, false)
  assert.ok(String(res.error).indexOf('模拟读取失败') > -1)
  res = await call('getDish', { id: 'd01' }, 'admin-openid')
  assert.strictEqual(res.ok, true)
  res = await call('toggleDishStatus', { id: 'no-such-dish' }, 'admin-openid')
  assert.strictEqual(res.ok, false)
  assert.ok(String(res.error).indexOf('菜品不存在') > -1)
  res = await call('cancelOrder', { id: goneOrder.data.id }, 'girl-openid')
  assert.strictEqual(res.ok, true)

  // 同一个 requestId 重试只创建一单，库存只扣一次
  res = await call(
    'saveDish',
    {
      name: '幂等测试菜',
      desc: '',
      price: 7,
      categoryId: 'staple',
      tags: [],
      spicyLevels: [],
      addons: [],
      color: '#FFD23F',
      meals: ['lunch'],
      status: 'on',
      stock: 5,
      isRecommended: false
    },
    'admin-openid'
  )
  const idemDishId = res.data.id
  const idemPayload = {
    requestId: 'smoke-idem-1',
    items: [{ dishId: idemDishId, qty: 2, specs: [] }],
    meal: 'lunch',
    expectedTime: '12:00',
    mode: '在家吃'
  }
  const idemFirst = await call('createOrder', idemPayload, 'girl-openid')
  assert.strictEqual(idemFirst.ok, true)
  const idemSecond = await call('createOrder', idemPayload, 'girl-openid')
  assert.strictEqual(idemSecond.ok, true)
  assert.strictEqual(idemSecond.data.id, idemFirst.data.id)
  assert.strictEqual(idemSecond.data.no, idemFirst.data.no)
  res = await call('getDish', { id: idemDishId }, 'admin-openid')
  assert.strictEqual(res.data.stock, 3)
  const idemThird = await call(
    'createOrder',
    { ...idemPayload, requestId: 'smoke-idem-2' },
    'girl-openid'
  )
  assert.strictEqual(idemThird.ok, true)
  assert.notStrictEqual(idemThird.data.id, idemFirst.data.id)
  res = await call('getDish', { id: idemDishId }, 'admin-openid')
  assert.strictEqual(res.data.stock, 1)
  await call('cancelOrder', { id: idemFirst.data.id }, 'girl-openid')
  await call('cancelOrder', { id: idemThird.data.id }, 'girl-openid')
  res = await call('getDish', { id: idemDishId }, 'admin-openid')
  assert.strictEqual(res.data.stock, 5)
  await call('deleteDish', { id: idemDishId }, 'admin-openid')

  // 幂等下单走确定性订单 _id：并发重试只有一单能写入，失败方要回滚自己的扣减
  const orderIdFor = (openid, requestId) =>
    'req_' +
    require('crypto')
      .createHash('sha256')
      .update(openid + ':' + requestId)
      .digest('hex')
      .slice(0, 32)
  res = await call(
    'saveDish',
    {
      name: '并发幂等菜',
      desc: '',
      price: 7,
      categoryId: 'staple',
      tags: [],
      spicyLevels: [],
      addons: [],
      color: '#FFD23F',
      meals: ['lunch'],
      status: 'on',
      stock: 5,
      isRecommended: false
    },
    'admin-openid'
  )
  const raceDishId = res.data.id
  const raceRequestId = 'smoke-race-1'
  const raceOrderId = orderIdFor('girl-openid', raceRequestId)
  // 模拟并发请求抢先写入同一 _id 的订单，并已扣掉 2 份库存
  beforeAdd = name => {
    if (name !== 'orders') {
      return
    }
    const raceDish = ensure('dishes').get(raceDishId)
    raceDish.stock -= 2
    ensure('orders').set(raceOrderId, {
      _id: raceOrderId,
      _openid: 'girl-openid',
      no: '888',
      requestId: raceRequestId,
      _requestToken: 'another-attempt',
      items: [
        {
          dishId: raceDishId,
          name: '并发幂等菜',
          price: 7,
          qty: 2,
          specs: [],
          stockDeducted: true
        }
      ],
      amount: 14,
      status: 'pending',
      timeline: [],
      createdAt: Date.now() - 1000
    })
  }
  res = await call(
    'createOrder',
    {
      requestId: raceRequestId,
      items: [{ dishId: raceDishId, qty: 2, specs: [] }],
      meal: 'lunch',
      expectedTime: '12:00',
      mode: '在家吃'
    },
    'girl-openid'
  )
  beforeAdd = null
  assert.strictEqual(res.ok, true)
  assert.strictEqual(res.data.id, raceOrderId)
  assert.strictEqual(res.data.no, '888')
  assert.strictEqual(res.data._requestToken, undefined)
  // 本次请求扣的 2 份已回滚，只保留抢先那一单的扣减
  res = await call('getDish', { id: raceDishId }, 'admin-openid')
  assert.strictEqual(res.data.stock, 3)
  res = await call('getOrders', {}, 'girl-openid')
  assert.strictEqual(
    res.data.filter(order => order.requestId === raceRequestId).length,
    1
  )
  await call('cancelOrder', { id: raceOrderId }, 'girl-openid')
  res = await call('getDish', { id: raceDishId }, 'admin-openid')
  assert.strictEqual(res.data.stock, 5)
  await call('deleteDish', { id: raceDishId }, 'admin-openid')

  // 写单成功但响应丢失：认出是自己写的单，不能回滚库存，重试仍返回同一单
  res = await call(
    'saveDish',
    {
      name: '响应丢失菜',
      desc: '',
      price: 5,
      categoryId: 'staple',
      tags: [],
      spicyLevels: [],
      addons: [],
      color: '#FFD23F',
      meals: ['lunch'],
      status: 'on',
      stock: 5,
      isRecommended: false
    },
    'admin-openid'
  )
  const lostDishId = res.data.id
  const lostRequestId = 'smoke-lost-1'
  const lostOrderId = orderIdFor('girl-openid', lostRequestId)
  const lostPayload = {
    requestId: lostRequestId,
    items: [{ dishId: lostDishId, qty: 1, specs: [] }],
    meal: 'lunch',
    expectedTime: '12:00',
    mode: '在家吃'
  }
  afterAdd = name => {
    if (name === 'orders') {
      throw new Error('模拟响应超时')
    }
  }
  res = await call('createOrder', lostPayload, 'girl-openid')
  afterAdd = null
  assert.strictEqual(res.ok, true)
  assert.strictEqual(res.data.id, lostOrderId)
  assert.strictEqual(res.data._requestToken, undefined)
  res = await call('getDish', { id: lostDishId }, 'admin-openid')
  assert.strictEqual(res.data.stock, 4)
  res = await call('createOrder', lostPayload, 'girl-openid')
  assert.strictEqual(res.ok, true)
  assert.strictEqual(res.data.id, lostOrderId)
  res = await call('getDish', { id: lostDishId }, 'admin-openid')
  assert.strictEqual(res.data.stock, 4)
  await call('cancelOrder', { id: lostOrderId }, 'girl-openid')
  res = await call('getDish', { id: lostDishId }, 'admin-openid')
  assert.strictEqual(res.data.stock, 5)
  await call('deleteDish', { id: lostDishId }, 'admin-openid')

  // 计价按分四舍五入；规格只保留去重后的字符串；畸形条目报错且回滚库存
  res = await call(
    'saveDish',
    {
      name: '小数计价菜',
      desc: '',
      price: 0.1,
      categoryId: 'staple',
      tags: [],
      spicyLevels: [],
      addons: [{ name: '加蛋', price: 0.2 }],
      color: '#FFD23F',
      meals: ['lunch'],
      status: 'on',
      stock: 5,
      isRecommended: false
    },
    'admin-openid'
  )
  assert.strictEqual(res.ok, true)
  const decimalDishId = res.data.id
  res = await call(
    'createOrder',
    {
      items: [
        {
          dishId: decimalDishId,
          qty: 3,
          specs: ['加蛋', 123, { bad: true }, '  加蛋  ']
        }
      ],
      meal: 'lunch',
      expectedTime: '12:00',
      mode: '在家吃'
    },
    'girl-openid'
  )
  assert.strictEqual(res.ok, true)
  assert.strictEqual(res.data.items[0].price, 0.3)
  assert.deepStrictEqual(res.data.items[0].specs, ['加蛋'])
  assert.strictEqual(res.data.amount, 0.9)
  res = await call('cancelOrder', { id: res.data.id }, 'girl-openid')
  assert.strictEqual(res.ok, true)
  res = await call(
    'createOrder',
    {
      items: [
        { dishId: decimalDishId, qty: 2, specs: [] },
        null
      ],
      meal: 'lunch',
      expectedTime: '12:00',
      mode: '在家吃'
    },
    'girl-openid'
  )
  assert.strictEqual(res.ok, false)
  assert.strictEqual(res.error, '订单数据不正确')
  res = await call('getDish', { id: decimalDishId }, 'admin-openid')
  assert.strictEqual(res.data.stock, 5)
  await call('deleteDish', { id: decimalDishId }, 'admin-openid')

  // 口味档案
  res = await call('getMyProfile', {}, 'girl-openid')
  assert.deepStrictEqual(res.data.dislikes, [])

  res = await call(
    'saveMyProfile',
    { dislikes: ['香菜'], tastes: ['微辣'], address: '家里' },
    'girl-openid'
  )
  assert.strictEqual(res.ok, true)

  res = await call('getMyProfile', {}, 'girl-openid')
  assert.deepStrictEqual(res.data.dislikes, ['香菜'])
  assert.strictEqual(res.data.address, '家里')

  // 生日 / 纪念日：保存、提醒排序、30 天窗口与旧客户端保留
  const specialBirthday = `2000-${chinaDate(0).slice(5)}`
  const specialAnniversary = `2000-${chinaDate(1).slice(5)}`
  const specialBirthday29 = `2000-${chinaDate(29).slice(5)}`
  const specialAnniversary30 = `2000-${chinaDate(30).slice(5)}`
  res = await call(
    'saveMyProfile',
    {
      dislikes: ['香菜'],
      tastes: ['微辣'],
      address: '家里',
      birthday: specialBirthday,
      anniversary: specialAnniversary
    },
    'girl-openid'
  )
  assert.strictEqual(res.ok, true)
  assert.strictEqual(res.data.birthday, specialBirthday)
  assert.strictEqual(res.data.anniversary, specialAnniversary)

  res = await call('getSpecialDays', {}, 'admin-openid')
  assert.strictEqual(res.ok, true)
  assert.strictEqual(res.data.today, chinaDate(0))
  assert.strictEqual(res.data.days.length, 2)
  assert.strictEqual(res.data.days[0].kind, 'birthday')
  assert.strictEqual(res.data.days[0].date, chinaDate(0).slice(5))
  assert.strictEqual(res.data.days[0].days, 0)
  assert.strictEqual(res.data.days[1].kind, 'anniversary')
  assert.strictEqual(res.data.days[1].date, chinaDate(1).slice(5))
  assert.strictEqual(res.data.days[1].days, 1)
  assert.strictEqual(res.data.days[1].openid, undefined)
  assert.strictEqual(res.data.days[1].address, undefined)
  assert.strictEqual(res.data.days[1].dislikes, undefined)
  assert.strictEqual(res.data.days[1].tastes, undefined)

  res = await call('getSpecialDays', {}, 'girl-openid')
  assert.strictEqual(res.ok, false)

  res = await call('getMySpecialDays', {}, 'girl-openid')
  assert.strictEqual(res.ok, true)
  assert.strictEqual(res.data.today, chinaDate(0))
  assert.strictEqual(res.data.days.length, 2)
  assert.strictEqual(res.data.days[0].kind, 'birthday')
  assert.strictEqual(res.data.days[0].days, 0)
  assert.strictEqual(res.data.days[0].date, chinaDate(0).slice(5))
  assert.strictEqual(res.data.days[1].kind, 'anniversary')
  assert.strictEqual(res.data.days[1].days, 1)
  assert.strictEqual(res.data.days[1].date, chinaDate(1).slice(5))
  res = await call('getMySpecialDays', {}, 'admin-openid')
  assert.strictEqual(res.ok, true)
  assert.strictEqual(res.data.days.length, 0)

  // 自定义窗口：周饭表需要看满 7 天
  const weekBirthday = `2000-${chinaDate(6).slice(5)}`
  res = await call(
    'saveMyProfile',
    { birthday: weekBirthday, anniversary: specialAnniversary },
    'girl-openid'
  )
  assert.strictEqual(res.ok, true)
  res = await call('getMySpecialDays', {}, 'girl-openid')
  assert.strictEqual(res.ok, true)
  assert.strictEqual(
    res.data.days.some(day => day.days === 6),
    false,
    '默认窗口不含第 6 天'
  )
  res = await call('getMySpecialDays', { windowDays: 7 }, 'girl-openid')
  assert.strictEqual(res.ok, true)
  assert.strictEqual(
    res.data.days.some(day => day.days === 6),
    true,
    '7 天窗口应含第 6 天'
  )
  res = await call(
    'saveMyProfile',
    { birthday: specialBirthday, anniversary: specialAnniversary },
    'girl-openid'
  )
  assert.strictEqual(res.ok, true)

  // 未来日期不能作为生日/纪念日，也不能清掉已有值
  res = await call(
    'saveMyProfile',
    { anniversary: chinaDate(1) },
    'girl-openid'
  )
  assert.strictEqual(res.ok, false)
  res = await call('getMyProfile', {}, 'girl-openid')
  assert.strictEqual(res.data.anniversary, specialAnniversary)

  // 窗口是今天起 30 个日历日（0-29 天）
  await call(
    'saveMyProfile',
    {
      birthday: specialBirthday29,
      anniversary: specialAnniversary30
    },
    'girl-openid'
  )
  res = await call('getSpecialDays', {}, 'admin-openid')
  assert.strictEqual(res.data.days.length, 1)
  assert.strictEqual(res.data.days[0].kind, 'birthday')
  assert.strictEqual(res.data.days[0].days, 29)
  // 只带日期保存时，原有口味与地址不能丢
  res = await call('getMyProfile', {}, 'girl-openid')
  assert.deepStrictEqual(res.data.dislikes, ['香菜'])
  assert.deepStrictEqual(res.data.tastes, ['微辣'])
  assert.strictEqual(res.data.address, '家里')

  // 收藏云同步：按条合并、墓碑删除、版本冲突、用户隔离
  res = await call('getFavorites', {}, 'girl-openid')
  assert.strictEqual(res.ok, true)
  assert.deepStrictEqual(res.data.ids, [])
  assert.strictEqual(Number(res.data.updatedAt), 0)
  res = await call(
    'saveFavorites',
    {
      ids: ['d01', 'd02', 'd01', 123, ''],
      times: { d01: 111, d02: -5 },
      baseUpdatedAt: 0
    },
    'girl-openid'
  )
  assert.strictEqual(res.ok, true)
  assert.deepStrictEqual(res.data.ids.slice().sort(), ['123', 'd01', 'd02'])
  assert.strictEqual(res.data.times.d01, 111)
  assert.ok(Number(res.data.updatedAt) > 0)
  const firstFavUpdated = Number(res.data.updatedAt)
  res = await call('getFavorites', {}, 'girl-openid')
  assert.deepStrictEqual(res.data.ids.slice().sort(), ['123', 'd01', 'd02'])
  res = await call('getFavorites', {}, 'stranger-openid')
  assert.deepStrictEqual(res.data.ids, [])
  const favRemovedAt = Date.now() + 1000
  res = await call(
    'saveFavorites',
    {
      ids: ['d02'],
      times: { d02: 222 },
      removed: { d01: favRemovedAt, '123': favRemovedAt },
      baseUpdatedAt: firstFavUpdated
    },
    'girl-openid'
  )
  assert.deepStrictEqual(res.data.ids, ['d02'])
  assert.strictEqual(res.data.times.d02, 222)
  const secondFavUpdated = Number(res.data.updatedAt)
  // 旧版本客户端用过期版本号推送：返回冲突与云端现状，不覆盖
  res = await call(
    'saveFavorites',
    { ids: ['d03'], times: { d03: 5 }, baseUpdatedAt: firstFavUpdated },
    'girl-openid'
  )
  assert.strictEqual(res.data.conflict, true)
  assert.deepStrictEqual(res.data.ids, ['d02'])
  res = await call('getFavorites', {}, 'girl-openid')
  assert.deepStrictEqual(res.data.ids, ['d02'])
  assert.strictEqual(res.data.times.d02, 222)
  assert.strictEqual(Number(res.data.updatedAt), secondFavUpdated)

  // 吃过记录云同步：清洗、墓碑删除、版本冲突、用户隔离
  res = await call('getEaten', {}, 'girl-openid')
  assert.strictEqual(res.ok, true)
  assert.deepStrictEqual(res.data.map, {})
  assert.strictEqual(Number(res.data.updatedAt), 0)
  const futureEatenAt = Date.now() + 2 * 24 * 60 * 60 * 1000
  res = await call(
    'saveEaten',
    {
      map: { d01: 111, d02: -1, '': 5, d03: futureEatenAt, d04: 'abc' },
      baseUpdatedAt: 0
    },
    'girl-openid'
  )
  assert.strictEqual(res.ok, true)
  assert.deepStrictEqual(res.data.map, { d01: 111, d03: futureEatenAt })
  assert.ok(Number(res.data.updatedAt) > 0)
  const firstEatenUpdated = Number(res.data.updatedAt)
  res = await call(
    'saveEaten',
    {
      map: { d01: 111, d03: futureEatenAt },
      removed: { d01: Date.now() + 1000 },
      baseUpdatedAt: firstEatenUpdated
    },
    'girl-openid'
  )
  assert.deepStrictEqual(res.data.map, { d03: futureEatenAt })
  res = await call(
    'saveEaten',
    { map: { d05: 5 }, baseUpdatedAt: firstEatenUpdated },
    'girl-openid'
  )
  assert.strictEqual(res.data.conflict, true)
  assert.deepStrictEqual(res.data.map, { d03: futureEatenAt })
  // 未来餐期的记录：取消墓碑精确到「菜品 + 餐期」
  res = await call('getEaten', {}, 'girl-openid')
  const eatenBase = Number(res.data.updatedAt)
  const futureDishAt = Date.now() + 3 * 24 * 60 * 60 * 1000
  const futureDishOp = Date.now()
  res = await call(
    'saveEaten',
    {
      map: { d07: futureDishAt },
      ops: { d07: futureDishOp },
      removed: {},
      baseUpdatedAt: eatenBase
    },
    'girl-openid'
  )
  assert.deepStrictEqual(res.data.map, {
    d03: futureEatenAt,
    d07: futureDishAt
  })
  const afterFuture = Number(res.data.updatedAt)
  res = await call(
    'saveEaten',
    {
      map: { d07: futureDishAt },
      ops: { d07: futureDishOp },
      removed: { [`d07@${futureDishAt}`]: Date.now() + 5000 },
      baseUpdatedAt: afterFuture
    },
    'girl-openid'
  )
  assert.deepStrictEqual(res.data.map, { d03: futureEatenAt })
  // 取消未来餐期不能误删同菜其他餐期的真实记录
  const todayDishAt = Date.now()
  const todayDishOp = Date.now()
  const afterCancel = Number(res.data.updatedAt)
  res = await call(
    'saveEaten',
    {
      map: { d07: todayDishAt },
      ops: { d07: todayDishOp },
      removed: { [`d07@${futureDishAt}`]: Date.now() + 5000 },
      baseUpdatedAt: afterCancel
    },
    'girl-openid'
  )
  assert.deepStrictEqual(res.data.map, {
    d03: futureEatenAt,
    d07: todayDishAt
  })
  const afterToday = Number(res.data.updatedAt)
  res = await call(
    'saveEaten',
    {
      map: { d07: todayDishAt },
      ops: { d07: todayDishOp },
      removed: { [`d07@${todayDishAt}`]: Date.now() + 6000 },
      baseUpdatedAt: afterToday
    },
    'girl-openid'
  )
  assert.deepStrictEqual(res.data.map, { d03: futureEatenAt })
  // 旧数据没有 ops：未来餐期记录的操作时间视为最旧，取消同样生效
  const legacyAt = Date.now() + 4 * 24 * 60 * 60 * 1000
  const beforeLegacy = Number(res.data.updatedAt)
  res = await call(
    'saveEaten',
    { map: { d09: legacyAt }, baseUpdatedAt: beforeLegacy },
    'girl-openid'
  )
  assert.deepStrictEqual(res.data.map, {
    d03: futureEatenAt,
    d09: legacyAt
  })
  const afterLegacy = Number(res.data.updatedAt)
  res = await call(
    'saveEaten',
    {
      map: { d09: legacyAt },
      removed: { [`d09@${legacyAt}`]: Date.now() + 1000 },
      baseUpdatedAt: afterLegacy
    },
    'girl-openid'
  )
  assert.deepStrictEqual(res.data.map, { d03: futureEatenAt })
  res = await call('getEaten', {}, 'girl-openid')
  assert.deepStrictEqual(res.data.map, { d03: futureEatenAt })
  res = await call('getEaten', {}, 'stranger-openid')
  assert.deepStrictEqual(res.data.map, {})

  // 旧数据没有 ops（操作时间视为 0）：合并时较大餐期不能被较小餐期覆盖
  res = await call('getEaten', {}, 'legacy-sync-openid')
  assert.strictEqual(Number(res.data.updatedAt), 0)
  const legacyLaterAt = Date.now()
  const legacyEarlierAt = legacyLaterAt - 1000
  res = await call(
    'saveEaten',
    { map: { d21: legacyLaterAt }, baseUpdatedAt: 0 },
    'legacy-sync-openid'
  )
  assert.strictEqual(res.data.map.d21, legacyLaterAt)
  res = await call(
    'saveEaten',
    {
      map: { d21: legacyEarlierAt },
      baseUpdatedAt: Number(res.data.updatedAt)
    },
    'legacy-sync-openid'
  )
  assert.strictEqual(res.data.map.d21, legacyLaterAt)
  // ops 相同（非 0）时同样按较大的餐期保留
  res = await call(
    'saveEaten',
    {
      map: { d22: legacyLaterAt },
      ops: { d22: 500 },
      baseUpdatedAt: Number(res.data.updatedAt)
    },
    'legacy-sync-openid'
  )
  assert.strictEqual(res.data.map.d22, legacyLaterAt)
  res = await call(
    'saveEaten',
    {
      map: { d22: legacyEarlierAt },
      ops: { d22: 500 },
      baseUpdatedAt: Number(res.data.updatedAt)
    },
    'legacy-sync-openid'
  )
  assert.strictEqual(res.data.map.d22, legacyLaterAt)

  // 收藏合并超过 300 条上限：保留最近收藏的，读回结果一致
  const capIds = []
  const capTimes = {}
  for (let i = 1; i <= 300; i++) {
    const id = `cap-${String(i).padStart(3, '0')}`
    capIds.push(id)
    capTimes[id] = 1000 + i
  }
  res = await call(
    'saveFavorites',
    { ids: capIds, times: capTimes, baseUpdatedAt: 0 },
    'fav-cap-openid'
  )
  assert.strictEqual(res.data.ids.length, 300)
  const capExtraIds = []
  const capExtraTimes = {}
  for (let i = 1; i <= 5; i++) {
    const id = `new-${i}`
    capExtraIds.push(id)
    capExtraTimes[id] = 10000 + i
  }
  res = await call(
    'saveFavorites',
    {
      ids: capExtraIds,
      times: capExtraTimes,
      removed: {},
      baseUpdatedAt: Number(res.data.updatedAt)
    },
    'fav-cap-openid'
  )
  assert.strictEqual(res.data.ids.length, 300)
  assert.ok(res.data.ids.indexOf('new-1') > -1)
  assert.ok(res.data.ids.indexOf('cap-006') > -1)
  assert.ok(res.data.ids.indexOf('cap-001') === -1)
  res = await call('getFavorites', {}, 'fav-cap-openid')
  assert.strictEqual(res.data.ids.length, 300)
  assert.ok(res.data.ids.indexOf('new-5') > -1)
  assert.ok(res.data.ids.indexOf('cap-001') === -1)

  // 旧客户端不带日期字段：不能清空已保存的日期
  res = await call(
    'saveMyProfile',
    { dislikes: ['香菜'], tastes: ['微辣'], address: '家里' },
    'girl-openid'
  )
  assert.strictEqual(res.data.birthday, specialBirthday29)
  assert.strictEqual(res.data.anniversary, specialAnniversary30)

  // 显式空字符串可以清除
  res = await call(
    'saveMyProfile',
    {
      dislikes: ['香菜'],
      tastes: ['微辣'],
      address: '家里',
      birthday: '',
      anniversary: ''
    },
    'girl-openid'
  )
  assert.strictEqual(res.data.birthday, '')
  assert.strictEqual(res.data.anniversary, '')
  res = await call('getSpecialDays', {}, 'admin-openid')
  assert.strictEqual(res.data.days.length, 0)

  // 闰日：2000-02-29 合法，2001-02-29 不合法
  res = await call(
    'saveMyProfile',
    { birthday: '2000-02-29' },
    'girl-openid'
  )
  assert.strictEqual(res.ok, true)

  // 非法日期拒绝保存，不会静默清掉原值
  res = await call(
    'saveMyProfile',
    { birthday: '2026-02-30' },
    'girl-openid'
  )
  assert.strictEqual(res.ok, false)
  res = await call('getMyProfile', {}, 'girl-openid')
  assert.strictEqual(res.data.birthday, '2000-02-29')

  res = await call(
    'saveMyProfile',
    { birthday: '2001-02-29' },
    'girl-openid'
  )
  assert.strictEqual(res.ok, false)
  res = await call('getMyProfile', {}, 'girl-openid')
  assert.strictEqual(res.data.birthday, '2000-02-29')

  // 顾客首页只显示今天起 4 个日历日（0-3），第 4 天不提醒
  await call(
    'saveMyProfile',
    {
      birthday: `2000-${chinaDate(3).slice(5)}`,
      anniversary: `2000-${chinaDate(4).slice(5)}`
    },
    'girl-openid'
  )
  res = await call('getMySpecialDays', {}, 'girl-openid')
  assert.strictEqual(res.data.windowDays, 4)
  assert.strictEqual(res.data.days.length, 1)
  assert.strictEqual(res.data.days[0].kind, 'birthday')
  assert.strictEqual(res.data.days[0].days, 3)
  await call(
    'saveMyProfile',
    { birthday: '', anniversary: '' },
    'girl-openid'
  )

  res = await call('getMyProfile', {}, 'admin-openid')
  assert.deepStrictEqual(res.data.dislikes, [])

  // 顾客可读的厨房忙闲（只返回数量）
  res = await call('getKitchenStatus', {}, 'girl-openid')
  assert.strictEqual(res.ok, true)
  assert.strictEqual(typeof res.data.active, 'number')
  assert.strictEqual(res.data.busy, res.data.active > 0)
  assert.strictEqual(res.data.orders, undefined)

  // 今日看板
  res = await call('getStats', {}, 'admin-openid')
  assert.strictEqual(res.ok, true)
  assert.ok(res.data.orderCount >= 1)
  assert.ok(res.data.revenue >= 40)
  assert.ok(res.data.completed >= 1)
  assert.ok(res.data.ratedCount >= 1)
  assert.ok(res.data.goodRatings >= 1)
  assert.ok(res.data.avgRating > 0)

  res = await call('getStats', {}, 'girl-openid')
  assert.strictEqual(res.ok, false)

  // 经营月报：管理员专属，30 天明细与菜品排行
  const d01ForCost = await call('getDish', { id: 'd01' }, 'admin-openid')
  res = await call(
    'saveDish',
    {
      ...d01ForCost.data,
      cost: 6,
      priceBase: Number(d01ForCost.data.price)
    },
    'admin-openid'
  )
  assert.strictEqual(res.ok, true)
  assert.strictEqual(res.data.cost, 6)
  res = await call('getDishes', {}, 'girl-openid')
  const publicDish = res.data.find(dish => dish.id === 'd01')
  assert.ok(publicDish && publicDish.cost === undefined)
  res = await call('getDish', { id: 'd01' }, 'girl-openid')
  assert.strictEqual(res.data.cost, undefined)
  res = await call('getDish', { id: 'd01' }, 'admin-openid')
  assert.strictEqual(res.data.cost, 6)
  const costOrder = await call(
    'createOrder',
    {
      items: [{ dishId: 'd01', qty: 1, specs: [], note: '' }],
      meal: 'lunch',
      expectedTime: '12:00',
      mode: '在家吃',
      note: ''
    },
    'girl-openid'
  )
  assert.strictEqual(costOrder.ok, true)
  assert.strictEqual(costOrder.data.items[0].cost, undefined)
  res = await call('getOrder', { id: costOrder.data.id }, 'girl-openid')
  assert.strictEqual(res.data.items[0].cost, undefined)
  res = await call('getOrders', {}, 'girl-openid')
  assert.ok(
    res.data.every(order =>
      (order.items || []).every(item => item.cost === undefined)
    )
  )
  // 下单后改成本：月报仍按下单时的 6 元快照计算
  res = await call(
    'saveDish',
    {
      ...d01ForCost.data,
      cost: 1,
      priceBase: Number(d01ForCost.data.price)
    },
    'admin-openid'
  )
  assert.strictEqual(res.ok, true)
  res = await call('getKitchenReport', {}, 'girl-openid')
  assert.strictEqual(res.ok, false)
  res = await call('getKitchenReport', {}, 'admin-openid')
  assert.strictEqual(res.ok, true)
  assert.strictEqual(res.data.days, 30)
  assert.strictEqual(res.data.daily.length, 30)
  assert.strictEqual(res.data.endDate, chinaDate(0))
  assert.ok(res.data.totalOrders >= 1)
  assert.ok(res.data.revenue >= 40)
  assert.ok(res.data.monthRevenue > 0)
  assert.ok(res.data.monthOrders >= 1)
  assert.ok(res.data.previousMonth)
  assert.strictEqual(typeof res.data.previousMonth.revenue, 'number')
  assert.strictEqual(typeof res.data.previousMonth.orders, 'number')
  assert.ok(
    /^\d{4}-\d{2}-\d{2}$/.test(res.data.previousMonth.startDate) &&
      /^\d{4}-\d{2}-\d{2}$/.test(res.data.previousMonth.endDate)
  )
  assert.ok(res.data.topDishes.length >= 1)
  assert.ok(res.data.topDishes[0].qty >= 1)
  const report30 = res
  res = await call('getKitchenReport', { days: 7 }, 'admin-openid')
  assert.strictEqual(res.ok, true)
  assert.strictEqual(res.data.days, 7)
  assert.strictEqual(res.data.daily.length, 7)
  assert.strictEqual(res.data.startDate, chinaDate(-6))
  assert.strictEqual(res.data.endDate, chinaDate(0))
  assert.strictEqual(
    res.data.monthRevenue,
    report30.data.monthRevenue
  )
  res = report30
  assert.strictEqual(res.data.minRatedOrders, 2)
  assert.deepStrictEqual(res.data.topRatedDishes, [])
  assert.strictEqual(typeof res.data.repliedRatings, 'number')
  assert.ok(
    res.data.replyRate ===
      Math.round(
        (res.data.repliedRatings / Math.max(1, res.data.ratedCount)) * 100
      )
  )
  const d01Top = res.data.topDishes.find(
    item => item.name === '番茄牛腩饭'
  )
  assert.ok(d01Top && d01Top.qty >= 2)
  // 只有带 6 元快照的这一单计入；早先 0 成本快照的订单不回填
  assert.strictEqual(res.data.costStats.qty, 1)
  assert.strictEqual(res.data.costStats.revenue, 18)
  assert.strictEqual(res.data.costStats.cost, 6)
  assert.strictEqual(res.data.costStats.profit, 12)
  assert.strictEqual(res.data.costStats.margin, 67)
  const d01Row = res.data.dishRows.find(
    item => item.name === '番茄牛腩饭'
  )
  assert.ok(d01Row && d01Row.qty >= 2)
  // 旧订单没有成本快照且部分菜品缺成本时，单菜成本留空，不给出误导毛利
  assert.strictEqual(d01Row.cost, null)
  // 上月同期：构造一笔上月 1 日的订单，确认区间与金额真的被统计
  const smokeChina = new Date(Date.now() + 8 * 60 * 60 * 1000)
  const previousMonthTs =
    Date.UTC(
      smokeChina.getUTCFullYear(),
      smokeChina.getUTCMonth() - 1,
      1,
      12
    ) -
    8 * 60 * 60 * 1000
  ensure('orders').set('prev-month-smoke', {
    _id: 'prev-month-smoke',
    amount: 77,
    status: 'completed',
    createdAt: previousMonthTs,
    meal: 'dinner',
    items: [{ dishId: 'd01', name: '上月测试菜', price: 77, qty: 1 }]
  })
  res = await call('getKitchenReport', {}, 'admin-openid')
  assert.strictEqual(res.data.previousMonth.revenue, 77)
  assert.strictEqual(res.data.previousMonth.orders, 1)
  // 本月订单再多也不能把上月同期挤出 limit(1000) 的结果集
  const floodOrderIds = []
  for (let i = 0; i < 1000; i++) {
    const id = 'flood-order-' + i
    floodOrderIds.push(id)
    ensure('orders').set(id, {
      _id: id,
      amount: 1,
      status: 'cancelled',
      createdAt: Date.now() - i,
      meal: 'lunch',
      items: []
    })
  }
  ensure('orders').set('prev-month-smoke-late', {
    _id: 'prev-month-smoke-late',
    amount: 66,
    status: 'completed',
    createdAt: previousMonthTs,
    meal: 'dinner',
    items: [{ dishId: 'd01', name: '上月测试菜', price: 66, qty: 1 }]
  })
  res = await call('getKitchenReport', {}, 'admin-openid')
  assert.strictEqual(res.data.previousMonth.revenue, 143)
  assert.strictEqual(res.data.previousMonth.orders, 2)
  floodOrderIds.forEach(id => ensure('orders').delete(id))
  ensure('orders').delete('prev-month-smoke-late')
  ensure('orders').delete('prev-month-smoke')
  await call('cancelOrder', { id: costOrder.data.id }, 'girl-openid')
  await call(
    'saveDish',
    {
      ...d01ForCost.data,
      cost: 0,
      priceBase: Number(d01ForCost.data.price)
    },
    'admin-openid'
  )
  const slowDishPayload = {
    name: '!慢销测试菜',
    desc: '滞销榜测试',
    price: 12,
    categoryId: 'staple',
    tags: [],
    spicyLevels: [],
    addons: [],
    color: '#FFD23F',
    meals: ['lunch'],
    status: 'on',
    isRecommended: false
  }
  const slowDishRes = await call(
    'saveDish',
    slowDishPayload,
    'admin-openid'
  )
  assert.strictEqual(slowDishRes.ok, true)
  res = await call('getKitchenReport', {}, 'admin-openid')
  assert.ok(
    res.data.slowDishes.some(
      item => item.name === '!慢销测试菜' && item.qty === 0
    )
  )
  const slowFixture = res.data.slowDishes.find(
    item => item.name === '!慢销测试菜'
  )
  assert.ok(slowFixture.id)
  assert.strictEqual(slowFixture.status, 'on')
  await call(
    'deleteDish',
    { id: slowDishRes.data.id },
    'admin-openid'
  )
  const topName = res.data.topDishes[0].name
  assert.ok(res.data.ratedCount >= 1)
  assert.ok(res.data.avgRating > 0)
  // 好评菜品榜：每单每菜只计一次、同名合并、至少 2 次评价、忽略无效/取消
  const fixtureNow = Date.now()
  const fixtureOrder = (id, rating, items, status) => ({
    _id: id,
    _openid: 'girl-openid',
    no: id,
    items,
    amount: 18,
    meal: 'lunch',
    expectedTime: '12:00',
    mode: '在家吃',
    note: '',
    status: status || 'completed',
    rating,
    createdAt: fixtureNow - 2 * 24 * 60 * 60 * 1000,
    timeline: []
  })
  const fixtures = [
    fixtureOrder('fixture-d01', 3, [
      { dishId: 'd01', name: '番茄牛腩饭', price: 18, qty: 1, specs: ['微辣'] },
      { dishId: 'd01', name: '番茄牛腩饭', price: 18, qty: 1, specs: [] }
    ]),
    fixtureOrder('fixture-dup-a', 3, [
      { dishId: 'fixture-a', name: '同名菜', price: 10, qty: 1, specs: [] }
    ]),
    fixtureOrder('fixture-dup-b', 2, [
      { dishId: 'fixture-b', name: '同名菜', price: 10, qty: 1, specs: [] }
    ]),
    fixtureOrder('fixture-invalid', 4, [
      { dishId: 'd01', name: '番茄牛腩饭', price: 18, qty: 1, specs: [] }
    ]),
    fixtureOrder('fixture-cancelled', 3, [
      { dishId: 'd01', name: '番茄牛腩饭', price: 18, qty: 1, specs: [] }
    ], 'cancelled')
  ]
  fixtures.forEach(order => ensure('orders').set(order._id, order))
  res = await call('getKitchenReport', {}, 'admin-openid')
  assert.strictEqual(res.ok, true)
  assert.strictEqual(res.data.topRatedDishes.length, 2)
  assert.deepStrictEqual(res.data.topRatedDishes[0], {
    name: '番茄牛腩饭',
    avgRating: 3,
    ratedCount: 2
  })
  assert.deepStrictEqual(res.data.topRatedDishes[1], {
    name: '同名菜',
    avgRating: 2.5,
    ratedCount: 2
  })
  res.data.topRatedDishes.forEach(item => {
    assert.deepStrictEqual(Object.keys(item).sort(), [
      'avgRating',
      'name',
      'ratedCount'
    ])
  })
  fixtures.forEach(order => ensure('orders').delete(order._id))

  assert.ok(Array.isArray(res.data.topTags))
  assert.ok(res.data.topTags.length <= 5)
  assert.strictEqual(res.data.mealStats.length, 3)
  assert.strictEqual(
    res.data.mealStats.reduce((sum, item) => sum + item.count, 0),
    res.data.totalOrders
  )
  assert.strictEqual(
    Number(
      res.data.mealStats
        .reduce((sum, item) => sum + item.revenue, 0)
        .toFixed(2)
    ),
    res.data.revenue
  )

  // 月报订单导出：按北京时间自然日区间分页取全部订单，不被最近 100 单上限截断
  res = await call(
    'getOrdersInRange',
    { startDate: chinaDate(0), endDate: chinaDate(0) },
    'girl-openid'
  )
  assert.strictEqual(res.ok, false)
  res = await call(
    'getOrdersInRange',
    { startDate: '2026-02-31', endDate: '2026-03-01' },
    'admin-openid'
  )
  assert.strictEqual(res.ok, false)
  res = await call(
    'getOrdersInRange',
    { startDate: chinaDate(-1), endDate: chinaDate(-2) },
    'admin-openid'
  )
  assert.strictEqual(res.ok, false)
  res = await call(
    'getOrdersInRange',
    { startDate: chinaDate(-2), endDate: chinaDate(-1) },
    'admin-openid'
  )
  assert.strictEqual(res.ok, true)
  assert.deepStrictEqual(res.data, [])
  const rangeDayMs = 24 * 60 * 60 * 1000
  const chinaTodayStart =
    Math.floor((Date.now() + 8 * 60 * 60 * 1000) / rangeDayMs) * rangeDayMs -
    8 * 60 * 60 * 1000
  const rangeStartTs = chinaTodayStart - 2 * rangeDayMs
  const rangeIds = []
  for (let i = 0; i < 130; i++) {
    const id = 'range-order-' + i
    rangeIds.push(id)
    ensure('orders').set(id, {
      _id: id,
      _openid: 'girl-openid',
      no: id,
      amount: 1,
      status: i % 10 === 0 ? 'cancelled' : 'completed',
      createdAt: rangeStartTs + i * 1000,
      meal: 'lunch',
      items: [{ dishId: 'd01', name: '区间测试菜', price: 1, qty: 1 }]
    })
  }
  ensure('orders').set('range-outside-before', {
    _id: 'range-outside-before',
    amount: 5,
    status: 'completed',
    createdAt: rangeStartTs - 1000,
    meal: 'lunch',
    items: []
  })
  ensure('orders').set('range-outside-after', {
    _id: 'range-outside-after',
    amount: 5,
    status: 'completed',
    createdAt: chinaTodayStart + 1000,
    meal: 'lunch',
    items: []
  })
  res = await call(
    'getOrdersInRange',
    { startDate: chinaDate(-2), endDate: chinaDate(-1) },
    'admin-openid'
  )
  assert.strictEqual(res.ok, true)
  assert.strictEqual(res.data.length, 130)
  assert.ok(res.data.every(order => rangeIds.indexOf(order.id) > -1))
  assert.strictEqual(res.data[0].id, 'range-order-129')
  assert.strictEqual(res.data[res.data.length - 1].id, 'range-order-0')
  for (let i = 1; i < res.data.length; i++) {
    assert.ok(
      Number(res.data[i - 1].createdAt) >= Number(res.data[i].createdAt)
    )
  }
  rangeIds.forEach(id => ensure('orders').delete(id))
  ensure('orders').delete('range-outside-before')
  ensure('orders').delete('range-outside-after')

  // 单品近 30 天销量
  res = await call('getDishSales', { name: topName }, 'girl-openid')
  assert.strictEqual(res.ok, false)
  res = await call('getDishSales', { name: topName }, 'admin-openid')
  assert.strictEqual(res.ok, true)
  assert.strictEqual(res.data.name, topName)
  assert.ok(res.data.qty >= 1)
  assert.ok(res.data.orders >= 1)
  assert.strictEqual(res.data.daily.length, 7)
  assert.ok(
    res.data.daily.reduce((sum, day) => sum + day.qty, 0) >= 1
  )
  res = await call('getDishSales', { name: '不存在的菜' }, 'admin-openid')
  assert.strictEqual(res.data.qty, 0)

  // 爱心券
  res = await call(
    'createCoupon',
    { title: '洗碗券', note: '测试' },
    'girl-openid'
  )
  assert.strictEqual(res.ok, false)

  res = await call(
    'createCoupon',
    { title: '洗碗券', note: '测试' },
    'admin-openid'
  )
  assert.strictEqual(res.ok, true)
  const couponId = res.data.id
  assert.strictEqual(res.data.owner, '')

  res = await call('getCoupons', {}, 'girl-openid')
  assert.ok(
    res.data.some(coupon => coupon.id === couponId && !coupon.owner)
  )

  res = await call('claimCoupon', { id: couponId }, 'girl-openid')
  assert.strictEqual(res.ok, true)
  assert.strictEqual(res.data.owner, 'girl-openid')
  assert.ok(Number(res.data.claimedAt) > 0)

  // 已被领走的券别人不能再领
  res = await call('claimCoupon', { id: couponId }, 'stranger-openid')
  assert.strictEqual(res.ok, false)

  res = await call('useCoupon', { id: couponId }, 'girl-openid')
  assert.strictEqual(res.ok, true)
  assert.strictEqual(res.data.status, 'used')

  res = await call('useCoupon', { id: couponId }, 'girl-openid')
  assert.strictEqual(res.ok, false)

  res = await call('deleteCoupon', { id: couponId }, 'girl-openid')
  assert.strictEqual(res.ok, false)

  res = await call('deleteCoupon', { id: couponId }, 'admin-openid')
  assert.strictEqual(res.ok, true)

  // 首页提醒：只统计自己 3 天内到期的未使用券
  res = await call(
    'createCoupon',
    { title: '快过期测试券', note: '', expiresInDays: 1 },
    'admin-openid'
  )
  assert.strictEqual(res.ok, true)
  const soonId = res.data.id
  res = await call('claimCoupon', { id: soonId }, 'girl-openid')
  assert.strictEqual(res.ok, true)
  res = await call('getMyExpiringCoupons', {}, 'girl-openid')
  assert.strictEqual(res.ok, true)
  assert.ok(res.data.count >= 1)
  res = await call('getMyExpiringCoupons', {}, 'admin-openid')
  assert.strictEqual(res.ok, true)
  assert.strictEqual(res.data.count, 0)
  await call('deleteCoupon', { id: soonId }, 'admin-openid')

  // 退回券池：只能退自己的未使用券，退回后可被别人领取
  res = await call(
    'createCoupon',
    { title: '退回测试券', note: '' },
    'admin-openid'
  )
  const releaseId = res.data.id
  await call('claimCoupon', { id: releaseId }, 'girl-openid')
  res = await call('releaseCoupon', { id: releaseId }, 'stranger-openid')
  assert.strictEqual(res.ok, false)
  res = await call('releaseCoupon', { id: releaseId }, 'girl-openid')
  assert.strictEqual(res.ok, true)
  assert.strictEqual(res.data.owner, '')
  res = await call('claimCoupon', { id: releaseId }, 'stranger-openid')
  assert.strictEqual(res.ok, true)
  await call('deleteCoupon', { id: releaseId }, 'admin-openid')

  // 过期券不能领取，也不能使用
  res = await call(
    'createCoupon',
    { title: '过期券', note: '', expiresInDays: 1 },
    'admin-openid'
  )
  assert.strictEqual(res.ok, true)
  assert.ok(Number(res.data.expiresAt) > Date.now())
  const expiredId = res.data.id
  const expiredDoc = ensure('coupons').get(expiredId)
  expiredDoc.expiresAt = Date.now() - 1000
  res = await call('claimCoupon', { id: expiredId }, 'expired-openid')
  assert.strictEqual(res.ok, false)
  assert.ok(String(res.error).indexOf('过期') > -1)
  expiredDoc.owner = 'expired-openid'
  res = await call('useCoupon', { id: expiredId }, 'expired-openid')
  assert.strictEqual(res.ok, false)
  assert.ok(String(res.error).indexOf('过期') > -1)
  await call('deleteCoupon', { id: expiredId }, 'admin-openid')

  // 未使用的券最多同时持有 5 张
  const hoardedIds = []
  for (let i = 0; i < 6; i++) {
    res = await call(
      'createCoupon',
      { title: `限领测试券${i}`, note: '' },
      'admin-openid'
    )
    hoardedIds.push(res.data.id)
    res = await call('claimCoupon', { id: res.data.id }, 'hopper-openid')
    if (i < 5) {
      assert.strictEqual(res.ok, true)
    } else {
      assert.strictEqual(res.ok, false)
      assert.ok(String(res.error).indexOf('还没用完') > -1)
    }
  }
  for (const id of hoardedIds) {
    await call('deleteCoupon', { id }, 'admin-openid')
  }

  // 删除不存在的券报「券不存在」；其它读取错误不能被吞成「券不存在」
  res = await call('deleteCoupon', { id: 'no-such-coupon' }, 'admin-openid')
  assert.strictEqual(res.ok, false)
  assert.ok(String(res.error).indexOf('券不存在') > -1)
  res = await call(
    'createCoupon',
    { title: '删券容错测试', note: '' },
    'admin-openid'
  )
  const deleteFaultId = res.data.id
  beforeDocGet = () => {
    throw new Error('network timeout')
  }
  res = await call('deleteCoupon', { id: deleteFaultId }, 'admin-openid')
  assert.strictEqual(res.ok, false)
  assert.strictEqual(res.error, 'network timeout')
  res = await call('deleteCoupon', { id: deleteFaultId }, 'admin-openid')
  assert.strictEqual(res.ok, true)

  // 领/用/退一张不存在的券统一报「券不存在」，不暴露数据库原始错误
  for (const action of ['claimCoupon', 'useCoupon', 'releaseCoupon']) {
    res = await call(action, { id: 'no-such-coupon' }, 'nobody-openid')
    assert.strictEqual(res.ok, false)
    assert.ok(
      String(res.error).indexOf('券不存在') > -1,
      `${action} 缺券应报券不存在，实际：${res.error}`
    )
  }
  // 领/用/退遇瞬时读取失败原样上抛，不能被吞成「券不存在」
  res = await call(
    'createCoupon',
    { title: '券读取容错测试', note: '' },
    'admin-openid'
  )
  const couponFaultId = res.data.id
  for (const action of ['claimCoupon', 'useCoupon', 'releaseCoupon']) {
    beforeDocGet = () => {
      throw new Error('network timeout')
    }
    res = await call(action, { id: couponFaultId }, 'nobody-openid')
    assert.strictEqual(res.ok, false)
    assert.strictEqual(res.error, 'network timeout')
    assert.strictEqual(beforeDocGet, null)
  }
  // 不是自己的券不能直接「用掉」
  res = await call('claimCoupon', { id: couponFaultId }, 'girl-openid')
  assert.strictEqual(res.ok, true)
  res = await call('useCoupon', { id: couponFaultId }, 'stranger-openid')
  assert.strictEqual(res.ok, false)
  assert.ok(String(res.error).indexOf('不是你的') > -1)
  await call('deleteCoupon', { id: couponFaultId }, 'admin-openid')

  // 自己的券（含已用历史）不会被较新的券池挤出列表：22 张自己的 + 30 张券池仍保留全部自己的券
  const keptIds = []
  for (let i = 0; i < 22; i++) {
    res = await call(
      'createCoupon',
      { title: `我的历史券${i}`, note: '' },
      'admin-openid'
    )
    const id = res.data.id
    keptIds.push(id)
    res = await call('claimCoupon', { id }, 'keeper-openid')
    assert.strictEqual(res.ok, true)
    res = await call('useCoupon', { id }, 'keeper-openid')
    assert.strictEqual(res.ok, true)
  }
  await new Promise(resolve => setTimeout(resolve, 5))
  const poolIds = []
  for (let i = 0; i < 30; i++) {
    res = await call(
      'createCoupon',
      { title: `券池测试券${i}`, note: '' },
      'admin-openid'
    )
    poolIds.push(res.data.id)
  }
  res = await call('getCoupons', {}, 'keeper-openid')
  assert.strictEqual(res.ok, true)
  assert.strictEqual(res.data.length, 50)
  const keeperListIds = res.data.map(coupon => coupon.id)
  keptIds.forEach(id => {
    assert.ok(
      keeperListIds.indexOf(id) > -1,
      '自己的券不应被券池挤掉'
    )
  })
  assert.strictEqual(
    keeperListIds.filter(id => poolIds.indexOf(id) > -1).length,
    28
  )
  for (const id of keptIds.concat(poolIds)) {
    await call('deleteCoupon', { id }, 'admin-openid')
  }

  // 库存变动日志：下单扣减、取消回补、手动调整
  const stockDish = await call(
    'saveDish',
    {
      name: '库存测试菜',
      desc: '',
      price: 10,
      categoryId: 'staple',
      tags: [],
      spicyLevels: [],
      addons: [],
      color: '#FFD23F',
      meals: ['lunch'],
      status: 'on',
      stock: 5,
      isRecommended: false
    },
    'admin-openid'
  )
  assert.strictEqual(stockDish.ok, true)
  // 清掉今天午餐菜单，避免新测试菜不在菜单里被拦截
  await call(
    'deleteMenu',
    { date: chinaDate(0), meal: 'lunch' },
    'admin-openid'
  )
  const stockLogOrder = await call(
    'createOrder',
    {
      items: [{ dishId: stockDish.data.id, qty: 1, specs: [] }],
      meal: 'lunch',
      expectedTime: '12:00',
      mode: '在家吃'
    },
    'girl-openid'
  )
  assert.strictEqual(stockLogOrder.ok, true)
  let stockLogs = await call(
    'getStockLogs',
    { dishId: stockDish.data.id },
    'admin-openid'
  )
  assert.strictEqual(stockLogs.ok, true)
  assert.ok(
    stockLogs.data.some(log => log.source === 'order' && log.delta === -1)
  )
  await call('cancelOrder', { id: stockLogOrder.data.id }, 'girl-openid')
  stockLogs = await call(
    'getStockLogs',
    { dishId: stockDish.data.id },
    'admin-openid'
  )
  assert.ok(
    stockLogs.data.some(log => log.source === 'cancel' && log.delta === 1)
  )
  res = await call(
    'saveDish',
    {
      id: stockDish.data.id,
      name: '库存测试菜',
      desc: '',
      price: 10,
      categoryId: 'staple',
      tags: [],
      spicyLevels: [],
      addons: [],
      color: '#FFD23F',
      meals: ['lunch'],
      status: 'on',
      stock: 8,
      stockBase: 5,
      isRecommended: false
    },
    'admin-openid'
  )
  assert.strictEqual(res.ok, true)
  assert.strictEqual(res.data.stock, 8)
  stockLogs = await call(
    'getStockLogs',
    { dishId: stockDish.data.id },
    'admin-openid'
  )
  assert.ok(
    stockLogs.data.some(log => log.source === 'edit' && log.delta === 3)
  )
  res = await call(
    'getStockLogs',
    { dishId: stockDish.data.id },
    'girl-openid'
  )
  assert.strictEqual(res.ok, false)
  // 读取异常要上抛（不再吞成空数组），只有集合缺失才返回空；非法 limit 走默认值
  beforeQueryGet = () => {
    throw new Error('request:fail timeout')
  }
  res = await call(
    'getStockLogs',
    { dishId: stockDish.data.id },
    'admin-openid'
  )
  assert.strictEqual(res.ok, false)
  assert.ok(String(res.error).indexOf('timeout') > -1)
  beforeQueryGet = () => {
    throw new Error('DATABASE_COLLECTION_NOT_EXIST')
  }
  res = await call(
    'getStockLogs',
    { dishId: stockDish.data.id },
    'admin-openid'
  )
  assert.strictEqual(res.ok, true)
  assert.deepStrictEqual(res.data, [])
  beforeQueryGet = null
  res = await call(
    'getStockLogs',
    { dishId: stockDish.data.id, limit: 'abc' },
    'admin-openid'
  )
  assert.strictEqual(res.ok, true)
  await call('deleteDish', { id: stockDish.data.id }, 'admin-openid')

  // 厨房一键接单：管理员专属，只处理今天及逾期的待接单
  const batchOrder = await call(
    'createOrder',
    {
      items: [{ dishId: 'd02', qty: 1, specs: [] }],
      meal: 'lunch',
      expectedTime: '12:00',
      mode: '在家吃'
    },
    'girl-openid'
  )
  assert.strictEqual(batchOrder.ok, true)
  const futureOrder = await call(
    'createOrder',
    {
      items: [{ dishId: 'd02', qty: 1, specs: [] }],
      meal: 'lunch',
      expectedTime: '12:00',
      mode: '在家吃',
      scheduledDate: chinaDate(1)
    },
    'girl-openid'
  )
  assert.strictEqual(futureOrder.ok, true)
  // 未来预订单不能占掉「上次吃」「今天这单」的名额
  res = await call('getLastOrder', {}, 'girl-openid')
  assert.strictEqual(res.data.id, batchOrder.data.id)
  res = await call('getMyActiveOrder', {}, 'girl-openid')
  assert.strictEqual(res.data.id, batchOrder.data.id)
  res = await call('acceptPendingOrders', {}, 'girl-openid')
  assert.strictEqual(res.ok, false)
  res = await call('acceptPendingOrders', {}, 'admin-openid')
  assert.strictEqual(res.ok, true)
  assert.ok(res.data.done >= 1)
  assert.strictEqual(res.data.done, res.data.total)
  res = await call(
    'getOrder',
    { id: batchOrder.data.id },
    'admin-openid'
  )
  assert.strictEqual(res.data.status, 'accepted')
  assert.ok(
    (res.data.timeline || []).some(entry => entry.status === 'accepted')
  )
  res = await call(
    'getOrder',
    { id: futureOrder.data.id },
    'admin-openid'
  )
  assert.strictEqual(res.data.status, 'pending')

  // 备注只能在开火前改：已接单可以改，开火后条件更新失败
  res = await call(
    'updateOrderNote',
    { id: batchOrder.data.id, note: '开火前改一句' },
    'girl-openid'
  )
  assert.strictEqual(res.ok, true)
  res = await call(
    'updateOrderStatus',
    { id: batchOrder.data.id, status: 'cooking' },
    'admin-openid'
  )
  assert.strictEqual(res.ok, true)
  res = await call(
    'updateOrderNote',
    { id: batchOrder.data.id, note: '开火后改不了' },
    'girl-openid'
  )
  assert.strictEqual(res.ok, false)

  // 待接单改餐次/日期，接单后不能再改
  await call(
    'deleteMenu',
    { date: chinaDate(1), meal: 'lunch' },
    'admin-openid'
  )
  const slotOrder = await call(
    'createOrder',
    {
      items: [{ dishId: 'd02', qty: 1, specs: [] }],
      meal: 'lunch',
      expectedTime: '12:00',
      mode: '在家吃'
    },
    'girl-openid'
  )
  assert.strictEqual(slotOrder.ok, true)
  res = await call(
    'updateOrderSlot',
    {
      id: slotOrder.data.id,
      meal: 'lunch',
      scheduledDate: chinaDate(1)
    },
    'girl-openid'
  )
  assert.strictEqual(res.ok, true)
  assert.strictEqual(res.data.scheduledDate, chinaDate(1))
  res = await call(
    'updateOrderSlot',
    {
      id: slotOrder.data.id,
      meal: 'lunch',
      scheduledDate: chinaDate(1)
    },
    'stranger-openid'
  )
  assert.strictEqual(res.ok, false)
  res = await call(
    'updateOrderStatus',
    { id: slotOrder.data.id, status: 'accepted' },
    'admin-openid'
  )
  assert.strictEqual(res.ok, true)
  res = await call(
    'updateOrderSlot',
    {
      id: slotOrder.data.id,
      meal: 'lunch',
      scheduledDate: chinaDate(0)
    },
    'girl-openid'
  )
  assert.strictEqual(res.ok, false)

  // 改时间/取消/催单/评价/查看遇到不存在的订单，统一返回「订单不存在」
  res = await call(
    'updateOrderSlot',
    { id: 'no-such-order', meal: 'lunch', scheduledDate: chinaDate(1) },
    'girl-openid'
  )
  assert.strictEqual(res.ok, false)
  assert.ok(String(res.error).indexOf('订单不存在') > -1)
  res = await call('cancelOrder', { id: 'no-such-order' }, 'girl-openid')
  assert.strictEqual(res.ok, false)
  assert.ok(String(res.error).indexOf('订单不存在') > -1)
  res = await call('urgeOrder', { id: 'no-such-order' }, 'girl-openid')
  assert.strictEqual(res.ok, false)
  assert.ok(String(res.error).indexOf('订单不存在') > -1)
  res = await call(
    'rateOrder',
    { id: 'no-such-order', rating: 3 },
    'girl-openid'
  )
  assert.strictEqual(res.ok, false)
  assert.ok(String(res.error).indexOf('订单不存在') > -1)
  res = await call('getOrder', { id: 'no-such-order' }, 'girl-openid')
  assert.strictEqual(res.ok, false)
  assert.ok(String(res.error).indexOf('订单不存在') > -1)

  // 非法日历日期会被 JS Date 翻滚到次月（12 月 32 日 → 1 月 1 日）：
  // 把时钟固定在月末，让翻滚结果恰好落在 7 天窗口内，验证下单/改期都按真实日历拒绝
  const realDateNow = Date.now
  const monthEndNoon = Date.parse('2026-12-30T12:00:00+08:00')
  Date.now = () => monthEndNoon
  try {
    res = await call(
      'createOrder',
      {
        items: [{ dishId: 'd02', qty: 1, specs: [] }],
        meal: 'dinner',
        expectedTime: '18:00',
        mode: '在家吃',
        scheduledDate: '2026-12-32'
      },
      'girl-openid'
    )
    assert.strictEqual(res.ok, false)
    assert.ok(String(res.error).indexOf('只能预订今天到 7 天内的餐') > -1)
    res = await call(
      'createOrder',
      {
        items: [{ dishId: 'd02', qty: 1, specs: [] }],
        meal: 'dinner',
        expectedTime: '18:00',
        mode: '在家吃',
        scheduledDate: '2026-12-30'
      },
      'girl-openid'
    )
    assert.strictEqual(res.ok, true)
    const calendarOrderId = res.data.id
    res = await call(
      'updateOrderSlot',
      { id: calendarOrderId, meal: 'dinner', scheduledDate: '2026-12-32' },
      'girl-openid'
    )
    assert.strictEqual(res.ok, false)
    assert.ok(String(res.error).indexOf('日期不正确') > -1)
    res = await call(
      'updateOrderSlot',
      { id: calendarOrderId, meal: 'dinner', scheduledDate: '2027-01-01' },
      'girl-openid'
    )
    assert.strictEqual(res.ok, true)
    assert.strictEqual(res.data.scheduledDate, '2027-01-01')
    await call('cancelOrder', { id: calendarOrderId }, 'girl-openid')
  } finally {
    Date.now = realDateNow
  }

  // 改到另一天：期望时间保留；改到今天且所选时刻已过点：回退「尽快」
  // 用 00:00 构造「一定已过点」的期望时间，避免中午前跑 smoke 时 12:30 还没过点导致结果随钟点变化
  await call(
    'deleteMenu',
    { date: chinaDate(1), meal: 'lunch' },
    'admin-openid'
  )
  await call(
    'deleteMenu',
    { date: chinaDate(2), meal: 'lunch' },
    'admin-openid'
  )
  const keepTimeOrder = await call(
    'createOrder',
    {
      items: [{ dishId: 'd02', qty: 1, specs: [] }],
      meal: 'lunch',
      expectedTime: '00:00',
      mode: '在家吃',
      scheduledDate: chinaDate(1)
    },
    'girl-openid'
  )
  assert.strictEqual(keepTimeOrder.ok, true)
  res = await call(
    'updateOrderSlot',
    {
      id: keepTimeOrder.data.id,
      meal: 'lunch',
      scheduledDate: chinaDate(2)
    },
    'girl-openid'
  )
  assert.strictEqual(res.ok, true)
  assert.strictEqual(res.data.expectedTime, '00:00')
  res = await call(
    'updateOrderSlot',
    {
      id: keepTimeOrder.data.id,
      meal: 'lunch',
      scheduledDate: chinaDate(0)
    },
    'girl-openid'
  )
  assert.strictEqual(res.ok, true)
  assert.strictEqual(res.data.scheduledDate, chinaDate(0))
  assert.strictEqual(res.data.expectedTime, '尽快')

  // 手动售罄的菜不能通过改时间悄悄挪进新餐次
  const soldSlotOrder = await call(
    'createOrder',
    {
      items: [{ dishId: 'd02', qty: 1, specs: [] }],
      meal: 'lunch',
      expectedTime: '12:00',
      mode: '在家吃',
      scheduledDate: chinaDate(1)
    },
    'girl-openid'
  )
  assert.strictEqual(soldSlotOrder.ok, true)
  res = await call('toggleDishStatus', { id: 'd02' }, 'admin-openid')
  assert.strictEqual(res.data.status, 'soldout')
  res = await call(
    'updateOrderSlot',
    {
      id: soldSlotOrder.data.id,
      meal: 'lunch',
      scheduledDate: chinaDate(2)
    },
    'girl-openid'
  )
  assert.strictEqual(res.ok, false)
  assert.ok(String(res.error).indexOf('卖完了') > -1)
  res = await call('toggleDishStatus', { id: 'd02' }, 'admin-openid')
  assert.strictEqual(res.data.status, 'on')
  res = await call(
    'updateOrderSlot',
    {
      id: soldSlotOrder.data.id,
      meal: 'lunch',
      scheduledDate: chinaDate(2)
    },
    'girl-openid'
  )
  assert.strictEqual(res.ok, true)

  // 菜品图片云端清理：被其他菜品（复制成新菜）共用的 fileID 不能被换图/删除误删
  const imageBase = {
    desc: '',
    price: 12,
    categoryId: 'staple',
    tags: [],
    spicyLevels: [],
    addons: [],
    color: '#FFD23F',
    meals: ['lunch'],
    status: 'on',
    stock: -1,
    isRecommended: false
  }
  const sharedA = 'cloud://test-env/dishes/shared-a.jpg'
  const sharedANew = 'cloud://test-env/dishes/shared-a-new.jpg'
  const imageDishA = await call(
    'saveDish',
    { ...imageBase, name: '图片测试菜A', image: sharedA },
    'admin-openid'
  )
  assert.strictEqual(imageDishA.ok, true)
  const imageDishB = await call(
    'saveDish',
    { ...imageBase, name: '图片测试菜B', image: sharedA },
    'admin-openid'
  )
  assert.strictEqual(imageDishB.ok, true)
  // A 换图：旧图仍被 B 引用，不删
  res = await call(
    'saveDish',
    {
      ...imageBase,
      id: imageDishA.data.id,
      name: '图片测试菜A',
      image: sharedANew,
      priceBase: 12,
      stockBase: -1
    },
    'admin-openid'
  )
  assert.strictEqual(res.ok, true)
  assert.strictEqual(res.data.image, sharedANew)
  assert.strictEqual(deletedFiles.indexOf(sharedA), -1)
  // A 再换图：shared-a-new 只有 A 自己用，换掉后应删
  res = await call(
    'saveDish',
    {
      ...imageBase,
      id: imageDishA.data.id,
      name: '图片测试菜A',
      image: 'cloud://test-env/dishes/only-a.jpg',
      priceBase: 12,
      stockBase: -1
    },
    'admin-openid'
  )
  assert.strictEqual(res.ok, true)
  assert.ok(deletedFiles.indexOf(sharedANew) > -1)
  // B 删除：唯一引用 A 的共享图？B 的图仍是 sharedA，A 已换走 → 只剩 B 用，删 B 应清理 sharedA
  res = await call('deleteDish', { id: imageDishB.data.id }, 'admin-openid')
  assert.strictEqual(res.ok, true)
  assert.ok(deletedFiles.indexOf(sharedA) > -1)
  // 共享图还在一道菜上时，删另一道同图菜不删文件
  const sharedC = 'cloud://test-env/dishes/shared-c.jpg'
  const imageDishC = await call(
    'saveDish',
    { ...imageBase, name: '图片测试菜C', image: sharedC },
    'admin-openid'
  )
  const imageDishD = await call(
    'saveDish',
    { ...imageBase, name: '图片测试菜D', image: sharedC },
    'admin-openid'
  )
  assert.strictEqual(imageDishC.ok, true)
  assert.strictEqual(imageDishD.ok, true)
  res = await call('deleteDish', { id: imageDishC.data.id }, 'admin-openid')
  assert.strictEqual(res.ok, true)
  assert.strictEqual(deletedFiles.indexOf(sharedC), -1)
  res = await call('deleteDish', { id: imageDishD.data.id }, 'admin-openid')
  assert.strictEqual(res.ok, true)
  assert.ok(deletedFiles.indexOf(sharedC) > -1)
  await call('deleteDish', { id: imageDishA.data.id }, 'admin-openid')

  // 公开读取与入口边界：getDish 错误语义、管理员字段不静默降级、截单时间校验、鉴权矩阵
  // 菜品确实不存在时返回 null；缺 id 也不报错
  res = await call('getDish', { id: 'no-such-dish-id' }, 'girl-openid')
  assert.strictEqual(res.ok, true)
  assert.strictEqual(res.data, null)
  res = await call('getDish', {}, 'girl-openid')
  assert.strictEqual(res.ok, true)
  assert.strictEqual(res.data, null)
  // 非缺失类读取失败要上抛，不能被当成「菜品不存在 / 已被删除」
  const failDishDocRead = name => {
    if (name === 'dishes') {
      beforeDocGet = null
      throw new Error('模拟读取失败')
    }
    beforeDocGet = failDishDocRead
  }
  beforeDocGet = failDishDocRead
  res = await call('getDish', { id: 'd01' }, 'girl-openid')
  beforeDocGet = null
  assert.strictEqual(res.ok, false)
  assert.ok(String(res.error).indexOf('模拟读取失败') > -1)
  // 管理员身份读失败时不静默降级成普通顾客（否则菜品没有 cost，编辑页会按空成本保存）
  const failConfigDocRead = name => {
    if (name === 'config') {
      beforeDocGet = null
      throw new Error('模拟读取失败')
    }
    beforeDocGet = failConfigDocRead
  }
  beforeDocGet = failConfigDocRead
  res = await call('getDishes', {}, 'admin-openid')
  beforeDocGet = null
  assert.strictEqual(res.ok, false)
  assert.ok(String(res.error).indexOf('模拟读取失败') > -1)
  const failConfigAfterDishDoc = name => {
    if (name === 'config') {
      beforeDocGet = null
      throw new Error('模拟读取失败')
    }
    beforeDocGet = failConfigAfterDishDoc
  }
  beforeDocGet = failConfigAfterDishDoc
  res = await call('getDish', { id: 'd01' }, 'admin-openid')
  beforeDocGet = null
  assert.strictEqual(res.ok, false)
  assert.ok(String(res.error).indexOf('模拟读取失败') > -1)
  // 恢复正常后管理员仍拿到成本，普通顾客拿不到
  res = await call('getDish', { id: 'd01' }, 'admin-openid')
  assert.strictEqual(res.ok, true)
  assert.strictEqual(typeof res.data.cost, 'number')
  res = await call('getDish', { id: 'd01' }, 'girl-openid')
  assert.strictEqual(res.ok, true)
  assert.strictEqual(res.data.cost, undefined)

  // 截单时间严格校验：25:61 / 24:00 这类值回落默认，合法 HH:mm 原样保存
  res = await call(
    'updateBusiness',
    {
      breakfast: { open: true, deadline: '25:61' },
      lunch: { open: true, deadline: '24:00' },
      dinner: { open: true, deadline: '23:59' }
    },
    'admin-openid'
  )
  assert.strictEqual(res.ok, true)
  assert.strictEqual(res.data.breakfast.deadline, '09:30')
  assert.strictEqual(res.data.lunch.deadline, '12:00')
  assert.strictEqual(res.data.dinner.deadline, '23:59')
  res = await call(
    'updateBusiness',
    {
      breakfast: { open: true, deadline: '23:59' },
      lunch: { open: true, deadline: '23:59' },
      dinner: { open: true, deadline: '23:59' }
    },
    'admin-openid'
  )
  assert.strictEqual(res.ok, true)
  assert.strictEqual(res.data.breakfast.deadline, '23:59')

  // 管理员专属动作：普通顾客调用一律在参数校验/写库之前被拦下
  const adminOnlyActions = [
    'saveCategory',
    'moveCategory',
    'deleteCategory',
    'toggleDishStatus',
    'batchUpdateDishCategory',
    'saveDish',
    'deleteDish',
    'moveDish',
    'updateOrderStatus',
    'replyRating',
    'acceptPendingOrders',
    'getAllOrders',
    'getOrdersInRange',
    'exportData',
    'getActiveOrders',
    'updateBusiness',
    'getStats',
    'getSpecialDays',
    'getKitchenReport',
    'getDishSales',
    'getStockLogs',
    'createCoupon',
    'deleteCoupon',
    'getMenuTemplates',
    'saveMenuTemplates',
    'rollMenu',
    'saveMenu',
    'deleteMenu',
    'updateWish'
  ]
  for (const action of adminOnlyActions) {
    res = await call(action, {}, 'girl-openid')
    assert.strictEqual(res.ok, false, action + ' 不应允许普通用户调用')
    assert.ok(
      String(res.error).indexOf('没有权限') > -1,
      action + ': ' + res.error
    )
  }
  // 未知动作返回明确错误而不是抛出到进程
  res = await call('noSuchAction', {}, 'girl-openid')
  assert.strictEqual(res.ok, false)
  assert.ok(String(res.error).indexOf('未知操作') > -1)

  console.log(
    '云函数冒烟测试通过：初始化、菜单、菜品 CRUD、下单计价、权限、状态流转、取消订单、订单评价与回复、许愿池、营业设置、每日菜单、口味档案、今日看板、爱心券、售罄拦截、订阅消息。'
  )
}

run().catch(err => {
  console.error('云函数冒烟测试失败：')
  console.error(err)
  process.exit(1)
})
