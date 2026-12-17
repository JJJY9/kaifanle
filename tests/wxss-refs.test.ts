import { test } from 'node:test'
import assert from 'node:assert/strict'

declare const require: any
declare const __dirname: string

const fs = require('fs')
const path = require('path')
const ROOT = path.resolve(__dirname, '..', '..')
const wxssRefs = require('../../scripts/wxss-refs')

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

test('extractCssVarDefs 提取自定义属性声明并跳过注释与 var() 引用', () => {
  const wxss = `
    /* --ghost: red; */
    page {
      --bg: #FFFDF6;
      --shadow: 8rpx 8rpx 0 var(--ink);
      --font-display: 'SmileySans', sans-serif;
    }
    .a { color: var(--bg); --local_1: blue; }
  `
  const defs = wxssRefs.extractCssVarDefs(wxss)
  assert.deepEqual([...defs].sort(), ['--bg', '--font-display', '--local_1', '--shadow'])
  // `: ` 形式的伪类/选择器不能误判
  const noDefs = wxssRefs.extractCssVarDefs('.card--x:hover { color: red; }')
  assert.deepEqual([...noDefs], [])
})

test('extractCssVarRefs 识别 fallback 与嵌套 var() 并跳过注释', () => {
  const wxss = `
    /* var(--ghost) */
    .a {
      color: var(--ink);
      background: var(--surface, #fff);
      border-color: var(--a, var(--b));
    }
  `
  assert.deepEqual(wxssRefs.extractCssVarRefs(wxss), [
    { name: '--ink', hasFallback: false },
    { name: '--surface', hasFallback: true },
    { name: '--a', hasFallback: true },
    { name: '--b', hasFallback: false }
  ])
})

test('extractKeyframes 与 extractAnimationRefs 解析简写/长写并过滤关键字', () => {
  const wxss = `
    /* @keyframes ghost { from {} to {} } */
    @keyframes skeleton-pulse { from { opacity: 0.4; } to { opacity: 1; } }
    @-webkit-keyframes legacy { from {} to {} }
    .a {
      animation: skeleton-pulse 1.1s ease-in-out infinite;
      -webkit-animation: legacy 0.2s linear;
    }
    .b {
      animation-name: pulse, fade-in;
      animation: none;
      animation: 1s linear;
      animation: var(--anim) 1s;
      animation: sheet-in 0.22s cubic-bezier(0.2, 1.2, 0.4, 1);
    }
  `
  assert.deepEqual(
    [...wxssRefs.extractKeyframes(wxss)].sort(),
    ['legacy', 'skeleton-pulse']
  )
  assert.deepEqual(wxssRefs.extractAnimationRefs(wxss), [
    'skeleton-pulse',
    'legacy',
    'pulse',
    'fade-in',
    'sheet-in'
  ])
})

test('checkWxssVars 只报告无 fallback 的未定义引用且按名去重', () => {
  const wxss = `
    .a {
      color: var(--ink);
      border-color: var(--missing);
      background: var(--also-missing, #fff);
      box-shadow: var(--missing) var(--ink-2);
    }
  `
  const problems = wxssRefs.checkWxssVars(wxss, ['--ink', '--ink-2'])
  assert.equal(problems.length, 1)
  assert.ok(problems[0].indexOf('--missing') > -1)
  assert.deepEqual(
    wxssRefs.checkWxssVars(wxss, new Set(['--ink', '--ink-2', '--missing'])),
    []
  )
})

test('checkWxssAnimations 与 findUnusedKeyframes 双向校验动画引用', () => {
  const wxss = `
    @keyframes used { from { opacity: 0; } to { opacity: 1; } }
    @keyframes dead { from { opacity: 0; } to { opacity: 1; } }
    .a { animation: used 0.2s ease-out, gone 0.1s linear; }
  `
  const problems = wxssRefs.checkWxssAnimations(wxss, ['used'])
  assert.equal(problems.length, 1)
  assert.ok(problems[0].indexOf('gone') > -1)
  assert.deepEqual(
    wxssRefs.checkWxssAnimations(wxss, ['used', 'gone']),
    []
  )
  const unused = wxssRefs.findUnusedKeyframes(
    wxss,
    wxssRefs.extractAnimationRefs(wxss)
  )
  assert.equal(unused.length, 1)
  assert.ok(unused[0].indexOf('dead') > -1)
  assert.deepEqual(
    wxssRefs.findUnusedKeyframes(wxss, ['used', 'dead', 'gone']),
    []
  )
})

test('仓库内 WXSS 的 var() 与 animation 引用都能在当前作用域找到定义', () => {
  const miniRoot = path.join(ROOT, 'miniprogram')
  const files = walk(miniRoot)
  const appWxss = fs.readFileSync(path.join(miniRoot, 'app.wxss'), 'utf8')
  const appVars = wxssRefs.extractCssVarDefs(appWxss)
  const appKeyframes = wxssRefs.extractKeyframes(appWxss)
  const isComponent = (rel: string): boolean =>
    rel.startsWith('components/') || rel.startsWith('custom-tab-bar/')
  const wxssFiles = files.filter((f: string) => f.endsWith('.wxss'))
  const pageAnimationRefs = new Set<string>()
  wxssFiles.forEach((file: string) => {
    const rel = path.relative(miniRoot, file).replace(/\\/g, '/')
    if (isComponent(rel)) {
      return
    }
    for (const name of wxssRefs.extractAnimationRefs(
      fs.readFileSync(file, 'utf8')
    )) {
      pageAnimationRefs.add(name)
    }
  })
  let varRefTotal = 0
  let animRefTotal = 0
  wxssFiles.forEach((file: string) => {
    const rel = path.relative(miniRoot, file).replace(/\\/g, '/')
    const source = fs.readFileSync(file, 'utf8')
    const ownVars = wxssRefs.extractCssVarDefs(source)
    const ownKeyframes = wxssRefs.extractKeyframes(source)
    varRefTotal += wxssRefs.extractCssVarRefs(source).length
    animRefTotal += wxssRefs.extractAnimationRefs(source).length
    const availableVars = new Set([...appVars, ...ownVars])
    assert.deepEqual(
      wxssRefs.checkWxssVars(source, availableVars),
      [],
      `${rel}: var() 引用未定义`
    )
    const availableKeyframes = isComponent(rel)
      ? ownKeyframes
      : new Set([...appKeyframes, ...ownKeyframes])
    assert.deepEqual(
      wxssRefs.checkWxssAnimations(source, availableKeyframes),
      [],
      `${rel}: animation 引用未定义`
    )
    const usedNames =
      rel === 'app.wxss'
        ? pageAnimationRefs
        : wxssRefs.extractAnimationRefs(source)
    assert.deepEqual(
      wxssRefs.findUnusedKeyframes(source, usedNames),
      [],
      `${rel}: 存在未使用的 @keyframes`
    )
  })
  assert.ok(varRefTotal > 0, `WXSS 中 var() 引用总数异常: ${varRefTotal}`)
  assert.ok(animRefTotal > 0, `WXSS 中 animation 引用总数异常: ${animRefTotal}`)
})
