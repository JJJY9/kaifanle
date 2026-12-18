import { test } from 'node:test'
import assert from 'node:assert/strict'

declare const require: any
declare const __dirname: string

const fs = require('fs')
const path = require('path')
const ROOT = path.resolve(__dirname, '..', '..')
const eventDetail = require('../../scripts/component-event-detail')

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

test('extractTriggerEventPayloads 解析 triggerEvent 第二参的顶层键', () => {
  const ts = `
    Component({
      methods: {
        a() {
          // this.triggerEvent('ghost', { ghost: 1 })
          const s = "triggerEvent('fake', { fake: 1 })"
          this.triggerEvent('close')
          this.triggerEvent('select', { dish })
          this.triggerEvent('add', { line: { dishId: 1, qty: 2 }, note: 'x'.trim() && 'ok' })
          this.triggerEvent('quoted', { 'kind': 1, 'name': 'a,b' })
          this.triggerEvent('withOptions', { ok: true }, { bubbles: true })
          this.triggerEvent('dynamic', detail)
          this.triggerEvent('spread', { ...extra, ok: true })
          this.triggerEvent('mixed', { a: 1 })
          this.triggerEvent('mixed', detailVar)
          this.mytriggerEvent('prefix', { bad: 1 })
        },
        b() {
          const payload = { line: { id: 1 }, ok: true }
          this.triggerEvent('viaConst', payload)
        },
        c() {
          const shared = { fromA: 1 }
          this.triggerEvent('union', { a: 1 })
          this.triggerEvent('union', shared)
          this.triggerEvent('twice', { a: 1 })
          this.triggerEvent('twice', { b: 2 })
        }
      }
    })
  `
  const map = eventDetail.extractTriggerEventPayloads(ts)
  assert.deepEqual(map.close, { known: true, keys: [] })
  assert.deepEqual(map.select, { known: true, keys: ['dish'] })
  assert.deepEqual(map.add, { known: true, keys: ['line', 'note'] })
  assert.deepEqual(map.quoted, { known: true, keys: ['kind', 'name'] })
  assert.deepEqual(map.withOptions, { known: true, keys: ['ok'] })
  assert.deepEqual(map.dynamic, { known: false, keys: [] })
  assert.deepEqual(map.spread, { known: false, keys: [] })
  assert.deepEqual(map.mixed, { known: false, keys: [] })
  assert.deepEqual(map.viaConst, { known: true, keys: ['line', 'ok'] })
  assert.deepEqual(map.twice, { known: true, keys: ['a', 'b'] })
  assert.deepEqual(map.union, { known: true, keys: ['a', 'fromA'] })
  assert.equal(map.ghost, undefined)
  assert.equal(map.fake, undefined)
  assert.equal(map.prefix, undefined)
})

test('extractDetailReads 支持点号、可选链、下标、解构与 detail 别名', () => {
  const body = `
    {
      const dish = e.detail && e.detail.dish
      const name = e.detail?.dish?.name
      const line = e && e.detail && e.detail.line
      const qty = line.qty
      const sort = e.detail['sort']
      const { filter: f, rating } = e.detail || {}
      const d = (e && e.detail) || {}
      const a = d.note
      const b = d['tag']
      const { extra } = d
      return [dish, name, line, qty, sort, f, rating, a, b, extra]
    }
  `
  const keys = Array.from(eventDetail.extractDetailReads(body) as Set<string>).sort()
  // line.qty 不能被当成 detail.qty（line 只是 detail.line 的取值结果）
  assert.deepEqual(keys, ['dish', 'extra', 'filter', 'line', 'note', 'rating', 'sort', 'tag'])
})

test('extractComponentEventBindings 取组件标签上的冒号绑定并跳过动态处理函数', () => {
  const wxml = `
    <!-- <dish-card bind:add="onGhost" /> -->
    <dish-card bind:select="onTap" bind:favorite="onFav" />
    <dish-card
      bind:add="onAdd"
      catch:recipe="onRecipe"
      bind:tap="{{dynamicHandler}}"
      data-id="1"
    />
    <view bindtap="onNative"></view>
  `
  assert.deepEqual(eventDetail.extractComponentEventBindings(wxml, 'dish-card'), [
    { event: 'select', handler: 'onTap' },
    { event: 'favorite', handler: 'onFav' },
    { event: 'add', handler: 'onAdd' },
    { event: 'recipe', handler: 'onRecipe' }
  ])
  const natives = eventDetail.extractNativeEventHandlers(wxml)
  assert.ok(natives.has('onNative'))
  assert.ok(!natives.has('onTap'))
})

test('checkComponentEventDetails 拦截读取组件未提供的 detail 字段', () => {
  const components = {
    'sku-sheet': {
      close: { known: true, keys: [] },
      add: { known: true, keys: ['line'] }
    },
    'empty-state': { action: { known: true, keys: [] } }
  }
  const wxml = `
    <sku-sheet bind:add="onSkuAdd" bind:close="onSkuClose"></sku-sheet>
    <empty-state bind:action="onRetry"></empty-state>
  `
  const badTs = `
    Page({
      onSkuAdd(e: any) {
        const line = e && e.detail && e.detail.line
        const qty = e.detail.qty
        this.add(line, qty)
      },
      onSkuClose() {
        this.setData({ skuVisible: false })
      },
      onRetry() {
        this.load()
      }
    })
  `
  const problems = eventDetail.checkComponentEventDetails(wxml, badTs, components)
  assert.equal(problems.length, 1)
  assert.ok(problems[0].indexOf('bind:add') > -1)
  assert.ok(problems[0].indexOf('detail.qty') > -1)
  assert.ok(problems[0].indexOf('line') > -1)

  const goodTs = `
    Page({
      onSkuAdd(e: any) {
        const line = e && e.detail && e.detail.line
        if (!line || !line.dishId) return
        this.add(line)
      },
      onSkuClose() {
        this.setData({ skuVisible: false })
      },
      onRetry() {
        this.load()
      }
    })
  `
  assert.deepEqual(eventDetail.checkComponentEventDetails(wxml, goodTs, components), [])

  // detail 为空的事件里读字段也算失配
  const closeTs = `
    Page({
      onSkuAdd(e: any) { this.add(e.detail.line) },
      onSkuClose(e: any) { if (e.detail.closed) this.close() },
      onRetry() { this.load() }
    })
  `
  const closeProblems = eventDetail.checkComponentEventDetails(wxml, closeTs, components)
  assert.equal(closeProblems.length, 1)
  assert.ok(closeProblems[0].indexOf('detail.closed') > -1)
  assert.ok(closeProblems[0].indexOf('只有：无') > -1)
})

test('checkComponentEventDetails 对未知载荷、未触发事件与原生绑定处理函数放行', () => {
  const components = {
    'dish-card': {
      select: { known: true, keys: ['dish'] },
      add: { known: false, keys: [] }
    }
  }
  const wxml = `
    <dish-card bind:select="onDishTap" bind:add="onQuickAdd" bind:unknown="onGhost"></dish-card>
    <input bindinput="onDishTap" />
  `
  const ts = `
    Page({
      onDishTap(e: any) {
        // 同一处理函数也绑在原生 input 上，e.detail.value 来自内置组件，跳过
        this.setData({ keyword: e.detail.value })
      },
      onQuickAdd(e: any) {
        // add 的载荷是变量，静态未知，跳过
        this.quickAdd(e.detail.anything)
      },
      onGhost(e: any) {
        // 事件本身未触发由 8.8 节报告，这里跳过
        this.ghost(e.detail.whatever)
      }
    })
  `
  assert.deepEqual(
    eventDetail.checkComponentEventDetails(wxml, ts, components),
    []
  )
})

test('仓库内全部页面 WXML 的组件事件 detail 读取校验通过', () => {
  const components: Record<string, any> = {}
  const files = walk(path.join(ROOT, 'miniprogram'))
  for (const file of files.filter((f: string) => f.endsWith('.json'))) {
    let json: any
    try {
      json = JSON.parse(fs.readFileSync(file, 'utf8'))
    } catch (e) {
      continue
    }
    if (!json || json.component !== true) {
      continue
    }
    const tsFile = file.replace(/\.json$/, '.ts')
    if (!fs.existsSync(tsFile)) {
      continue
    }
    components[path.dirname(file)] = eventDetail.extractTriggerEventPayloads(
      fs.readFileSync(tsFile, 'utf8')
    )
  }
  const miniRoot = path.join(ROOT, 'miniprogram')
  const appJson = JSON.parse(
    fs.readFileSync(path.join(miniRoot, 'app.json'), 'utf8')
  )
  const globalComponents = appJson.usingComponents || {}
  let bindingTotal = 0
  const wxmlFiles = files.filter((f: string) =>
    f.startsWith(miniRoot) && f.endsWith('.wxml')
  )
  for (const file of wxmlFiles) {
    const jsonPath = file.replace(/\.wxml$/, '.json')
    const own = fs.existsSync(jsonPath)
      ? JSON.parse(fs.readFileSync(jsonPath, 'utf8')).usingComponents || {}
      : {}
    const declared = Object.assign({}, globalComponents, own)
    const bindable: Record<string, any> = {}
    for (const tag of Object.keys(declared)) {
      const target = String(declared[tag] || '')
      if (!target) {
        continue
      }
      const clean = target.replace(/\.(ts|js|json|wxml|wxss)$/, '')
      const base = clean.startsWith('/')
        ? path.join(miniRoot, clean)
        : path.resolve(path.dirname(file), clean)
      const dir = path.dirname(base)
      if (components[dir]) {
        bindable[tag] = components[dir]
      }
    }
    if (!Object.keys(bindable).length) {
      continue
    }
    const wxml = fs.readFileSync(file, 'utf8')
    const tsFile = file.replace(/\.wxml$/, '.ts')
    const ts = fs.existsSync(tsFile) ? fs.readFileSync(tsFile, 'utf8') : ''
    bindingTotal += eventDetail.countComponentEventDetailBindings(wxml, bindable)
    const problems = eventDetail.checkComponentEventDetails(wxml, ts, bindable)
    assert.deepEqual(
      problems,
      [],
      `${path.relative(ROOT, file)}: ${problems.join('; ')}`
    )
  }
  assert.ok(bindingTotal > 30, `应扫描到大量组件事件绑定，实际 ${bindingTotal}`)
})
