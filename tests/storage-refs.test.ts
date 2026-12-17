import { test } from 'node:test'
import assert from 'node:assert/strict'

declare const require: any
declare const __dirname: string

const fs = require('fs')
const path = require('path')
const ROOT = path.resolve(__dirname, '..', '..')
const storageRefs = require('../../scripts/storage-refs')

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

function findProblem(problems: string[], ...needles: string[]): boolean {
  return problems.some(p => needles.every(n => p.indexOf(n) > -1))
}

test('extractStorageKeyConstants 只收纯字符串常量并跳过拼接/插值/注释', () => {
  const source = `
    // const GHOST_KEY = 'kfl_ghost_v1'
    const CART_KEY = 'kfl_cart_v1'
    const TYPED_KEY: string = "kfl_typed_v1"
    let WISH_KEY = 'kfl_wish_v1'
    const CONCAT_KEY = 'kfl_' + 'concat'
    const TEMPLATE_KEY = \`kfl_\${x}_v1\`
    /* const BLOCK_KEY = 'kfl_block_v1' */
  `
  const constants = storageRefs.extractStorageKeyConstants(source)
  const map: Record<string, string> = {}
  constants.forEach((c: any) => {
    map[c.name] = c.value
  })
  assert.equal(map.CART_KEY, 'kfl_cart_v1')
  assert.equal(map.TYPED_KEY, 'kfl_typed_v1')
  assert.equal(map.WISH_KEY, 'kfl_wish_v1')
  assert.equal(map.CONCAT_KEY, undefined)
  assert.equal(map.TEMPLATE_KEY, undefined)
  assert.equal(map.GHOST_KEY, undefined)
  assert.equal(map.BLOCK_KEY, undefined)
})

test('analyzeStorageSource 解析字面量、同文件常量与参数透传', () => {
  const source = `
    const STEPS_KEY = 'kfl_steps_v1'
    const INGREDIENTS_KEY = 'kfl_ingredients_v1'
    function readMap(key: string): Record<string, number> {
      const raw = wx.getStorageSync(key)
      return raw ? JSON.parse(raw) : {}
    }
    function writeMap(key: string, value: any) {
      const current = readMap(key)
      wx.setStorageSync(key, JSON.stringify(value))
      return current
    }
    function load() {
      const a = readMap(STEPS_KEY)
      const b = readMap(INGREDIENTS_KEY)
      writeMap(STEPS_KEY, { a })
      writeMap(INGREDIENTS_KEY, { b })
      wx.removeStorageSync('kfl_dirty_v1')
      return [a, b]
    }
  `
  const analysis = storageRefs.analyzeStorageSource(source)
  assert.deepEqual(analysis.problems, [])
  const keys = new Set(analysis.usages.map((u: any) => u.key))
  assert.deepEqual(
    [...keys].sort(),
    ['kfl_dirty_v1', 'kfl_ingredients_v1', 'kfl_steps_v1']
  )
  const read = analysis.usages.filter((u: any) => u.kind === 'read')
  assert.ok(read.some((u: any) => u.source === 'param'))
  const remove = analysis.usages.filter((u: any) => u.kind === 'remove')
  assert.equal(remove.length, 1)
  assert.equal(remove[0].key, 'kfl_dirty_v1')
  assert.equal(analysis.constants.find((c: any) => c.name === 'STEPS_KEY').used, true)
})

test('analyzeStorageSource 报动态键、未知标识符与单次调用内重复键去重', () => {
  const source = `
    const KEY_A = 'kfl_a_v1'
    function read(key: string) {
      return wx.getStorageSync(key)
    }
    function load(id: string) {
      wx.getStorageSync(unboundKey)
      wx.setStorageSync('kfl_' + id, 1)
      wx.getStorageSync(\`kfl_\${id}_v1\`)
      wx.getStorageSync(UNKNOWN_KEY)
      read(KEY_A)
      read(KEY_A)
      return { get: wx.getStorageSync(KEY_A) }
    }
  `
  const analysis = storageRefs.analyzeStorageSource(source)
  assert.ok(
    findProblem(analysis.problems, 'unboundKey', '既不是同文件字符串常量'),
    analysis.problems.join('\n')
  )
  assert.ok(
    findProblem(analysis.problems, "'kfl_' + id", '不是静态字符串'),
    analysis.problems.join('\n')
  )
  assert.ok(
    findProblem(analysis.problems, '`kfl_${id}_v1`', '不是静态字符串'),
    analysis.problems.join('\n')
  )
  assert.ok(
    findProblem(analysis.problems, 'UNKNOWN_KEY', '既不是同文件字符串常量'),
    analysis.problems.join('\n')
  )
  // 参数 read(key) 的调用点都传 KEY_A，解析成功且同一调用的重复键去重为 1 条
  const readUsages = analysis.usages.filter((u: any) => u.line === 4)
  assert.equal(readUsages.length, 1)
  assert.equal(readUsages[0].key, 'kfl_a_v1')
})

test('analyzeStorageSource 校验命名约定并豁免历史遗留键，支持异步存储对象 key', () => {
  const source = `
    wx.getStorage({ key: 'kfl_async_v1', success() {} })
    wx.setStorage({ key: 'kfl_async_v1', data: 1 })
    wx.getStorageSync('Bad-Key')
    wx.getStorageSync('templateCategoryFilter')
  `
  const analysis = storageRefs.analyzeStorageSource(source)
  assert.equal(analysis.problems.length, 1)
  assert.ok(
    findProblem(analysis.problems, 'Bad-Key', 'kfl_ 前缀'),
    analysis.problems.join('\n')
  )
  const keys = analysis.usages.map((u: any) => u.key)
  assert.deepEqual(keys.sort(), ['kfl_async_v1', 'kfl_async_v1', 'templateCategoryFilter'])
  assert.ok(storageRefs.LEGACY_STORAGE_KEYS.has('templateCategoryFilter'))
})

test('analyzeStorageSource 报键常量冲突与闲置常量', () => {
  const conflict = `
    const TEMPLATE_KEY = 'kfl_menu_templates_v1'
    wx.getStorageSync(TEMPLATE_KEY)
    const TEMPLATE_KEY = 'kfl_other_templates_v1'
    wx.getStorageSync(TEMPLATE_KEY)
  `
  const problems1 = storageRefs.analyzeStorageSource(conflict).problems
  assert.ok(
    findProblem(problems1, 'TEMPLATE_KEY', '不同的值'),
    problems1.join('\n')
  )
  const unused = `
    const CART_KEY = 'kfl_cart_v1'
    wx.getStorageSync(CART_KEY)
    const DEAD_KEY = 'kfl_dead_v1'
    function f() { return DEAD_KEY }
  `
  const problems2 = storageRefs.analyzeStorageSource(unused).problems
  assert.equal(problems2.length, 1)
  assert.ok(
    findProblem(problems2, 'DEAD_KEY', '从未用于任何存储读写'),
    problems2.join('\n')
  )
})

test('checkStorageRepoConsistency 校验读写配对与不同常量名绑定同一键', () => {
  const files = [
    {
      rel: 'a.ts',
      source: `
        const A_KEY = 'kfl_shared_v1'
        wx.getStorageSync('kfl_orphan_read_v1')
        wx.setStorageSync('kfl_orphan_write_v1', 1)
        wx.getStorageSync(A_KEY)
        wx.setStorageSync('kfl_shared_v1', 2)
      `
    },
    {
      rel: 'b.ts',
      source: `
        const B_KEY = 'kfl_shared_v1'
        wx.setStorageSync(B_KEY, 3)
      `
    }
  ]
  const result = storageRefs.checkStorageRepoConsistency(files)
  assert.ok(
    findProblem(result.problems, 'a.ts:3', 'kfl_orphan_read_v1', '从未写入'),
    result.problems.join('\n')
  )
  assert.ok(
    findProblem(result.problems, 'a.ts:4', 'kfl_orphan_write_v1', '从未读取'),
    result.problems.join('\n')
  )
  assert.ok(
    findProblem(result.problems, 'kfl_shared_v1', 'A_KEY', 'B_KEY', '不同常量名'),
    result.problems.join('\n')
  )
  const pairResult = storageRefs.checkStorageRepoConsistency([
    {
      rel: 'ok.ts',
      source: `
        const CART_KEY = 'kfl_cart_v1'
        wx.getStorageSync(CART_KEY)
        wx.setStorageSync(CART_KEY, '[]')
        wx.removeStorageSync(CART_KEY)
      `
    }
  ])
  assert.deepEqual(pairResult.problems, [])
  assert.equal(pairResult.stats.keys, 1)
  assert.equal(pairResult.stats.reads, 1)
  assert.equal(pairResult.stats.writes, 1)
  assert.equal(pairResult.stats.removes, 1)
})

test('仓库内全部存储键静态可解析、命名合规且读写配对', () => {
  const miniRoot = path.join(ROOT, 'miniprogram')
  const tsFiles = walk(miniRoot).filter((f: string) => f.endsWith('.ts'))
  const entries: any[] = []
  const allKeys = new Set<string>()
  tsFiles.forEach((file: string) => {
    const rel = path.relative(miniRoot, file).replace(/\\/g, '/')
    const analysis = storageRefs.analyzeStorageSource(
      fs.readFileSync(file, 'utf8')
    )
    assert.deepEqual(
      analysis.problems,
      [],
      `${rel}: ${analysis.problems.join('; ')}`
    )
    analysis.usages.forEach((u: any) => allKeys.add(u.key))
    entries.push({ rel, analysis })
  })
  const result = storageRefs.checkStorageRepoConsistency(entries)
  assert.deepEqual(result.problems, [], result.problems.join('\n'))
  assert.ok(result.stats.keys > 30, `存储键总数异常: ${result.stats.keys}`)
  assert.ok(result.stats.reads > 30 && result.stats.writes > 30)
  // 历史遗留豁免键必须仍是仓库里真实在用的键，失效豁免应及时清理
  storageRefs.LEGACY_STORAGE_KEYS.forEach((key: string) => {
    assert.ok(allKeys.has(key), `豁免键 ${key} 已不在仓库中使用，请从 LEGACY_STORAGE_KEYS 移除`)
  })
})
