import { test } from 'node:test'
import assert from 'node:assert/strict'

declare const require: any
declare const __dirname: string

const fs = require('fs')
const path = require('path')
const ROOT = path.resolve(__dirname, '..', '..')
const componentRefs = require('../../scripts/component-refs')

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

test('extractTriggeredEvents 只取 triggerEvent 的事件名并去重保序', () => {
  const source = `
    // this.triggerEvent('ghost')
    /* this.triggerEvent('ghost2') */
    this.triggerEvent('select', { id })
    this.triggerEvent("add")
    this.triggerEvent( 'select' )
    this.emit('notEvent')
  `
  assert.deepEqual(componentRefs.extractTriggeredEvents(source), [
    'select',
    'add'
  ])
})

test('checkComponentEvents 校验自定义组件绑定的事件确实被触发', () => {
  const wxml = `
    <!-- <dish-card bind:ghost="onGhost" /> -->
    <dish-card
      bind:select="onSelect"
      catch:add="onAdd"
      capture-bind:recipe="onRecipe"
      bind:FAVORITE="onFav"
      bindtap="onNative"
    />
    <empty-state bind:action="onRetry" />
    <unknown-comp bind:whatever="onX" />
  `
  const components = {
    'dish-card': ['select', 'add', 'recipe', 'favorite'],
    'empty-state': new Set(['action'])
  }
  assert.deepEqual(componentRefs.checkComponentEvents(wxml, components), [])
  const problems = componentRefs.checkComponentEvents(wxml, {
    'dish-card': ['select', 'add']
  })
  assert.equal(problems.length, 2)
  assert.ok(problems.some(item => item.indexOf('bind:recipe') > -1))
  assert.ok(problems.some(item => item.indexOf('bind:FAVORITE') > -1))
  assert.ok(problems[0].indexOf('select/add') > -1)
})

test('findPageQueries 提取跳转字面量里的 query 参数，跳过注释与动态路由', () => {
  const files = [
    {
      rel: 'pages/home/index.ts',
      source: [
        "// wx.navigateTo({ url: '/pages/recipe/index?ghost=1' })",
        'wx.navigateTo({ url: `/pages/recipe/index?id=${dish.id}&meal=${meal}` })',
        "wx.navigateTo({ url: '/pages/recipe/index?id=' + id })",
        "wx.navigateTo({ url: `/pages/checkout/index?meal=${m}&date=${d}&meal=${again}` })",
        "wx.navigateTo({ url: `/pages/${x}/index?id=1` })",
        "wx.navigateTo({ url: '/pages/orders/index' })"
      ].join('\n')
    }
  ]
  const queries = componentRefs.findPageQueries(files)
  assert.deepEqual(queries, [
    {
      route: '/pages/recipe/index',
      params: ['id', 'meal'],
      from: 'pages/home/index.ts'
    },
    {
      route: '/pages/recipe/index',
      params: ['id'],
      from: 'pages/home/index.ts'
    },
    {
      route: '/pages/checkout/index',
      params: ['meal', 'date'],
      from: 'pages/home/index.ts'
    }
  ])
})

test('extractPageReadParams 只统计 onLoad 函数体里读取的参数', () => {
  const source = `
    Page({
      onLoad(options: any) {
        this.id = options.id || ''
        const { meal, name: preset } = options
        const from = options['from']
        this.init()
      },
      init() {
        this.load(optionsFromOtherScope)
      },
      load(options?: { silent?: boolean }) {
        return Boolean(options && options.silent && options.extra)
      }
    })
  `
  assert.deepEqual(
    componentRefs.extractPageReadParams(source).sort(),
    ['from', 'id', 'meal', 'name']
  )
  assert.deepEqual(componentRefs.extractPageReadParams('Page({ data: {} })'), [])
})

test('checkPageParams 报告页面 onLoad 未读取的 query 参数', () => {
  const queries = [
    { route: '/pages/kitchen/index', params: ['meal', 'ghost'], from: 'a.ts' },
    { route: '/pages/unknown/index', params: ['x'], from: 'a.ts' }
  ]
  const readers = {
    '/pages/kitchen/index': new Set(['meal', 'filter'])
  }
  const problems = componentRefs.checkPageParams(queries, readers)
  assert.equal(problems.length, 1)
  assert.ok(problems[0].indexOf('ghost') > -1)
  assert.ok(problems[0].indexOf('a.ts') > -1)
})

test('仓库内自定义组件事件绑定与页面 query 参数校验通过', () => {
  const appJson = JSON.parse(
    fs.readFileSync(path.join(ROOT, 'miniprogram', 'app.json'), 'utf8')
  )
  const globalComponents = appJson.usingComponents || {}
  const files = walk(path.join(ROOT, 'miniprogram'))
  const componentEvents: Record<string, string[]> = {}
  files
    .filter((file: string) => file.endsWith('.json'))
    .forEach((file: string) => {
      let json: any
      try {
        json = JSON.parse(fs.readFileSync(file, 'utf8'))
      } catch (e) {
        return
      }
      if (!json || json.component !== true) {
        return
      }
      const tsFile = file.replace(/\.json$/, '.ts')
      if (!fs.existsSync(tsFile)) {
        return
      }
      componentEvents[path.dirname(file)] = componentRefs.extractTriggeredEvents(
        fs.readFileSync(tsFile, 'utf8')
      )
    })
  let bindingTotal = 0
  files
    .filter((file: string) => file.endsWith('.wxml'))
    .forEach((file: string) => {
      const jsonPath = file.replace(/\.wxml$/, '.json')
      let ownComponents = {}
      if (fs.existsSync(jsonPath)) {
        ownComponents =
          JSON.parse(fs.readFileSync(jsonPath, 'utf8')).usingComponents || {}
      }
      const declared = Object.assign({}, globalComponents, ownComponents)
      const bindable: Record<string, string[]> = {}
      Object.keys(declared).forEach((tag: string) => {
        const target = String(declared[tag] || '')
        if (!target) {
          return
        }
        const base = target.startsWith('/')
          ? path.join(ROOT, 'miniprogram', target)
          : path.resolve(path.dirname(file), target)
        const dir = path.dirname(base.replace(/\.(ts|js|json|wxml|wxss)$/, ''))
        if (componentEvents[dir]) {
          bindable[tag] = componentEvents[dir]
        }
      })
      const source = fs.readFileSync(file, 'utf8')
      Object.keys(bindable).forEach((tag: string) => {
        bindingTotal += componentRefs.extractComponentBindings(source, tag)
          .length
      })
      const problems = componentRefs.checkComponentEvents(source, bindable)
      assert.deepEqual(
        problems,
        [],
        `${path.relative(ROOT, file)}: ${problems.join('; ')}`
      )
    })
  assert.ok(bindingTotal > 30, `自定义组件事件绑定总数异常: ${bindingTotal}`)

  const readers: Record<string, string[]> = {}
  ;(appJson.pages || []).forEach((page: string) => {
    const tsFile = path.join(ROOT, 'miniprogram', page + '.ts')
    if (fs.existsSync(tsFile)) {
      readers['/' + page] = componentRefs.extractPageReadParams(
        fs.readFileSync(tsFile, 'utf8')
      )
    }
  })
  const queries = componentRefs.findPageQueries(
    files
      .filter(
        (file: string) =>
          /\.(ts|js|wxml)$/.test(file) && !file.endsWith('.d.ts')
      )
      .map((file: string) => ({
        rel: path.relative(path.join(ROOT, 'miniprogram'), file),
        source: fs.readFileSync(file, 'utf8')
      }))
  )
  assert.ok(queries.length > 20, `带 query 的跳转数量异常: ${queries.length}`)
  const queryProblems = componentRefs.checkPageParams(queries, readers)
  assert.deepEqual(queryProblems, [], queryProblems.join('; '))
})
