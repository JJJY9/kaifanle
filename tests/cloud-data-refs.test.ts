import { test } from 'node:test'
import assert from 'node:assert/strict'

declare const require: any
declare const __dirname: string

const fs = require('fs')
const path = require('path')
const ROOT = path.resolve(__dirname, '..', '..')
const cloudDataRefs = require('../../scripts/cloud-data-refs')

const ALLOWLIST = [
  'categories',
  'config',
  'coupons',
  'dishes',
  'eaten',
  'favorites',
  'menus',
  'orders',
  'stock_logs',
  'users',
  'wishes'
]

test('extractCollectionRefs 提取 .collection() / ensureCollection() 字面量，跳过注释', () => {
  const refs = cloudDataRefs.extractCollectionRefs(`
    // db.collection('ghost_comment')
    /* await db.collection('ghost_block') */
    async function f() {
      await ensureCollection('menus')
      const a = await db.collection('orders').doc(id).get()
      const b = await db.collection("dishes").limit(1).get()
      const c = await transaction.collection(\`coupons\`).doc(id).set({ data })
      return [a, b, c]
    }
  `)
  assert.deepEqual(refs.problems, [])
  assert.deepEqual(
    refs.literals.map((r: any) => r.name),
    ['menus', 'orders', 'dishes', 'coupons']
  )
  assert.equal(refs.literals[0].via, 'ensureCollection()')
  assert.equal(refs.literals[1].via, 'collection()')
})

test('checkCloudCollections 报出未知集合名（去重保留首个行号）与白名单残留', () => {
  const source = `
    async function a() {
      await db.collection('orders').get()
      await db.collection('oder').get()
      await db.collection('oder').count()
      await ensureCollection('menu')
    }
  `
  const problems = cloudDataRefs.checkCloudCollections(source, ALLOWLIST)
  assert.equal(problems.length, 2)
  assert.ok(/第 4 行: 未知集合名「oder」.*collection\(\)/.test(problems[0]))
  assert.ok(/第 6 行: 未知集合名「menu」.*ensureCollection\(\)/.test(problems[1]))
  assert.deepEqual(cloudDataRefs.checkCloudCollections(source, ALLOWLIST.slice()).length, 2)

  // 正常引用无问题
  assert.deepEqual(
    cloudDataRefs.checkCloudCollections(
      `db.collection('orders'); ensureCollection('menus')`,
      ALLOWLIST
    ),
    []
  )
  // 白名单里未被引用的集合
  const unused = cloudDataRefs.findUnusedCollections(['orders'], ALLOWLIST)
  assert.equal(unused.length, ALLOWLIST.length - 1)
  assert.ok(unused.some((p: string) => /「wishes」/.test(p)))
})

test('COLLECTIONS 初始化数组只能包含白名单集合', () => {
  const ok = `const COLLECTIONS = ['categories', 'dishes', 'orders', 'config', 'wishes']`
  assert.deepEqual(cloudDataRefs.checkCloudCollections(ok, ALLOWLIST), [])
  const bad = `const COLLECTIONS = ['categories', 'oders']`
  const problems = cloudDataRefs.checkCloudCollections(bad, ALLOWLIST)
  assert.equal(problems.length, 1)
  assert.ok(/COLLECTIONS 里的「oders」不在允许的集合列表里/.test(problems[0]))
})

test('动态集合名只允许引用所在函数的参数', () => {
  const allowed = `
    async function readSyncedDoc(collection, openid) {
      return client.collection(collection).doc(openid).get()
    }
    async function save(collection, payload) {
      await ensureCollection(collection)
      await readSyncedDoc(collection, payload)
    }
  `
  assert.deepEqual(cloudDataRefs.checkCloudCollections(allowed, ALLOWLIST), [])

  const localVar = `
    async function f() {
      const name = 'orders'
      return db.collection(name).limit(1).get()
    }
  `
  const problems = cloudDataRefs.checkCloudCollections(localVar, ALLOWLIST)
  assert.equal(problems.length, 1)
  assert.ok(/第 4 行: 动态集合名 name（collection\(\)）/.test(problems[0]))

  const interpolated = `
    async function f(tbl) {
      return db.collection(\`\${tbl}_v1\`).get()
    }
  `
  const dyn = cloudDataRefs.checkCloudCollections(interpolated, ALLOWLIST)
  assert.equal(dyn.length, 1)
  assert.ok(/动态集合名/.test(dyn[0]))
})

test('集合名辅助函数：调用首参字面量纳入校验，函数内参数透传放行', () => {
  const source = `
    async function readSyncedDoc(collection, openid, normalize, target) {
      const client = target || db
      return client.collection(collection).doc(openid).get()
    }
    async function saveSyncedDoc(collection, payload, openid) {
      await ensureCollection(collection)
      await readSyncedDoc(collection, openid)
      await db.collection(collection).doc(openid).set({ data: payload })
    }
    async function saveFavorites(payload, openid) {
      return saveSyncedDoc('favorites', payload, openid)
    }
    async function saveBad(payload, openid) {
      return saveSyncedDoc('favorties', payload, openid)
    }
    async function exportData(openid) {
      const safeList = async (name, limit) => {
        return db.collection(name).limit(limit).get()
      }
      await safeList('dishes', 10)
      await safeList('dishez', 10)
      const table = 'orders'
      await safeList(table, 10)
    }
  `
  const refs = cloudDataRefs.extractCollectionRefs(source)
  assert.deepEqual(
    refs.literals.filter((r: any) => /saveSyncedDoc|safeList/.test(r.via)).map((r: any) => r.name),
    ['favorites', 'favorties', 'dishes', 'dishez']
  )
  const problems = cloudDataRefs.checkCloudCollections(source, ALLOWLIST)
  assert.equal(problems.length, 3)
  assert.ok(problems.some((p: string) => /「favorties」（saveSyncedDoc\(\)）/.test(p)))
  assert.ok(problems.some((p: string) => /「dishez」（safeList\(\)）/.test(p)))
  assert.ok(problems.some((p: string) => /动态集合名 table（safeList\(\)）/.test(p)))
  // 函数定义处的 readSyncedDoc(collection 不算调用
  assert.deepEqual(
    cloudDataRefs.checkCloudCollections(
      `async function readSyncedDoc(collection) { return client.collection(collection) }`,
      ALLOWLIST
    ),
    []
  )
})

test('extractCallFunctionNames 只接受字面量 name，并跳过注释', () => {
  const ok = cloudDataRefs.extractCallFunctionNames(`
    // wx.cloud.callFunction({ name: 'ghost' })
    async function callApi(action) {
      const res = await wx.cloud.callFunction({
        name: 'api',
        data: { action }
      })
      return res
    }
  `)
  assert.deepEqual(ok.problems, [])
  assert.equal(ok.calls.length, 1)
  assert.equal(ok.calls[0].name, 'api')

  const dynamic = cloudDataRefs.extractCallFunctionNames(
    `wx.cloud.callFunction({ name: fnName, data: {} })`
  )
  assert.equal(dynamic.calls.length, 0)
  assert.equal(dynamic.problems.length, 1)
  assert.ok(/必须是字符串字面量/.test(dynamic.problems[0]))

  const missing = cloudDataRefs.extractCallFunctionNames(
    `wx.cloud.callFunction({ data: {} })`
  )
  assert.equal(missing.problems.length, 1)
  assert.ok(/缺少 name/.test(missing.problems[0]))
})

test('checkCloudFunctionNames 与 findOrphanCloudFunctions 校验目录一致性', () => {
  const client = `wx.cloud.callFunction({ name: 'api', data: {} })`
  assert.deepEqual(cloudDataRefs.checkCloudFunctionNames(client, ['api']), [])
  const unknown = cloudDataRefs.checkCloudFunctionNames(client, ['other'])
  assert.equal(unknown.length, 1)
  assert.ok(/云函数「api」不存在/.test(unknown[0]))
  const orphan = cloudDataRefs.findOrphanCloudFunctions(['api', 'legacy'], ['api'])
  assert.equal(orphan.length, 1)
  assert.ok(/cloudfunctions\/legacy 未被客户端调用/.test(orphan[0]))
})

test('全仓库集成扫描：云函数集合名与云函数目录全部一致', () => {
  const PROJECT_ROOT = ROOT
  const CLOUD_DIR = path.join(PROJECT_ROOT, 'cloudfunctions')
  const cloudJsFiles: string[] = []
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) {
        if (entry.name === 'node_modules') {
          continue
        }
        walk(full)
      } else if (full.endsWith('.js')) {
        cloudJsFiles.push(full)
      }
    }
  }
  walk(CLOUD_DIR)
  assert.ok(cloudJsFiles.length > 0, '应扫描到云函数源码')

  const used: string[] = []
  for (const file of cloudJsFiles) {
    const source = fs.readFileSync(file, 'utf8')
    assert.deepEqual(
      cloudDataRefs.checkCloudCollections(source, ALLOWLIST),
      [],
      path.relative(PROJECT_ROOT, file)
    )
    used.push(...cloudDataRefs.collectCollectionNames(source))
  }
  assert.deepEqual(cloudDataRefs.findUnusedCollections(used, ALLOWLIST), [])
  // 11 个集合全部被引用
  assert.equal(new Set(used).size, ALLOWLIST.length)

  const cloudDirs = fs
    .readdirSync(CLOUD_DIR, { withFileTypes: true })
    .filter(
      entry =>
        entry.isDirectory() &&
        fs.existsSync(path.join(CLOUD_DIR, entry.name, 'index.js'))
    )
    .map(entry => entry.name)
  assert.ok(cloudDirs.length > 0, '应扫描到云函数目录')

  const MINI = path.join(PROJECT_ROOT, 'miniprogram')
  const called: string[] = []
  const scan = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) {
        scan(full)
      } else if (/\.(ts|js)$/.test(full)) {
        const source = fs.readFileSync(full, 'utf8')
        assert.deepEqual(
          cloudDataRefs.checkCloudFunctionNames(source, cloudDirs),
          [],
          path.relative(PROJECT_ROOT, full)
        )
        called.push(
          ...cloudDataRefs.extractCallFunctionNames(source).calls.map(
            (c: any) => c.name
          )
        )
      }
    }
  }
  scan(MINI)
  assert.ok(called.indexOf('api') >= 0, '客户端应调用 api 云函数')
  assert.deepEqual(cloudDataRefs.findOrphanCloudFunctions(cloudDirs, called), [])
})
