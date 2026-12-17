import { test } from 'node:test'
import assert from 'node:assert/strict'

declare const require: any
declare const __dirname: string

const fs = require('fs')
const path = require('path')
const ROOT = path.resolve(__dirname, '..', '..')
const tsMethodRefs = require('../../scripts/ts-method-refs')

test('Page 方法/字段/赋值字段与内置成员放行，拼错的方法调用与成员读取报错且去重', () => {
  const ok = `
    Page({
      data: { count: 0 },
      _seq: 0,
      onLoad() {
        this._timer = 0
        this._seq++
        this.load()
        this.setData({ count: 1 })
        this.data.count = 2
      },
      async load() {
        const seq = ++this._seq
        this._timer = seq
        return seq
      }
    })
  `
  assert.deepEqual(tsMethodRefs.checkTsMethodRefs(ok), [])

  const bad = `
    Page({
      data: { count: 0 },
      onShow() {
        this.laod()
        this.laod()
        const t = this._missing
        this.load()
      },
      load() {}
    })
  `
  const problems = tsMethodRefs.checkTsMethodRefs(bad)
  assert.equal(problems.length, 2)
  assert.ok(problems.some((p: string) => /调用了 this\.laod\(\)/.test(p)))
  assert.ok(problems.some((p: string) => /引用了 this\._missing/.test(p)))
})

test('Component：methods / 生命周期 / properties 可用，data 字段不能当 this 字段读', () => {
  const source = `
    Component({
      properties: {
        visible: { type: Boolean, value: false },
        'kebab-name': { type: String, value: '' }
      },
      data: { local: 1 },
      attached() {
        this.reset()
        this.triggerEvent('ready')
      },
      methods: {
        reset() {
          const v = this.visible
          const k = this['kebab-name']
          return v && k
        },
        broken() {
          return this.local
        }
      }
    })
  `
  const problems = tsMethodRefs.checkTsMethodRefs(source)
  assert.equal(problems.length, 1)
  assert.ok(/this\.local/.test(problems[0]))
})

test('Component observers 的 function 表达式按实例方法校验，拼错方法报错', () => {
  const ok = `
    Component({
      observers: {
        'visible, dish': function (visible: boolean, dish: any) {
          if (visible && dish) {
            this.reset(dish)
          }
        }
      },
      methods: {
        reset(dish: any) {}
      }
    })
  `
  assert.deepEqual(tsMethodRefs.checkTsMethodRefs(ok), [])

  const bad = `
    Component({
      observers: {
        'visible, dish': function (visible: boolean) {
          this.resett()
        }
      },
      methods: {
        reset() {}
      }
    })
  `
  const problems = tsMethodRefs.checkTsMethodRefs(bad)
  assert.equal(problems.length, 1)
  assert.ok(/this\.resett/.test(problems[0]))
})

test('箭头函数继承实例 this 照常校验；嵌套对象方法简写与非箭头回调的 this 跳过', () => {
  const source = `
    Page({
      data: { list: [] as any[] },
      onShow() {
        this.data.list.forEach(item => {
          this.handle(item)
        })
        this.other()
      },
      confirm() {
        wx.showModal({
          title: 't',
          success: (res) => {
            if (res.confirm) {
              this.other()
            }
          }
        })
        wx.showModal({
          title: 't',
          success() {
            this.notAPageMethod()
          }
        })
        const fn = function () {
          this.alsoNotAPageMethod()
        }
        this.data.list.map(function (x) {
          return function () {
            this.nestedAlien()
          }
        })
        fn()
      },
      handle(item: any) {},
      other() {}
    })
  `
  const problems = tsMethodRefs.checkTsMethodRefs(source)
  assert.equal(problems.length, 0, problems.join('; '))
})

test('this.X = 复合赋值 / 自增 / 括号赋值目标不算读取且定义字段，静态括号读取校验', () => {
  const source = `
    Page({
      data: {},
      onLoad() {
        this._busy = false
        this._timer += 1
        this._count++
        ++this._count2
        this['_dyn'] = 1
        this._busy = true
        const a = this['_dyn']
        const b = this['ghost']
        const c = this[this.data.key]
      }
    })
  `
  const problems = tsMethodRefs.checkTsMethodRefs(source)
  assert.equal(problems.length, 1)
  assert.ok(/this\.ghost/.test(problems[0]))
})

test('解构 const { a, b: c } = this 逐项校验', () => {
  const source = `
    Page({
      onShow() {
        const { load, missing, other: alias = 1, ...rest } = this
        return [load, missing, alias, rest]
      },
      load() {},
      other() {}
    })
  `
  const problems = tsMethodRefs.checkTsMethodRefs(source)
  assert.equal(problems.length, 1)
  assert.ok(/this\.missing/.test(problems[0]))
})

test('跳过注释、字符串与模板文本，保留模板表达式 ${this.x} 的校验', () => {
  const source = `
    Page({
      data: { name: '' },
      onShow() {
        // this.commented()
        /* this.blocked() */
        const s = 'this.inString()'
        const t = \`this.inTemplateText \${this.data.name} \${this.missingCall()}\`
        const u = 'http://example.com/' + s + t
      }
    })
  `
  const problems = tsMethodRefs.checkTsMethodRefs(source)
  assert.equal(problems.length, 1)
  assert.ok(/this\.missingCall/.test(problems[0]))
  assert.ok(!problems.some((p: string) => /commented|blocked|inString|inTemplateText/.test(p)))
})

test('带返回类型标注（含对象类型字面量）的方法仍能识别并校验方法体', () => {
  const source = `
    Page({
      async load(): Promise<void> {
        this.render()
        this.typo1()
      },
      currentSlot(): { meal: string; date: string } {
        this.typo2()
        return { meal: 'lunch', date: '' }
      },
      applySlot(meal: string): any[] {
        this.render()
        return [this.data.x]
      },
      data: { x: 1 },
      render() {}
    })
  `
  const problems = tsMethodRefs.checkTsMethodRefs(source)
  assert.equal(problems.length, 2)
  assert.ok(problems.some((p: string) => /this\.typo1/.test(p)))
  assert.ok(problems.some((p: string) => /this\.typo2/.test(p)))
})

test('非 Page/Component 文件（store / 工具模块）不校验', () => {
  const source = `
    export class Cart {
      add() {
        this.items.push(1)
        this.persist()
      }
    }
  `
  assert.deepEqual(tsMethodRefs.checkTsMethodRefs(source), [])
})

test('仓库真实页面/组件 TS 全部通过 this 成员校验且确有引用', () => {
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
  let files = 0
  let refs = 0
  for (const file of tsFiles) {
    const source = fs.readFileSync(file, 'utf8')
    const info = tsMethodRefs.collectMethodRefs(source)
    if (!info.kind) {
      continue
    }
    files++
    refs += info.refs.length
    const problems = tsMethodRefs.checkTsMethodRefs(source)
    assert.deepEqual(
      problems,
      [],
      `${path.relative(dir, file)}: ${problems.join('; ')}`
    )
  }
  assert.ok(files >= 29, `应识别到全部页面/组件文件，实际 ${files}`)
  assert.ok(refs > 1500, `应有大量 this 成员引用，实际 ${refs}`)
})
