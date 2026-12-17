import { test } from 'node:test'
import assert from 'node:assert/strict'

declare const require: any
declare const __dirname: string

const fs = require('fs')
const path = require('path')
const ROOT = path.resolve(__dirname, '..', '..')
const componentConfig = require('../../scripts/component-config')

test('Component 合法配置全部放行（含顶层生命周期简写、属性简写与联合 type）', () => {
  const ok = `
    Component({
      properties: {
        visible: { type: Boolean, value: false },
        dish: { type: Object, value: null },
        label: String,
        any: null,
        multi: { type: [String, Number], value: '' },
        'kebab-name': { type: String }
      },
      data: { local: 1, list: [] as string[] },
      observers: {
        'visible, dish': function (visible: boolean, dish: any) {},
        'dish.spicy': function () {}
      },
      options: { multipleSlots: true, styleIsolation: 'apply-shared' },
      lifetimes: {
        created() {},
        attached() {},
        ready() {},
        moved() {},
        detached() {},
        error() {}
      },
      pageLifetimes: { show() {}, hide() {}, resize() {}, routeDone() {} },
      attached() {},
      methods: { onTap() {}, reset() {} }
    })
  `
  assert.deepEqual(componentConfig.checkComponentConfig(ok), [])
})

test('Component 顶层未知字段与拼错的容器键报错', () => {
  const bad = `
    Component({
      properties: {},
      method: { onTap() {} },
      observor: {},
      lifeTimes: {},
      loadData() {}
    })
  `
  const problems = componentConfig.checkComponentConfig(bad)
  assert.equal(problems.length, 4)
  for (const key of ['method', 'observor', 'lifeTimes', 'loadData']) {
    assert.ok(
      problems.some((p: string) => p.includes(`「${key}」`)),
      `应报出 ${key}`
    )
  }
})

test('lifetimes / pageLifetimes / options 键与 styleIsolation 取值校验', () => {
  const bad = `
    Component({
      lifetimes: { attach() {}, detached() {} },
      pageLifetimes: { OnShow() {} },
      options: { multislots: true, styleIsolation: 'sharedX' }
    })
  `
  const problems = componentConfig.checkComponentConfig(bad)
  assert.equal(problems.length, 4)
  assert.ok(problems.some((p: string) => p.includes('lifetimes 中的「attach」')))
  assert.ok(problems.some((p: string) => p.includes('pageLifetimes 中的「OnShow」')))
  assert.ok(problems.some((p: string) => p.includes('options 中的「multislots」')))
  assert.ok(problems.some((p: string) => p.includes('styleIsolation 的值「sharedX」')))
})

test('properties 的 type 必须是内置构造器', () => {
  const bad = `
    Component({
      properties: {
        a: { type: Stirng, value: '' },
        b: Number,
        c: { type: 'String', value: '' }
      }
    })
  `
  const problems = componentConfig.checkComponentConfig(bad)
  assert.equal(problems.length, 2)
  assert.ok(problems.some((p: string) => p.includes('properties.a 的 type「Stirng」')))
  assert.ok(problems.some((p: string) => p.includes("properties.c 的 type「'String'」")))
})

test('observers 监听名必须来自 properties / data，支持逗号分隔、路径与 ** 通配', () => {
  const bad = `
    Component({
      properties: { visible: Boolean },
      data: { local: 1 },
      observers: {
        'visible, missing': function () {},
        'local.deep': function () {},
        'ghost.deep': function () {},
        '**': function () {}
      }
    })
  `
  const problems = componentConfig.checkComponentConfig(bad)
  assert.equal(problems.length, 2)
  assert.ok(problems.some((p: string) => p.includes('监听「missing」')))
  assert.ok(problems.some((p: string) => p.includes('监听「ghost.deep」')))
})

test('properties 与 data 重名、容器内重复键与重复顶层键报错', () => {
  const bad = `
    Component({
      properties: {
        title: { type: String, value: '' },
        dish: { type: Object, value: null },
        dish: { type: String, value: '' }
      },
      data: { title: '', count: 0, count: 1 },
      methods: { onTap() {}, onTap() {} },
      methods: { other() {} }
    })
  `
  const problems = componentConfig.checkComponentConfig(bad)
  assert.ok(problems.some((p: string) => p.includes('「title」同时在 properties 与 data 中声明')))
  assert.ok(problems.some((p: string) => p.includes('properties 中重复声明了「dish」')))
  assert.ok(problems.some((p: string) => p.includes('data 中重复声明了「count」')))
  assert.ok(problems.some((p: string) => p.includes('methods 中重复声明了「onTap」')))
  assert.ok(problems.some((p: string) => p.includes('Component 配置中重复声明了「methods」')))
})

test('Page：禁止 Component 专属容器键、生命周期大小写错误与重复键', () => {
  const ok = `
    Page({
      data: { list: [] as any[], map: {} as Record<string, string> },
      _seq: 0,
      onLoad(options: any) {},
      onShow() {},
      onPullDownRefresh() {},
      loadData() {}
    })
  `
  assert.deepEqual(componentConfig.checkPageConfig(ok), [])

  const bad = `
    Page({
      data: { a: 1 },
      data: { b: 2 },
      methods: { load() {} },
      properties: {},
      onload() {},
      ONShow() {},
      onReady() {}
    })
  `
  const problems = componentConfig.checkPageConfig(bad)
  assert.equal(problems.length, 5)
  assert.ok(problems.some((p: string) => p.includes('Page 配置中重复声明了「data」')))
  assert.ok(problems.some((p: string) => p.includes('Page 不支持 Component 专属配置「methods」')))
  assert.ok(problems.some((p: string) => p.includes('Page 不支持 Component 专属配置「properties」')))
  assert.ok(problems.some((p: string) => p.includes('生命周期「onload」大小写不正确，应为「onLoad」')))
  assert.ok(problems.some((p: string) => p.includes('生命周期「ONShow」大小写不正确，应为「onShow」')))
})

test('Page 的 data 写成方法形式报错', () => {
  const bad = `
    Page({
      data() {
        return {}
      }
    })
  `
  const problems = componentConfig.checkPageConfig(bad)
  assert.equal(problems.length, 1)
  assert.ok(problems[0].includes('Page 的 data 应写成对象字面量'))
})

test('App：自定义方法放行，Component 专属键与生命周期大小写错误报错', () => {
  const ok = `
    App({
      globalData: { statusBarHeight: 20 },
      onLaunch() {
        this.init()
      },
      onError(err: any) {
        this._logError(err)
      },
      init() {},
      _logError(err: any) {}
    })
  `
  assert.deepEqual(componentConfig.checkAppConfig(ok), [])

  const bad = `
    App({
      globalData: {},
      methods: {},
      onlaunch() {},
      onShow() {},
      onShow() {}
    })
  `
  const problems = componentConfig.checkAppConfig(bad)
  assert.equal(problems.length, 3)
  assert.ok(problems.some((p: string) => p.includes('App 不支持 Component 专属配置「methods」')))
  assert.ok(problems.some((p: string) => p.includes('生命周期「onlaunch」大小写不正确，应为「onLaunch」')))
  assert.ok(problems.some((p: string) => p.includes('App 配置中重复声明了「onShow」')))
})

test('注释与字符串里的 Page/Component 写法不参与匹配', () => {
  const source = `
    // Component({ methods: {} }) 注释里的旧实现
    /* Page({ methods: {} }) */
    const hint = 'Component({ bad: 1 })'
    Page({
      data: { hint: 'onload' },
      onLoad() {}
    })
  `
  assert.deepEqual(componentConfig.checkPageConfig(source), [])
  assert.deepEqual(componentConfig.checkComponentConfig(source), [])
})

test('全仓库 miniprogram 真实文件全部通过，注入探针能检出', () => {
  const root = path.join(ROOT, 'miniprogram')
  const walk = (dir: string, out: string[] = []): string[] => {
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
  const files = walk(root).filter((f: string) => f.endsWith('.ts'))
  let checked = 0
  for (const file of files) {
    const rel = path.relative(root, file).replace(/\\/g, '/')
    const source = fs.readFileSync(file, 'utf8')
    let problems: string[] = []
    if (rel === 'app.ts') {
      problems = componentConfig.checkAppConfig(source)
    } else if (rel.startsWith('pages/')) {
      problems = componentConfig.checkPageConfig(source)
    } else if (rel.startsWith('components/') || rel.startsWith('custom-tab-bar/')) {
      problems = componentConfig.checkComponentConfig(source)
    } else {
      continue
    }
    checked++
    assert.deepEqual(problems, [], `${rel}: ${problems.join('; ')}`)
  }
  assert.ok(checked >= 30, `应扫描到页面/组件/App 共 ${checked} 个文件`)

  const pageProbe = fs.readFileSync(
    path.join(root, 'pages', 'home', 'index.ts'),
    'utf8'
  )
  const injectedPage = pageProbe.replace('Page({', 'Page({\n  methods: {},\n  onload() {},')
  const pageProblems = componentConfig.checkPageConfig(injectedPage)
  assert.equal(pageProblems.length, 2)

  const compProbe = fs.readFileSync(
    path.join(root, 'components', 'dish-card', 'index.ts'),
    'utf8'
  )
  const injectedComp = compProbe.replace(
    'observers: {',
    'observers: {\n    ghost: function () {},'
  )
  const compProblems = componentConfig.checkComponentConfig(injectedComp)
  assert.equal(compProblems.length, 1)
})
