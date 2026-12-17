import { test } from 'node:test'
import assert from 'node:assert/strict'

declare const require: any
declare const __dirname: string

const fs = require('fs')
const path = require('path')
const ROOT = path.resolve(__dirname, '..', '..')
const wxmlClasses = require('../../scripts/wxml-classes')

const TEST_HOOK_CLASSES = ['home-dish-card', 'wishes-empty', 'recipe-empty']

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

test('extractWxmlClasses 只取静态类名并跳过动态部分与 hover-class="none"', () => {
  const wxml = `
    <!-- <view class="ghost"></view> -->
    <view class="card active" hover-class="pressed" placeholder-class="holder">
      <text class='single two'>内容</text>
      <view class="{{cls}}"></view>
      <view class="chip {{active ? 'on' : ''}}"></view>
      <view class="chip-{{type}}"></view>
      <view hover-class="none"></view>
      <view data-class="not-a-class"></view>
    </view>
  `
  assert.deepEqual(wxmlClasses.extractWxmlClasses(wxml), [
    { attr: 'class', name: 'card' },
    { attr: 'class', name: 'active' },
    { attr: 'hover-class', name: 'pressed' },
    { attr: 'placeholder-class', name: 'holder' },
    { attr: 'class', name: 'single' },
    { attr: 'class', name: 'two' },
    { attr: 'class', name: 'chip' }
  ])
})

test('extractWxssClasses 提取类选择器并忽略注释、at-rule 与属性选择器里的点', () => {
  const wxss = `
    /* .ghost { } */
    .a, .b .c-d, .e_f { color: red; }
    .card.active::after { content: 'x'; }
    [data-x="a.b"] .real { color: blue; }
    @media (min-width: 100px) {
      .in-media { color: green; }
    }
    @keyframes spin {
      from { transform: rotate(0deg); }
      to { transform: rotate(360deg); }
    }
  `
  const classes = wxmlClasses.extractWxssClasses(wxss)
  assert.deepEqual(
    [...classes].sort(),
    ['a', 'active', 'b', 'c-d', 'card', 'e_f', 'in-media', 'real']
  )
  assert.equal(classes.has('ghost'), false)
})

test('checkWxmlClasses 报告缺失样式并豁免测试钩子类名', () => {
  const wxml = `
    <view class="ok missing" hover-class="gone"></view>
    <view class="hook-only"></view>
  `
  const problems = wxmlClasses.checkWxmlClasses(
    wxml,
    ['ok'],
    ['hook-only']
  )
  assert.equal(problems.length, 2)
  assert.ok(problems[0].indexOf('missing') > -1)
  assert.ok(problems[1].indexOf('hover-class="gone"') > -1)
  assert.deepEqual(
    wxmlClasses.checkWxmlClasses(
      wxml,
      new Set(['ok', 'missing', 'gone']),
      ['hook-only']
    ),
    []
  )
})

test('仓库内 WXML 静态类名都能在对应 WXSS 找到定义', () => {
  const appJson = JSON.parse(
    fs.readFileSync(path.join(ROOT, 'miniprogram', 'app.json'), 'utf8')
  )
  const appClasses = wxmlClasses.extractWxssClasses(
    fs.readFileSync(path.join(ROOT, 'miniprogram', 'app.wxss'), 'utf8')
  )
  const files = walk(path.join(ROOT, 'miniprogram'))
  let tokenTotal = 0
  files
    .filter((file: string) => file.endsWith('.wxml'))
    .forEach((file: string) => {
      const rel = path.relative(path.join(ROOT, 'miniprogram'), file).replace(
        /\\/g,
        '/'
      )
      const wxssFile = file.replace(/\.wxml$/, '.wxss')
      const ownClasses = fs.existsSync(wxssFile)
        ? wxmlClasses.extractWxssClasses(fs.readFileSync(wxssFile, 'utf8'))
        : new Set()
      const allowed = rel.startsWith('components/')
        ? ownClasses
        : new Set([...appClasses, ...ownClasses])
      const source = fs.readFileSync(file, 'utf8')
      tokenTotal += wxmlClasses.extractWxmlClasses(source).length
      const problems = wxmlClasses.checkWxmlClasses(
        source,
        allowed,
        TEST_HOOK_CLASSES
      )
      assert.deepEqual(problems, [], `${rel}: ${problems.join('; ')}`)
    })
  assert.ok(tokenTotal > 1000, `静态类名总数异常: ${tokenTotal}`)

  // 豁免清单只能放 mock UI 回归真正用作选择器钩子的类名，不能长期腐化
  const regression = fs.readFileSync(
    path.join(ROOT, 'tests', 'e2e', 'mock-ui-regression.js'),
    'utf8'
  )
  for (const hook of TEST_HOOK_CLASSES) {
    assert.ok(
      regression.indexOf(hook) > -1,
      `TEST_HOOK_CLASSES 中的 ${hook} 已不被 mock-ui-regression.js 引用`
    )
  }
})

test('extractDynamicClassNames 只取结果分支字面量并跳过比较/调用/拼接/静态与 placeholder-class', () => {
  const wxml = `
    <view class="chip {{active ? 'on' : 'off'}} {{busy && 'disabled'}}" hover-class="{{pressed ? 'pressed' : 'none'}}"></view>
    <view class="{{status === 'soldout' ? 'is-soldout' : ''}}"></view>
    <view class="{{list.indexOf('x') > -1 ? 'hit' : 'miss'}}"></view>
    <view class="{{'tag-' + type}} {{prefix + '-x'}} {{fn(a, 'arg')}}"></view>
    <view class="{{cls}} {{map['key']}}"></view>
    <view class='single {{ok ? "yes" : "no"}}'></view>
    <view placeholder-class="{{holder ? 'h' : 'i'}}"></view>
    <view class="{{active ? 'on' : 'off'}}"></view>
    <!-- <view class="{{ghost ? 'ghost' : ''}}"></view> -->
  `
  assert.deepEqual(
    wxmlClasses.extractDynamicClassNames(wxml).map((x: any) => x.name),
    ['on', 'off', 'disabled', 'pressed', 'is-soldout', 'hit', 'miss', 'yes', 'no']
  )
})

test('checkDynamicClasses 报告动态拼出的缺失类名并豁免测试钩子类名', () => {
  const wxml = `
    <view class="ok {{a ? 'ok' : 'missing'}}" hover-class="{{b ? 'hook-only' : 'gone'}}"></view>
  `
  const problems = wxmlClasses.checkDynamicClasses(wxml, ['ok'], ['hook-only'])
  assert.equal(problems.length, 2)
  assert.ok(problems[0].indexOf('missing') > -1)
  assert.ok(problems[0].indexOf("a ? 'ok' : 'missing'") > -1)
  assert.ok(problems[1].indexOf('gone') > -1)
  assert.deepEqual(
    wxmlClasses.checkDynamicClasses(
      wxml,
      new Set(['ok', 'missing', 'gone']),
      ['hook-only']
    ),
    []
  )
})

test('仓库内 WXML 动态类名都能在对应 WXSS 找到定义', () => {
  const appClasses = wxmlClasses.extractWxssClasses(
    fs.readFileSync(path.join(ROOT, 'miniprogram', 'app.wxss'), 'utf8')
  )
  const files = walk(path.join(ROOT, 'miniprogram'))
  let dynamicTotal = 0
  files
    .filter((file: string) => file.endsWith('.wxml'))
    .forEach((file: string) => {
      const rel = path.relative(path.join(ROOT, 'miniprogram'), file).replace(
        /\\/g,
        '/'
      )
      const wxssFile = file.replace(/\.wxml$/, '.wxss')
      const ownClasses = fs.existsSync(wxssFile)
        ? wxmlClasses.extractWxssClasses(fs.readFileSync(wxssFile, 'utf8'))
        : new Set()
      const allowed = rel.startsWith('components/')
        ? ownClasses
        : new Set([...appClasses, ...ownClasses])
      const source = fs.readFileSync(file, 'utf8')
      dynamicTotal += wxmlClasses.extractDynamicClassNames(source).length
      const problems = wxmlClasses.checkDynamicClasses(
        source,
        allowed,
        TEST_HOOK_CLASSES
      )
      assert.deepEqual(problems, [], `${rel}: ${problems.join('; ')}`)
    })
  assert.ok(dynamicTotal > 60, `动态类名总数异常: ${dynamicTotal}`)
})

test('extractScriptClassTokens 从字符串与模板字面量里抽类名 token 并跳过非类名内容', () => {
  const source = `
    const a = 'card active'
    const b = "is-open"
    const c = \`chip \${kind} ready\`
    // 注释里的 'comment-token' 也会被计入（宁多算不漏算）
    const d = 123 + 456
    const e = 'not a class!@#'
  `
  const tokens = wxmlClasses.extractScriptClassTokens(source)
  for (const name of ['card', 'active', 'is-open', 'chip', 'ready']) {
    assert.equal(tokens.has(name), true, `缺少 token: ${name}`)
  }
  assert.equal(tokens.has('!@#'), false)
  assert.equal(tokens.has('not'), true)
})

test('collectWxmlClassNames 合并静态与动态类名', () => {
  const wxml = `
    <view class="card {{busy ? 'is-busy' : ''}}" hover-class="pressed"></view>
  `
  const names = wxmlClasses.collectWxmlClassNames(wxml)
  assert.deepEqual([...names].sort(), ['card', 'is-busy', 'pressed'])
})

test('findUnusedWxssClasses 报告未使用类选择器，复合选择器只报未用部分', () => {
  const wxss = `
    .used { color: red; }
    .chip-row.last { margin: 0; }
    .used.is-on::after { content: 'x'; }
    .dead-a, .used .dead-b { color: blue; }
    @media (min-width: 100px) { .dead-media { color: green; } }
  `
  const unused = wxmlClasses.findUnusedWxssClasses(wxss, [
    'used',
    'chip-row',
    'is-on'
  ])
  assert.deepEqual(unused, ['last', 'dead-a', 'dead-b', 'dead-media'])
  assert.deepEqual(wxmlClasses.findUnusedWxssClasses(wxss, []).length, 7)
})

test('仓库内 WXSS 类选择器都有使用方（无死样式）且定义总量正常', () => {
  const files = walk(path.join(ROOT, 'miniprogram'))
  const scriptTokens = new Set<string>(TEST_HOOK_CLASSES)
  const regression = fs.readFileSync(
    path.join(ROOT, 'tests', 'e2e', 'mock-ui-regression.js'),
    'utf8'
  )
  for (const token of wxmlClasses.extractScriptClassTokens(regression)) {
    scriptTokens.add(token)
  }
  files
    .filter((file: string) => /\.(ts|js)$/.test(file))
    .forEach((file: string) => {
      for (const token of wxmlClasses.extractScriptClassTokens(
        fs.readFileSync(file, 'utf8')
      )) {
        scriptTokens.add(token)
      }
    })
  const namesByWxml = new Map<string, Set<string>>()
  const allNames = new Set<string>()
  files
    .filter((file: string) => file.endsWith('.wxml'))
    .forEach((file: string) => {
      const names: Set<string> = wxmlClasses.collectWxmlClassNames(
        fs.readFileSync(file, 'utf8')
      )
      namesByWxml.set(file, names)
      names.forEach((name: string) => allNames.add(name))
    })
  let definedTotal = 0
  files
    .filter((file: string) => file.endsWith('.wxss'))
    .forEach((file: string) => {
      const rel = path.relative(path.join(ROOT, 'miniprogram'), file).replace(
        /\\/g,
        '/'
      )
      const ownWxml = file.replace(/\.wxss$/, '.wxml')
      const used = new Set<string>(scriptTokens)
      const names =
        rel === 'app.wxss' ? allNames : namesByWxml.get(ownWxml) || new Set()
      names.forEach((name: string) => used.add(name))
      const wxssSource = fs.readFileSync(file, 'utf8')
      definedTotal += wxmlClasses.extractWxssClasses(wxssSource).size
      const unused = wxmlClasses.findUnusedWxssClasses(wxssSource, used)
      assert.deepEqual(unused, [], `${rel}: 未使用类选择器 ${unused.join(', ')}`)
    })
  assert.ok(definedTotal > 1000, `类选择器定义总数异常: ${definedTotal}`)
})
