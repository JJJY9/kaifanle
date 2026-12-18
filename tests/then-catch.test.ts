import { test } from 'node:test'
import assert from 'node:assert/strict'

declare const require: any
declare const __dirname: string

const fs = require('fs')
const path = require('path')
const ROOT = path.resolve(__dirname, '..', '..')
const MINI = path.join(ROOT, 'miniprogram')
const thenCatch = require('../../scripts/then-catch')

function walkTs(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      walkTs(full, out)
    } else if (full.endsWith('.ts')) {
      out.push(full)
    }
  }
  return out
}

test('无拒绝处理的单参 .then 链报错并给出起始行号，多行链算同一条', () => {
  const bad = `
    function a() {
      store.sync(true).then(changed => {
        if (changed) {
          this.load()
        }
      })
    }
  `
  const problems = thenCatch.checkThenChains(bad)
  assert.equal(problems.length, 1)
  assert.ok(problems[0].includes('第 3 行'))
  assert.ok(problems[0].includes('.then()'))

  const multiline = `
    function b() {
      store
        .sync(true)
        .then(() => this.load())
        .then(() => this.done())
    }
  `
  const problemsB = thenCatch.checkThenChains(multiline)
  assert.equal(problemsB.length, 1)
  assert.ok(problemsB[0].includes('第 5 行'))
})

test('.catch() 或双参 .then(ok, err) 放行；只有 .finally() 不能算已处理', () => {
  const ok = `
    function a() {
      load().then(x => use(x)).catch(() => {})
      load().then(x => use(x), () => {})
      load().catch(() => false).then(() => stop())
      load().then(() => stop(), err => log(err))
    }
  `
  assert.deepEqual(thenCatch.checkThenChains(ok), [])

  const onlyFinally = `
    function b() {
      load().then(x => use(x)).finally(() => stop())
    }
  `
  const problems = thenCatch.checkThenChains(onlyFinally)
  assert.equal(problems.length, 1)

  const finallyThenCatch = `
    function c() {
      load().finally(() => stop()).catch(() => {})
    }
  `
  assert.deepEqual(thenCatch.checkThenChains(finallyThenCatch), [])

  const finallyLed = `
    function d() {
      load().finally(() => stop())
    }
  `
  const problemsD = thenCatch.checkThenChains(finallyLed)
  assert.equal(problemsD.length, 1)
  assert.ok(problemsD[0].includes('.finally()'))
})

test('被 await / return / 赋值接收的链视为把拒绝责任交给调用方，不报', () => {
  const src = `
    async function a() {
      const res = await load().then(x => x + 1)
      return res
    }
    function b() {
      return load().then(x => use(x))
    }
    function c() {
      const p = load().then(x => use(x))
      p.catch(() => {})
      const q = load().finally(() => stop())
      q.catch(() => {})
    }
  `
  assert.deepEqual(thenCatch.checkThenChains(src), [])
})

test('注释、字符串、模板里的 .then( 不误报；回调内嵌套的独立链单独判定', () => {
  const safe = `
    // load().then(x => use(x))
    /* load().then(x => use(x)) */
    function a() {
      const text = "load().then(x => use(x))"
      const tpl = \`load().then(\${1})\`
      if (text === tpl) {
        // 比较里的等号不算赋值
      }
    }
  `
  assert.deepEqual(thenCatch.checkThenChains(safe), [])

  const nestedBad = `
    function a() {
      load()
        .then(list => {
          list.fetch().then(detail => show(detail))
        })
        .catch(() => {})
    }
  `
  const problems = thenCatch.checkThenChains(nestedBad)
  assert.equal(problems.length, 1)
  assert.ok(problems[0].includes('第 5 行'))

  const nestedOk = `
    function a() {
      load()
        .then(list => {
          list.fetch().then(detail => show(detail)).catch(() => {})
        })
        .catch(() => {})
    }
  `
  assert.deepEqual(thenCatch.checkThenChains(nestedOk), [])
})

test('仓库 miniprogram 全部 TS 的 .then() 链都已处理拒绝', () => {
  const files = walkTs(MINI)
  let chains = 0
  const problems: string[] = []
  for (const file of files) {
    const source = fs.readFileSync(file, 'utf8')
    chains += thenCatch.countThenChains(source)
    for (const problem of thenCatch.checkThenChains(source)) {
      problems.push(`${path.relative(ROOT, file)}: ${problem}`)
    }
  }
  assert.ok(chains > 0, '应至少扫到若干 .then() 链')
  assert.deepEqual(problems, [])
})
