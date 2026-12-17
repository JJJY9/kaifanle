import { test } from 'node:test'
import assert from 'node:assert/strict'

declare const require: any
declare const __dirname: string

const fs = require('fs')
const path = require('path')
const ROOT = path.resolve(__dirname, '..', '..')
const componentProps = require('../../scripts/component-props')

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

test('extractComponentProperties 提取 properties 字面量键并跳过注释/嵌套/字符串', () => {
  const ts = `
    Component({
      // properties: { fake: { type: String } },
      properties: {
        visible: { type: Boolean, value: false },
        dish: { type: Object, value: null },
        /* title: { type: String }, */
        'actionText': { type: String, value: '' },
        count
      },
      data: { text: '} properties: { nope }' },
      methods: {}
    })
  `
  assert.deepEqual(componentProps.extractComponentProperties(ts), [
    'visible',
    'dish',
    'actionText',
    'count'
  ])
  assert.deepEqual(componentProps.extractComponentProperties('Component({})'), [])
})

test('checkComponentProps 只校验组件属性，内置属性/指令/事件绑定放行', () => {
  const wxml = `
    <dish-card
      wx:for="{{list}}"
      wx:key="id"
      class="card"
      style="color: red"
      id="c1"
      data-id="{{item.id}}"
      mark:foo="1"
      generic:selectable
      dish="{{item}}"
      favorite="{{item.favorite}}"
      bind:select="onTap"
      catch:tap="onTap2"
      capture-bind:touchstart="onTouch"
      mut-bind:add="onAdd"
      bindtap="onTap3"
    />
    <empty-state title="空" desc="没有" actionText="重试" bind:action="onRetry" />
  `
  const components = {
    'dish-card': ['dish', 'showAdd', 'favorite'],
    'empty-state': ['title', 'desc', 'actionText']
  }
  assert.deepEqual(componentProps.checkComponentProps(wxml, components), [])

  const bad = `<dish-card dish="{{item}}" fav="{{item.favorite}}" />`
  const problems = componentProps.checkComponentProps(bad, components)
  assert.equal(problems.length, 1)
  assert.ok(problems[0].indexOf('<dish-card>') > -1)
  assert.ok(problems[0].indexOf('"fav"') > -1)
  assert.ok(problems[0].indexOf('dish, showAdd, favorite') > -1)
})

test('checkComponentProps 未登记的标签与注释内标签跳过', () => {
  const wxml = `
    <!-- <unknown-comp foo="1" /> -->
    <unknown-comp foo="1" />
    <empty-state title="x" />
  `
  assert.deepEqual(
    componentProps.checkComponentProps(wxml, { 'empty-state': ['title'] }),
    []
  )
})

test('findUnusedComponentProps 报出从未传入的声明属性并支持豁免', () => {
  const usages = componentProps.extractComponentUsages(
    `<dish-card dish="{{d}}" /><dish-card dish="{{e}}" /><empty-state />`,
    ['dish-card', 'empty-state']
  )
  const components = {
    'dish-card': ['dish', 'showAdd', 'favorite'],
    'empty-state': ['title']
  }
  const problems = componentProps.findUnusedComponentProps(
    components,
    usages,
    ['dish-card.showAdd']
  )
  assert.equal(problems.length, 2)
  assert.ok(problems[0].indexOf('dish-card 的 properties.favorite') > -1)
  assert.ok(problems[1].indexOf('empty-state 的 properties.title') > -1)
  assert.deepEqual(
    componentProps.findUnusedComponentProps(components, usages, [
      'dish-card.showAdd',
      'dish-card.favorite',
      'empty-state.title'
    ]),
    []
  )
})

test('仓库内自定义组件属性与 WXML 传参一致', () => {
  const mpRoot = path.join(ROOT, 'miniprogram')
  const appJson = JSON.parse(
    fs.readFileSync(path.join(mpRoot, 'app.json'), 'utf8')
  )
  const propsByTag: Record<string, string[]> = {}
  const register = (jsonFile: string, using: Record<string, string>) => {
    Object.keys(using || {}).forEach((name) => {
      const target = using[name]
      const base = target.startsWith('/')
        ? path.join(mpRoot, target)
        : path.resolve(path.dirname(jsonFile), target)
      const tsFile = base + '.ts'
      propsByTag[name] = fs.existsSync(tsFile)
        ? componentProps.extractComponentProperties(fs.readFileSync(tsFile, 'utf8'))
        : []
    })
  }
  register(path.join(mpRoot, 'app.json'), appJson.usingComponents || {})
  walk(mpRoot)
    .filter((f: string) => f.endsWith('.json'))
    .forEach((f: string) => {
      try {
        register(f, JSON.parse(fs.readFileSync(f, 'utf8')).usingComponents || {})
      } catch (e) {
        // 非法 JSON 由 check-project 第 1 节报告
      }
    })
  assert.ok(Object.keys(propsByTag).length >= 4, '未解析到自定义组件属性声明')

  const usages: Array<{ tag: string; attrs: string[] }> = []
  walk(mpRoot)
    .filter((f: string) => f.endsWith('.wxml'))
    .forEach((file: string) => {
      const wxml = fs.readFileSync(file, 'utf8')
      const rel = path.relative(ROOT, file)
      const problems = componentProps.checkComponentProps(wxml, propsByTag)
      assert.deepEqual(problems, [], `${rel}: ${problems.join('; ')}`)
      componentProps
        .extractComponentUsages(wxml, Object.keys(propsByTag))
        .forEach((u: { tag: string; attrs: string[] }) => usages.push(u))
    })
  assert.ok(usages.length >= 40, `自定义组件使用次数异常: ${usages.length}`)

  const allow = ['dish-card.showAdd']
  const unused = componentProps.findUnusedComponentProps(
    propsByTag,
    usages,
    allow
  )
  assert.deepEqual(unused, [], unused.join('; '))
  // 豁免清单必须是真实存在的属性，防止豁免过期残留
  allow.forEach((entry) => {
    const [tag, prop] = entry.split('.')
    assert.ok(
      (propsByTag[tag] || []).indexOf(prop) > -1,
      `豁免项 ${entry} 已不是真实属性，应删掉`
    )
  })
})
