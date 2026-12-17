import { test } from 'node:test'
import assert from 'node:assert/strict'

declare const require: any
declare const __dirname: string

const fs = require('fs')
const path = require('path')
const ROOT = path.resolve(__dirname, '..', '..')
const tsDataRefs = require('../../scripts/ts-data-refs')

test('collectDataFields 收集 data / properties / setData 字面量 / 命名对象 / 赋值', () => {
  const source = `
    const EMPTY_FORM = { name: '', color: '#FF6B35' }
    Page({
      data: {
        count: 0,
        'kebab-key': 1,
        nested: { a: 1 }
      },
      properties: {
        visible: { type: Boolean, value: false }
      },
      methods: {
        onLoad() {
          this.setData({ loading: true, 'dish.name': 'x' })
          this.setData(EMPTY_FORM)
          const patch = { extra: 1 }
          this.setData(patch)
          this.data.assigned = 2
          this.data['bracket'] = 3
        }
      }
    })
  `
  const fields = tsDataRefs.collectDataFields(source)
  for (const key of [
    'count',
    'kebab-key',
    'nested',
    'visible',
    'loading',
    'dish',
    'name',
    'color',
    'assigned',
    'bracket'
  ]) {
    assert.ok(fields.all.has(key), `应收集到字段 ${key}`)
  }
  assert.ok(fields.properties.has('visible'))
  assert.ok(!fields.properties.has('count'))
})

test('checkTsDataRefs 读取已定义字段无问题，拼错字段报错且去重', () => {
  const ok = `
    Page({
      data: { count: 0 },
      onShow() {
        if (this.data.count > 0) {
          this.setData({ loading: true })
        }
      }
    })
  `
  assert.deepEqual(tsDataRefs.checkTsDataRefs(ok), [])

  const bad = `
    Page({
      data: { count: 0 },
      onShow() {
        const a = this.data.cuont
        const b = this.data.cuont + 1
      }
    })
  `
  const problems = tsDataRefs.checkTsDataRefs(bad)
  assert.equal(problems.length, 1)
  assert.ok(/this\.data\.cuont/.test(problems[0]))
})

test('this.properties.X 必须在 properties 声明，data 里的字段不算', () => {
  const source = `
    Component({
      properties: { title: { type: String, value: '' } },
      data: { local: 1 },
      methods: {
        a() {
          return this.properties.title
        },
        b() {
          return this.properties.local
        }
      }
    })
  `
  const problems = tsDataRefs.checkTsDataRefs(source)
  assert.equal(problems.length, 1)
  assert.ok(/this\.properties\.local/.test(problems[0]))
})

test('跳过注释、字符串与模板文本，保留模板表达式 ${this.data.x} 的读取', () => {
  const source = `
    Page({
      data: { name: '' },
      onShow() {
        // this.data.commented
        /* this.data.blocked */
        const s = 'this.data.inString'
        const t = \`this.data.inTemplateText \${this.data.name} \${this.data.missing}\`
        const u = 'http://example.com/' + s + t
      }
    })
  `
  const problems = tsDataRefs.checkTsDataRefs(source)
  assert.equal(problems.length, 1)
  assert.ok(/this\.data\.missing/.test(problems[0]))
  assert.ok(!problems.some((p: string) => /commented|blocked|inString|inTemplateText/.test(p)))
})

test('可选链、括号访问与动态下标', () => {
  const source = `
    Page({
      data: { a: 1, 'dotted.key': 2, which: 'a' },
      onShow() {
        const x = this.data?.a
        const y = this.data['a']
        const z = this.data['dotted.key']
        const w = this.data['ghost']
        const dyn = this.data[this.data.which]
        const dyn2 = this.data[key]
        this.data.a = 5
        this.data['a'] = 6
      }
    })
  `
  const problems = tsDataRefs.checkTsDataRefs(source)
  assert.equal(problems.length, 1)
  assert.ok(/this\.data\.ghost/.test(problems[0]))
})

test('解构读取 const { a, b: c, d = 1 } = this.data 逐项校验', () => {
  const source = `
    Page({
      data: { a: 1, b: 2 },
      onShow() {
        const { a, b: c, d = 1, ...rest } = this.data
        return [a, c, d, rest]
      }
    })
  `
  const problems = tsDataRefs.checkTsDataRefs(source)
  assert.equal(problems.length, 1)
  assert.ok(/this\.data\.d/.test(problems[0]))
})

test('仓库真实页面/组件 TS 全部通过 this.data 读取校验且确有读取', () => {
  const dir = path.join(ROOT, 'miniprogram')
  const tsFiles: string[] = []
  const walk = (d: string) => {
    for (const entry of fs.readdirSync(d, { withFileTypes: true })) {
      const full = path.join(d, entry.name)
      if (entry.isDirectory()) {
        walk(full)
      } else if (full.endsWith('.ts')) {
        tsFiles.push(full)
      }
    }
  }
  walk(dir)
  let reads = 0
  for (const file of tsFiles) {
    const source = fs.readFileSync(file, 'utf8')
    reads += tsDataRefs.extractDataReads(source).length
    const problems = tsDataRefs.checkTsDataRefs(source)
    assert.deepEqual(
      problems,
      [],
      `${path.relative(dir, file)}: ${problems.join('; ')}`
    )
  }
  assert.ok(reads > 500, `应有大量 this.data 读取，实际 ${reads}`)
})
