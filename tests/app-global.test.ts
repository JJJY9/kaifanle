import { test } from 'node:test'
import assert from 'node:assert/strict'

declare const require: any
declare const __dirname: string

const fs = require('fs')
const path = require('path')
const ROOT = path.resolve(__dirname, '..', '..')
const MINI = path.join(ROOT, 'miniprogram')
const appGlobal = require('../../scripts/app-global')

const APP_SAMPLE = `
import { USE_CLOUD } from './config'
App({
  globalData: {
    statusBarHeight: 20,
    // 注释里的 fakeKey: 1 不算
    pendingReorder: null as null | { meal: string; date: string },
    label: 'pendingDate: 1',
    'quotedKey': true
  },
  onLaunch() {}
})
`

test('extractGlobalDataFields 解析 App({ globalData }) 字面量顶层字段', () => {
  const fields = appGlobal.extractGlobalDataFields(APP_SAMPLE)
  assert.deepEqual(fields, [
    'statusBarHeight',
    'pendingReorder',
    'label',
    'quotedKey'
  ])
  // 嵌套对象里的 meal/date 不算 globalData 字段
  assert.ok(!fields.includes('meal'))
  assert.ok(!fields.includes('fakeKey'))
  // globalData 不是字面量 / 没有 App 配置时返回 null（跳过校验而不是误报）
  assert.equal(
    appGlobal.extractGlobalDataFields(`App({ globalData: makeData() })`),
    null
  )
  assert.equal(appGlobal.extractGlobalDataFields(`const x = 1`), null)
})

test('extractGetAppFields 识别 getApp() 各种读写方式并跳过无关对象', () => {
  const source = `
  function a() {
    const app = getApp()
    const h = (app && app.globalData && app.globalData.statusBarHeight) || 20
    const p = app.globalData ? app.globalData.pendingReorder : null
    app.globalData.pendingDate = null
  }
  function b() {
    const app: any = getApp()
    app?.globalData?.onlyOptional
    const k = app.globalData['bracketKey']
    const { destrA, destrB: renamed = 1 } = app.globalData
    // app.globalData.inComment
    const s = 'app.globalData.inString'
  }
  function c() {
    const chained = getApp().globalData.chainedField
    const gd = getApp().globalData
    const alias = gd.aliasField
  }
  function d(other: any) {
    // 不是 getApp() 来源的对象不参与校验
    return other.globalData.notFromGetApp
  }
  `
  const fields = appGlobal.extractGetAppFields(source)
  for (const name of [
    'statusBarHeight',
    'pendingReorder',
    'pendingDate',
    'onlyOptional',
    'bracketKey',
    'destrA',
    'destrB',
    'chainedField',
    'aliasField'
  ]) {
    assert.ok(fields.includes(name), `应识别字段 ${name}`)
  }
  for (const name of ['inComment', 'inString', 'notFromGetApp']) {
    assert.ok(!fields.includes(name), `不应识别 ${name}`)
  }
})

test('checkAppGlobalRefs 报未声明字段，checkUnusedGlobalData 报死字段与白名单豁免', () => {
  const declared = ['statusBarHeight', 'pendingReorder', 'legacyField']
  const page = `
  Page({
    onLoad() {
      const app: any = getApp()
      this.setData({ pad: app.globalData.statusBarHeight })
      const last = app.globalData.pendingReorder
      app.globalData.pendingReodrer = { meal: 'lunch', date: '2026-12-17' }
    }
  })
  `
  const problems = appGlobal.checkAppGlobalRefs(page, declared)
  assert.equal(problems.length, 1)
  assert.ok(problems[0].includes('pendingReodrer'))
  // 全部声明过时不报
  assert.deepEqual(
    appGlobal.checkAppGlobalRefs(
      `const app = getApp(); app.globalData.statusBarHeight = 1`,
      declared
    ),
    []
  )
  const used = appGlobal.extractGetAppFields(page)
  const unused = appGlobal.checkUnusedGlobalData(declared, used)
  assert.equal(unused.length, 1)
  assert.ok(unused[0].includes('legacyField'))
  assert.deepEqual(
    appGlobal.checkUnusedGlobalData(declared, used, ['legacyField']),
    []
  )
})

test('全仓库集成：页面引用的 globalData 字段都在 app.ts 声明过且无死字段', () => {
  const appSource = fs.readFileSync(path.join(MINI, 'app.ts'), 'utf8')
  const declared = appGlobal.extractGlobalDataFields(appSource)
  assert.ok(Array.isArray(declared) && declared.length > 0)
  assert.ok(declared.includes('statusBarHeight'))
  assert.ok(declared.includes('pendingReorder'))
  assert.ok(declared.includes('pendingDate'))

  const walk = (dir: string, out: string[] = []): string[] => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) {
        walk(full, out)
      } else if (full.endsWith('.ts') && !full.endsWith('.d.ts')) {
        out.push(full)
      }
    }
    return out
  }
  const used: string[] = []
  for (const file of walk(MINI)) {
    const rel = path.relative(MINI, file).replace(/\\/g, '/')
    if (rel === 'app.ts') {
      continue
    }
    const source = fs.readFileSync(file, 'utf8')
    used.push(...appGlobal.extractGetAppFields(source))
    assert.deepEqual(
      appGlobal.checkAppGlobalRefs(source, declared),
      [],
      `${rel} 引用了未声明的 globalData 字段`
    )
  }
  assert.ok(used.includes('pendingDate'))
  assert.deepEqual(appGlobal.checkUnusedGlobalData(declared, used), [])

  // 探针：给页面注入一个未声明字段的引用必须被检出
  const probe = `${fs.readFileSync(
    path.join(MINI, 'pages', 'home', 'index.ts'),
    'utf8'
  )}\n// probe\nfunction __probe() { const app: any = getApp(); return app.globalData.notDeclaredProbe }\n`
  const probeProblems = appGlobal.checkAppGlobalRefs(probe, declared)
  assert.equal(probeProblems.length, 1)
  assert.ok(probeProblems[0].includes('notDeclaredProbe'))
})
