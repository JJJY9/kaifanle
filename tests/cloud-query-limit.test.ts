import { test } from 'node:test'
import assert from 'node:assert/strict'

declare const require: any
declare const __dirname: string

const fs = require('fs')
const path = require('path')
const ROOT = path.resolve(__dirname, '..', '..')
const cloudQueryLimit = require('../../scripts/cloud-query-limit')

function walkJs(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules') {
      continue
    }
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      walkJs(full, out)
    } else if (full.endsWith('.js')) {
      out.push(full)
    }
  }
  return out
}

test('集合查询 .get() 未显式 limit 报错并给出起始行号，多行链同样识别', () => {
  const bad = `
    async function a() {
      const res = await db
        .collection('orders')
        .where({ status: 'pending' })
        .get()
    }
  `
  const problems = cloudQueryLimit.checkQueryLimits(bad)
  assert.equal(problems.length, 1)
  assert.ok(problems[0].includes('第 6 行'))
  assert.ok(problems[0].includes('.limit()'))
})

test('显式 .limit()、.doc(id) 单文档与 where({ _id: _.in(...) }) 主键查询放行', () => {
  const ok = `
    async function a() {
      await db.collection('orders').where({}).limit(50).get()
      await db.collection('orders').doc(id).get()
      await transaction.collection('orders').doc(id).get()
      await db.collection('dishes').where({ _id: _.in(ids) }).get()
      await db.collection('menus')
        .where({ _id: _.in(ids) })
        .limit(50)
        .get()
    }
  `
  assert.deepEqual(cloudQueryLimit.checkQueryLimits(ok), [])
  assert.equal(cloudQueryLimit.countQueryGets(ok), 5)
})

test('跨行链式 .get() 与变量形式（let query = db.collection(...)）同样校验', () => {
  const src = `
    async function list(openid) {
      let query = db.collection('wishes')
      if (openid) {
        query = query.where({ _openid: openid })
      }
      const res = await query
        .orderBy('createdAt', 'desc')
        .get()
    }
  `
  const problems = cloudQueryLimit.checkQueryLimits(src)
  assert.equal(problems.length, 1)
  assert.ok(problems[0].includes('第 9 行'))

  const fixed = src.replace(".get()", ".limit(50).get()")
  assert.deepEqual(cloudQueryLimit.checkQueryLimits(fixed), [])
})

test('带参 .get(key) 与普通对象 .get() 不误报；注释/字符串里的同形文本不误报', () => {
  const safe = `
    async function a() {
      const cache = new Map()
      cache.get('x')
      cache.get()
      const text = "db.collection('orders').where({}).get()"
      const tpl = \`db.collection('orders').get()\`
      // db.collection('orders').get()
      /* db.collection('orders').get() */
      if (text === tpl) {
        // 比较
      }
    }
  `
  assert.deepEqual(cloudQueryLimit.checkQueryLimits(safe), [])
  assert.equal(cloudQueryLimit.countQueryGets(safe), 0)
})

test('仓库全部云函数 JS 的集合查询 .get() 都已显式 limit 或有界', () => {
  const cloudRoot = path.join(ROOT, 'cloudfunctions')
  const files = walkJs(cloudRoot)
  let checked = 0
  const problems: string[] = []
  for (const file of files) {
    const source = fs.readFileSync(file, 'utf8')
    const result = cloudQueryLimit.analyzeQueryLimits(source)
    checked += result.checked
    for (const problem of result.problems) {
      problems.push(`${path.relative(ROOT, file)}: ${problem}`)
    }
  }
  assert.ok(checked > 0, '应至少扫到若干集合查询 .get()')
  assert.deepEqual(problems, [])
})
