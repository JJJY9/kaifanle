import { test } from 'node:test'
import assert from 'node:assert/strict'

declare const require: any
declare const __dirname: string

const fs = require('fs')
const path = require('path')
const ROOT = path.resolve(__dirname, '..', '..')
const MINI = path.join(ROOT, 'miniprogram')
const selectorRefs = require('../../scripts/selector-refs')

const QUERY_PAGE = `
  Page({
    async onMakePoster() {
      const canvas: any = await new Promise((resolve, reject) => {
        wx.createSelectorQuery()
          .in(this)
          .select('#poster')
          .fields({ node: true, size: true })
          .exec(res => resolve(res && res[0] && res[0].node))
      })
      return canvas
    }
  })
`
const CANVAS_WXML = `<view class="page">
  <canvas type="2d" id="poster" class="poster-canvas"></canvas>
</view>`

test('extractSelectorCalls 提取选择器查询链上的字面量调用并跳过注释/字符串/正则干扰', () => {
  const calls = selectorRefs.extractSelectorCalls(QUERY_PAGE)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].kind, 'select')
  assert.equal(calls[0].selector, '#poster')
  assert.ok(calls[0].line > 1)

  // 注释与普通字符串、模板文本里的假调用不算
  const fake = `
    // wx.createSelectorQuery().select('#nope')
    /* .select('#nope2') */
    const tip = ".select('#nope3')"
    const tpl = \`文字 .select('#nope4') \${x}\`
    const re = /"/g
    Page({
      go() {
        wx.createSelectorQuery().select('#poster').exec(() => {})
      }
    })
  `
  const fakeCalls = selectorRefs.extractSelectorCalls(fake)
  assert.deepEqual(
    fakeCalls.map((c: any) => c.selector),
    ['#poster']
  )

  // 动态选择器（变量 / 拼接 / 模板插值）无法静态确定，跳过
  const dynamic = `
    wx.createSelectorQuery().select(sel).exec(() => {})
    wx.createSelectorQuery().select('#a' + i).exec(() => {})
    wx.createSelectorQuery().select(\`#item-\${i}\`).exec(() => {})
  `
  assert.deepEqual(selectorRefs.extractSelectorCalls(dynamic), [])

  // 没有 createSelectorQuery 的文件不认 select/selectAll（避免误认其它库的方法），
  // 但 selectComponent 照常提取
  const others = `
    const list = store.select('#not-a-query')
    Component({ tap() { this.selectComponent('#sheet') } })
  `
  assert.deepEqual(
    selectorRefs.extractSelectorCalls(others).map((c: any) => `${c.kind} ${c.selector}`),
    ['selectComponent #sheet']
  )
})

test('extractWxmlNodes 收集静态 id / type 与 class（含 {{ }} 字符串分支）', () => {
  const nodes = selectorRefs.extractWxmlNodes(`
    <canvas type="2d" id="poster" class="poster-canvas"></canvas>
    <view class="row {{active ? 'on' : 'off'}}" id="{{dynamicId}}"></view>
  `)
  assert.equal(nodes.length, 2)
  assert.equal(nodes[0].tag, 'canvas')
  assert.equal(nodes[0].id, 'poster')
  assert.equal(nodes[0].type, '2d')
  assert.ok(nodes[0].classes.has('poster-canvas'))
  // 动态 id 不当作静态 id
  assert.equal(nodes[1].id, '')
  assert.ok(nodes[1].classes.has('row'))
  assert.ok(nodes[1].classes.has('on'))
  assert.ok(nodes[1].classes.has('off'))
})

test('checkSelectorRefs 正常配对不报错', () => {
  assert.deepEqual(selectorRefs.checkSelectorRefs(QUERY_PAGE, CANVAS_WXML), [])
})

test('checkSelectorRefs 检出 WXML 改 id 漏改查询（正反两个方向）', () => {
  const renamed = CANVAS_WXML.replace('id="poster"', 'id="poster2"')
  const problems = selectorRefs.checkSelectorRefs(QUERY_PAGE, renamed)
  assert.equal(problems.length, 2)
  assert.ok(problems.some((p: string) => p.includes('#poster') && p.includes('找不到')))
  assert.ok(problems.some((p: string) => p.includes('id="poster2"') && p.includes('未被同目录 TS')))
})

test('checkSelectorRefs 检出 canvas 缺少 type="2d"', () => {
  const problems = selectorRefs.checkSelectorRefs(
    QUERY_PAGE,
    `<view class="page"><canvas id="poster"></canvas></view>`
  )
  assert.equal(problems.length, 1)
  assert.ok(problems[0].includes('type="2d"'))
})

test('checkSelectorRefs 校验类名选择器与标签名选择器', () => {
  const ts = `
    Page({
      async go() {
        await wx.createSelectorQuery().in(this).select('.poster-canvas').exec(() => {})
        wx.createSelectorQuery().in(this).select('.on').exec(() => {})
        wx.createSelectorQuery().in(this).select('#wrap > view.item').exec(() => {})
        wx.createSelectorQuery().in(this).select('canvas').exec(() => {})
      }
    })
  `
  const wxml = `
    <view id="wrap" class="page {{active ? 'on' : ''}}">
      <canvas type="2d" id="poster" class="poster-canvas"></canvas>
      <view class="item"></view>
    </view>
  `
  // 有 canvas 没被选中 → 反向告警；其余选择器全部命中
  const problems = selectorRefs.checkSelectorRefs(ts, wxml)
  assert.equal(problems.length, 1)
  assert.ok(problems[0].includes('id="poster"'))

  // .poster-wrap 与 .missing 都不存在、tag 不存在 → 各自报错
  const badTs = `
    Page({
      go() {
        wx.createSelectorQuery().select('.poster-wrap').exec(() => {})
        wx.createSelectorQuery().select('.missing').exec(() => {})
        wx.createSelectorQuery().select('scroll-view').exec(() => {})
      }
    })
  `
  const badProblems = selectorRefs.checkSelectorRefs(badTs, wxml)
  assert.ok(badProblems.some((p: string) => p.includes('.poster-wrap')))
  assert.ok(badProblems.some((p: string) => p.includes('.missing')))
  assert.ok(badProblems.some((p: string) => p.includes('<scroll-view>')))
})

test('checkSelectorRefs 标签名与 #id 命中节点不一致时报错', () => {
  const ts = `
    Page({
      go() {
        wx.createSelectorQuery().select('view#poster').exec(() => {})
      }
    })
  `
  const problems = selectorRefs.checkSelectorRefs(ts, CANVAS_WXML)
  assert.ok(problems.some((p: string) => p.includes('期望标签 <view>') && p.includes('<canvas>')))
})

test('checkSelectorRefs 反向检出 2d canvas 缺少静态 id 与死画布', () => {
  const wxml = `
    <view>
      <canvas type="2d" class="a"></canvas>
      <canvas type="2d" id="unused"></canvas>
    </view>
  `
  const ts = `Page({ go() { wx.createSelectorQuery().select('#nothing').exec(() => {}) } })`
  const problems = selectorRefs.checkSelectorRefs(ts, wxml)
  assert.ok(problems.some((p: string) => p.includes('缺少静态 id')))
  assert.ok(problems.some((p: string) => p.includes('id="unused"')))
  assert.ok(problems.some((p: string) => p.includes('#nothing')))
})

test('checkSelectorRefs 跳过伪类/属性片段与 WXML 动态 id 的误报', () => {
  const ts = `
    Page({
      go() {
        wx.createSelectorQuery().select('#poster:first-child').exec(() => {})
        wx.createSelectorQuery().select('#wrap [data-a]').exec(() => {})
      }
    })
  `
  const wxml = `
    <view id="wrap"><canvas type="2d" id="poster"></canvas></view>
  `
  assert.deepEqual(selectorRefs.checkSelectorRefs(ts, wxml), [])

  // WXML 里的 id 是动态绑定的，无法静态确认，不误报缺失
  const dyn = `
    Page({ go() { wx.createSelectorQuery().select('#cube').exec(() => {}) } })
  `
  const dynWxml = `<view id="{{targetId}}" class="box"></view>`
  assert.deepEqual(selectorRefs.checkSelectorRefs(dyn, dynWxml), [])
})

test('checkSelectorRefs 支持 selectComponent / selectAllComponents 选择器', () => {
  const ts = `
    Component({
      tap() {
        this.selectComponent('#sheet')
        this.selectAllComponents('.sheet')
      }
    })
  `
  const wxml = `<view id="sheet" class="sheet"></view>`
  assert.deepEqual(selectorRefs.checkSelectorRefs(ts, wxml), [])
  const bad = selectorRefs.checkSelectorRefs(ts, `<view id="panel"></view>`)
  assert.equal(bad.length, 2)
  assert.ok(bad.some((p: string) => p.includes('#sheet')))
  assert.ok(bad.some((p: string) => p.includes('.sheet')))
})

test('全仓库集成：页面选择器与 WXML 节点一致，改 canvas id 探针可被检出', () => {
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
  const allFiles = walk(MINI)
  let selectorCount = 0
  let canvasCount = 0
  for (const wxmlPath of allFiles.filter(f => f.endsWith('.wxml'))) {
    const tsPath = wxmlPath.replace(/\.wxml$/, '.ts')
    if (!fs.existsSync(tsPath)) {
      continue
    }
    const tsSource = fs.readFileSync(tsPath, 'utf8')
    const wxmlSource = fs.readFileSync(wxmlPath, 'utf8')
    selectorCount += selectorRefs.extractSelectorCalls(tsSource).length
    canvasCount += selectorRefs.extractWxmlNodes(wxmlSource).filter(
      (n: any) => n.tag === 'canvas' && n.type === '2d'
    ).length
    assert.deepEqual(
      selectorRefs.checkSelectorRefs(tsSource, wxmlSource),
      [],
      path.relative(ROOT, wxmlPath)
    )
  }
  assert.ok(selectorCount >= 8, `选择器调用数 ${selectorCount}`)
  assert.equal(selectorCount, canvasCount)

  // 探针：把菜谱页 WXML 的画布 id 改掉，正反两个方向都应报错
  const recipeTs = fs.readFileSync(path.join(MINI, 'pages', 'recipe', 'index.ts'), 'utf8')
  const recipeWxml = fs.readFileSync(path.join(MINI, 'pages', 'recipe', 'index.wxml'), 'utf8')
  const probeWxml = recipeWxml.replace('id="poster"', 'id="posterRenamed"')
  assert.notEqual(probeWxml, recipeWxml)
  const probeProblems = selectorRefs.checkSelectorRefs(recipeTs, probeWxml)
  assert.equal(probeProblems.length, 2)
  assert.ok(probeProblems.some((p: string) => p.includes('#poster')))
  assert.ok(probeProblems.some((p: string) => p.includes('posterRenamed')))
})
