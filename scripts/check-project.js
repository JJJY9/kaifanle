#!/usr/bin/env node
/**
 * 项目自检脚本：JSON 合法性、页面/组件文件完整性、WXML 标签配对。
 * 用法：node scripts/check-project.js
 */
const fs = require('fs')
const path = require('path')

const ROOT = path.join(__dirname, '..', 'miniprogram')
const errors = []
const warnings = []

function walk(dir, out = []) {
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

const files = walk(ROOT)

// 1. JSON 全部可解析
for (const file of files.filter(f => f.endsWith('.json'))) {
  try {
    JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch (e) {
    errors.push(`${path.relative(ROOT, file)}: JSON 解析失败 - ${e.message}`)
  }
}

// 2. app.json 页面四件套齐全
const appJson = JSON.parse(fs.readFileSync(path.join(ROOT, 'app.json'), 'utf8'))
const exts = ['.ts', '.wxml', '.wxss', '.json']
for (const page of appJson.pages || []) {
  for (const ext of exts) {
    if (!fs.existsSync(path.join(ROOT, page + ext))) {
      errors.push(`页面缺少文件: ${page}${ext}`)
    }
  }
}

// 2.5 sitemap 中的页面必须存在于 app.json，action 合法并保留 allow * 兜底
const sitemapRel = appJson.sitemapLocation || 'sitemap.json'
const sitemapPath = path.join(ROOT, sitemapRel)
if (!fs.existsSync(sitemapPath)) {
  errors.push(`缺少 sitemap 文件: ${sitemapRel}`)
} else {
  let sitemap = null
  try {
    sitemap = JSON.parse(fs.readFileSync(sitemapPath, 'utf8'))
  } catch (e) {
    errors.push(`sitemap 解析失败: ${e.message}`)
  }
  if (sitemap) {
    const pages = new Set(appJson.pages || [])
    const rules = Array.isArray(sitemap.rules) ? sitemap.rules : []
    if (!rules.length) {
      errors.push('sitemap 没有任何规则')
    }
    rules.forEach((rule, index) => {
      const page = rule && rule.page
      if (!page) {
        errors.push(`sitemap 第 ${index + 1} 条规则缺少 page`)
        return
      }
      if (page !== '*' && !pages.has(page)) {
        errors.push(`sitemap 引用了不存在的页面: ${page}`)
      }
      if (rule.action !== 'allow' && rule.action !== 'disallow') {
        errors.push(`sitemap 规则 action 非法: ${page} -> ${rule.action}`)
      }
    })
    if (
      !rules.some(
        rule => rule && rule.page === '*' && rule.action === 'allow'
      )
    ) {
      warnings.push('sitemap 建议以 allow * 兜底，避免未列出的页面不可索引')
    }
  }
}

// 2.6 tabBar 配置：pagePath 已在 pages 注册、图标文件存在、list 数量合法
const wxmlTags = require('./wxml-tags')
for (const problem of wxmlTags.checkTabBar(
  appJson.tabBar,
  appJson.pages || [],
  rel => fs.existsSync(path.join(ROOT, rel))
)) {
  errors.push(problem)
}

// 3. usingComponents 指向的组件文件存在
for (const file of files.filter(f => f.endsWith('.json'))) {
  let json
  try {
    json = JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch (e) {
    continue
  }
  const using = json.usingComponents || {}
  for (const name of Object.keys(using)) {
    const target = using[name]
    const base = target.startsWith('/')
      ? path.join(ROOT, target)
      : path.resolve(path.dirname(file), target)
    for (const ext of exts) {
      if (!fs.existsSync(base + ext)) {
        errors.push(`组件 ${name} 缺少文件: ${path.relative(ROOT, base + ext)}`)
      }
    }
  }
}

// 4. 自定义 tab bar 文件齐全
for (const ext of exts) {
  if (!fs.existsSync(path.join(ROOT, 'custom-tab-bar', 'index' + ext))) {
    errors.push(`custom-tab-bar 缺少文件: index${ext}`)
  }
}

// 5. WXML 标签配对
const SELF_CLOSING_OK = true
function checkWxml(file) {
  let source = fs.readFileSync(file, 'utf8')
  source = source.replace(/<!--[\s\S]*?-->/g, '')

  const tagRe = /<(\/?)([a-zA-Z][a-zA-Z0-9-]*)((?:[^>"']|"[^"]*"|'[^']*')*?)(\/?)>/g
  const stack = []
  let match
  while ((match = tagRe.exec(source))) {
    const closing = match[1] === '/'
    const name = match[2]
    const selfClosing = match[4] === '/'
    if (selfClosing) {
      continue
    }
    if (!closing) {
      stack.push({ name, index: match.index })
    } else {
      const top = stack.pop()
      if (!top || top.name !== name) {
        errors.push(
          `${path.relative(ROOT, file)}: 标签不配对 </${name}>，栈顶为 ${
            top ? top.name : '空'
          }`
        )
        return
      }
    }
  }
  if (stack.length) {
    errors.push(
      `${path.relative(ROOT, file)}: 未闭合标签 <${stack[stack.length - 1].name}>`
    )
  }
}

for (const file of files.filter(f => f.endsWith('.wxml'))) {
  checkWxml(file)
}

// 5.5 WXML 与 TS 静态一致性：事件处理函数必须定义、wx:for 必须带 wx:key
const wxmlRefs = require('./wxml-refs')
for (const file of files.filter(f => f.endsWith('.wxml'))) {
  const tsPath = file.replace(/\.wxml$/, '.ts')
  if (!fs.existsSync(tsPath)) {
    continue
  }
  const problems = wxmlRefs.checkWxmlRefs(
    fs.readFileSync(file, 'utf8'),
    fs.readFileSync(tsPath, 'utf8')
  )
  for (const problem of problems) {
    errors.push(`${path.relative(ROOT, file)}: ${problem}`)
  }
}

// 5.6 WXML 自定义组件标签必须在 usingComponents 中声明（本页 json 或 app.json 全局）
const globalComponents = appJson.usingComponents || {}
for (const file of files.filter(f => f.endsWith('.wxml'))) {
  const jsonPath = file.replace(/\.wxml$/, '.json')
  let ownComponents = {}
  if (fs.existsSync(jsonPath)) {
    try {
      ownComponents = JSON.parse(fs.readFileSync(jsonPath, 'utf8')).usingComponents || {}
    } catch (e) {
      ownComponents = {}
    }
  }
  const declared = Object.assign({}, globalComponents, ownComponents)
  const source = fs.readFileSync(file, 'utf8')
  for (const problem of wxmlTags.checkCustomTags(source, declared)) {
    errors.push(`${path.relative(ROOT, file)}: ${problem}`)
  }
}

// 6. 简单的未使用文件提示
const referenced = new Set()
for (const page of appJson.pages || []) referenced.add(page)
for (const file of files.filter(f => f.endsWith('.json'))) {
  let json
  try {
    json = JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch (e) {
    continue
  }
  for (const target of Object.values(json.usingComponents || {})) {
    referenced.add(target.replace(/^\//, ''))
  }
}
for (const file of files.filter(f => f.endsWith('.wxml'))) {
  const rel = path.relative(ROOT, file).replace(/\.wxml$/, '').replace(/\\/g, '/')
  if (
    !rel.startsWith('pages/') &&
    !rel.startsWith('components/') &&
    rel !== 'custom-tab-bar/index'
  ) {
    warnings.push(`未归类的 WXML: ${rel}`)
  }
}

// 7. 规格弹层结构约束：底部「加购」栏必须绝对定位钉在弹层底部，
//    滚动区必须有 min-height:0，否则长内容（做法展开）在部分机型会把按钮顶出屏幕
const skuWxssPath = path.join(ROOT, 'components', 'sku-sheet', 'index.wxss')
if (fs.existsSync(skuWxssPath)) {
  const css = fs.readFileSync(skuWxssPath, 'utf8')
  const ruleOf = selector => {
    const re = new RegExp(
      `(?:^|\\n)\\s*\\${selector}\\s*\\{([\\s\\S]*?)\\}`
    )
    const m = css.match(re)
    return m ? m[1] : ''
  }
  const footRule = ruleOf('.foot')
  if (!footRule) {
    errors.push('sku-sheet: 找不到 .foot 规则')
  } else {
    if (!/position\s*:\s*absolute/.test(footRule)) {
      errors.push('sku-sheet: .foot 必须 position: absolute（防止被长内容顶出屏幕）')
    }
    if (!/bottom\s*:/.test(footRule)) {
      errors.push('sku-sheet: .foot 必须显式声明 bottom')
    }
  }
  const bodyRule = ruleOf('.body')
  if (!bodyRule) {
    errors.push('sku-sheet: 找不到 .body 规则')
  } else if (!/min-height\s*:\s*0/.test(bodyRule)) {
    errors.push('sku-sheet: .body 必须 min-height: 0（允许 flex 收缩）')
  }
  const sheetRule = ruleOf('.sheet')
  if (!sheetRule) {
    errors.push('sku-sheet: 找不到 .sheet 规则')
  } else if (!/padding\s*:[^;]*150rpx/.test(sheetRule)) {
    errors.push('sku-sheet: .sheet 的 padding 需为绝对定位的 .foot 预留高度（150rpx）')
  }
}

// 8. 客户端 action 与服务端路由一致（增强：见 cloud-refs.js）——
//    客户端 callApi 的 action 必须是字符串字面量且在 route() 中有 case；
//    每个 case 必须调用 index.js 顶层定义过的处理函数；不允许重复 case 与死路由。
const apiPath = path.join(__dirname, '..', 'miniprogram', 'services', 'api.ts')
const serverPath = path.join(__dirname, '..', 'cloudfunctions', 'api', 'index.js')
if (fs.existsSync(apiPath) && fs.existsSync(serverPath)) {
  const cloudRefs = require('./cloud-refs')
  for (const problem of cloudRefs.checkCloudRoutes({
    apiSource: fs.readFileSync(apiPath, 'utf8'),
    serverSource: fs.readFileSync(serverPath, 'utf8')
  })) {
    errors.push(problem)
  }
}

// 8.5 源码里的页面路由必须已在 app.json 注册
const projectRefs = require('./project-refs')
const routeFiles = files
  .filter(f => /\.(ts|js|wxml)$/.test(f) && !f.endsWith('.d.ts'))
  .map(f => ({
    rel: path.relative(ROOT, f).replace(/\\/g, '/'),
    source: fs.readFileSync(f, 'utf8')
  }))
for (const problem of projectRefs.findUnknownRoutes(routeFiles, appJson.pages || [])) {
  errors.push(problem)
}

// 8.6 客户端 api 与演示服务 demo 的导出动作一一对应
const SERVICE_ALIASES = {
  getFavoritesCloud: 'getFavorites',
  saveFavoritesCloud: 'saveFavorites',
  getEatenCloud: 'getEaten',
  saveEatenCloud: 'saveEaten'
}
const demoPath = path.join(__dirname, '..', 'miniprogram', 'services', 'demo.ts')
if (fs.existsSync(apiPath) && fs.existsSync(demoPath)) {
  for (const problem of projectRefs.checkServiceParity(
    fs.readFileSync(apiPath, 'utf8'),
    fs.readFileSync(demoPath, 'utf8'),
    SERVICE_ALIASES
  )) {
    errors.push(problem)
  }
}

// 8.7 导航 API 与 tabBar 的一致性：navigateTo/redirectTo 不能指向 tabBar 页，
//     switchTab 只能指向 tabBar 页且不能带 query 参数
const navRefs = require('./nav-refs')
const tabPages = ((appJson.tabBar && appJson.tabBar.list) || []).map(
  item => item.pagePath
)
for (const file of files.filter(
  f => f.endsWith('.ts') && !f.endsWith('.d.ts')
)) {
  const problems = navRefs.checkNavCalls(
    fs.readFileSync(file, 'utf8'),
    tabPages
  )
  for (const problem of problems) {
    errors.push(`${path.relative(ROOT, file)}: ${problem}`)
  }
}

// 8.8 自定义组件事件与页面 query 参数的一致性：
//     组件标签上 bind:/catch: 绑定的事件必须是组件 triggerEvent 触发过的；
//     跳转 url 里传的 query 参数必须是目标页面 onLoad(options) 读取过的字段
const componentRefs = require('./component-refs')
const componentEvents = {}
for (const file of files.filter(f => f.endsWith('.json'))) {
  let json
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
  componentEvents[path.dirname(file)] = componentRefs.extractTriggeredEvents(
    fs.readFileSync(tsFile, 'utf8')
  )
}
for (const file of files.filter(f => f.endsWith('.wxml'))) {
  const jsonPath = file.replace(/\.wxml$/, '.json')
  let ownComponents = {}
  if (fs.existsSync(jsonPath)) {
    try {
      ownComponents =
        JSON.parse(fs.readFileSync(jsonPath, 'utf8')).usingComponents || {}
    } catch (e) {
      ownComponents = {}
    }
  }
  const declared = Object.assign({}, globalComponents, ownComponents)
  const bindable = {}
  for (const tag of Object.keys(declared)) {
    const target = String(declared[tag] || '')
    if (!target) {
      continue
    }
    const base = target.startsWith('/')
      ? path.join(ROOT, target)
      : path.resolve(path.dirname(file), target)
    const dir = path.dirname(base.replace(/\.(ts|js|json|wxml|wxss)$/, ''))
    if (componentEvents[dir]) {
      bindable[tag] = componentEvents[dir]
    }
  }
  const problems = componentRefs.checkComponentEvents(
    fs.readFileSync(file, 'utf8'),
    bindable
  )
  for (const problem of problems) {
    errors.push(`${path.relative(ROOT, file)}: ${problem}`)
  }
}
const pageReaders = {}
for (const page of appJson.pages || []) {
  const tsFile = path.join(ROOT, page + '.ts')
  if (fs.existsSync(tsFile)) {
    pageReaders['/' + page] = componentRefs.extractPageReadParams(
      fs.readFileSync(tsFile, 'utf8')
    )
  }
}
const queries = componentRefs.findPageQueries(
  files
    .filter(f => /\.(ts|js|wxml)$/.test(f) && !f.endsWith('.d.ts'))
    .map(f => ({
      rel: path.relative(ROOT, f).replace(/\\/g, '/'),
      source: fs.readFileSync(f, 'utf8')
    }))
)
for (const problem of componentRefs.checkPageParams(queries, pageReaders)) {
  errors.push(problem)
}

// 8.9 WXML 静态类名（class / hover-class / placeholder-class）与动态类名表达式
//     （class="{{ cond ? 'a' : 'b' }}" 里的结果分支字符串）必须能在对应 WXSS
//     找到样式定义：页面可命中 app.wxss 全局类，自定义组件默认样式隔离只看自身 WXSS。
//     mock-ui-regression.js 用作选择器钩子的无样式类名在 TEST_HOOK_CLASSES 里豁免。
const wxmlClasses = require('./wxml-classes')
const TEST_HOOK_CLASSES = ['home-dish-card', 'wishes-empty', 'recipe-empty']
const appWxssPath = path.join(ROOT, 'app.wxss')
const appClasses = fs.existsSync(appWxssPath)
  ? wxmlClasses.extractWxssClasses(fs.readFileSync(appWxssPath, 'utf8'))
  : new Set()
for (const file of files.filter(f => f.endsWith('.wxml'))) {
  const rel = path.relative(ROOT, file).replace(/\\/g, '/')
  const wxssFile = file.replace(/\.wxml$/, '.wxss')
  const ownClasses = fs.existsSync(wxssFile)
    ? wxmlClasses.extractWxssClasses(fs.readFileSync(wxssFile, 'utf8'))
    : new Set()
  const isComponent = rel.startsWith('components/')
  const allowed = isComponent
    ? ownClasses
    : new Set([...appClasses, ...ownClasses])
  const source = fs.readFileSync(file, 'utf8')
  const problems = [
    ...wxmlClasses.checkWxmlClasses(source, allowed, TEST_HOOK_CLASSES),
    ...wxmlClasses.checkDynamicClasses(source, allowed, TEST_HOOK_CLASSES)
  ]
  for (const problem of problems) {
    errors.push(`${rel}: ${problem}`)
  }
}

// 8.9 反向：WXSS 里定义后从未被任何使用方引用的类选择器（死样式）报错。
//     使用方 = 对应 WXML 的静态/动态类名（app.wxss 看全部 WXML）、全部 TS/JS 字符串
//     里的类名 token（类名可能在脚本里拼好再 setData，宁多算不漏算）、测试钩子类名
//     以及 mock UI 回归脚本里引用的类名。
const scriptClassTokens = new Set(TEST_HOOK_CLASSES)
const regressionScript = path.join(__dirname, '..', 'tests', 'e2e', 'mock-ui-regression.js')
if (fs.existsSync(regressionScript)) {
  for (const token of wxmlClasses.extractScriptClassTokens(
    fs.readFileSync(regressionScript, 'utf8')
  )) {
    scriptClassTokens.add(token)
  }
}
for (const file of files.filter(f => /\.(ts|js)$/.test(f))) {
  for (const token of wxmlClasses.extractScriptClassTokens(
    fs.readFileSync(file, 'utf8')
  )) {
    scriptClassTokens.add(token)
  }
}
const wxmlClassNamesByFile = {}
const allWxmlClassNames = new Set()
for (const file of files.filter(f => f.endsWith('.wxml'))) {
  const names = wxmlClasses.collectWxmlClassNames(fs.readFileSync(file, 'utf8'))
  wxmlClassNamesByFile[file] = names
  for (const name of names) {
    allWxmlClassNames.add(name)
  }
}
for (const file of files.filter(f => f.endsWith('.wxss'))) {
  const rel = path.relative(ROOT, file).replace(/\\/g, '/')
  const ownWxml = file.replace(/\.wxss$/, '.wxml')
  const used = new Set(scriptClassTokens)
  const wxmlNames = rel === 'app.wxss'
    ? allWxmlClassNames
    : wxmlClassNamesByFile[ownWxml] || new Set()
  for (const name of wxmlNames) {
    used.add(name)
  }
  for (const name of wxmlClasses.findUnusedWxssClasses(
    fs.readFileSync(file, 'utf8'),
    used
  )) {
    errors.push(`${rel}: 类选择器 .${name} 定义后从未被 WXML/TS 使用（死样式）`)
  }
}

// 8.10 WXML data-* 属性与 TS dataset 读取一致性：事件处理函数读取的 dataset.xxx
//      必须能由绑定该处理函数的元素的 data-* 提供；每个 data-* 属性都必须被
//      同目录 TS 读取过（拼错任一侧都会静默读到 undefined 或成为死属性）。
const wxmlDataset = require('./wxml-dataset')
const tsByDir = {}
for (const file of files.filter(f => f.endsWith('.ts') && !f.endsWith('.d.ts'))) {
  const dir = path.dirname(file)
  if (!tsByDir[dir]) {
    tsByDir[dir] = []
  }
  tsByDir[dir].push(fs.readFileSync(file, 'utf8'))
}
for (const file of files.filter(f => f.endsWith('.wxml'))) {
  const rel = path.relative(ROOT, file).replace(/\\/g, '/')
  const tsSource = (tsByDir[path.dirname(file)] || []).join('\n')
  const problems = wxmlDataset.checkWxmlDataset(fs.readFileSync(file, 'utf8'), tsSource)
  for (const problem of problems) {
    errors.push(`${rel}: ${problem}`)
  }
}

// 8.11 WXML 条件指令结构：wx:elif / wx:else 必须紧跟 wx:if / wx:elif 兄弟元素
//      （中间只能有空白/注释，否则条件链断开、分支渲染错乱），同一元素只能带一个条件
//      指令；wx:key 只能是字段名或 *this（不能写 {{}} 插值）且只能配合 wx:for 使用。
const wxmlCondition = require('./wxml-condition')
for (const file of files.filter(f => f.endsWith('.wxml'))) {
  const rel = path.relative(ROOT, file).replace(/\\/g, '/')
  const problems = wxmlCondition.checkWxmlCondition(
    fs.readFileSync(file, 'utf8')
  )
  for (const problem of problems) {
    errors.push(`${rel}: ${problem}`)
  }
}

// 8.12 WXML 模板表达式 {{ }} 引用的顶层标识符必须在同目录 TS 的 data / properties /
//      setData 字面量 / 对象赋值里定义过（或为 wx:for 作用域变量），
//      否则拼错字段名或删字段漏改模板时页面静默渲染为空。
const wxmlData = require('./wxml-data')
for (const file of files.filter(f => f.endsWith('.wxml'))) {
  const rel = path.relative(ROOT, file).replace(/\\/g, '/')
  const tsFile = file.replace(/\.wxml$/, '.ts')
  if (!fs.existsSync(tsFile)) {
    errors.push(`${rel}: 缺少同目录 TS 文件`)
    continue
  }
  const problems = wxmlData.checkWxmlData(
    fs.readFileSync(file, 'utf8'),
    fs.readFileSync(tsFile, 'utf8')
  )
  for (const problem of problems) {
    errors.push(`${rel}: ${problem}`)
  }
}

// 8.13 WXML 模板表达式作用域一致性：按元素树逐层追踪 wx:for-item / wx:for-index 与
//      wxs module，循环改名后残留的旧变量（如 wx:for-item="dish" 里仍写 {{item.x}}）
//      或循环外引用 item/index 会被报出（wxml-data 按全文件并集放行，发现不了这类问题）；
//      别名不能为空、不能 {{}} 插值、必须是合法变量名且 item 与 index 不得同名。
const wxmlScope = require('./wxml-scope')
for (const file of files.filter(f => f.endsWith('.wxml'))) {
  const rel = path.relative(ROOT, file).replace(/\\/g, '/')
  const tsFile = file.replace(/\.wxml$/, '.ts')
  const tsSource = fs.existsSync(tsFile) ? fs.readFileSync(tsFile, 'utf8') : ''
  const problems = wxmlScope.checkWxmlScope(
    fs.readFileSync(file, 'utf8'),
    tsSource
  )
  for (const problem of problems) {
    errors.push(`${rel}: ${problem}`)
  }
}

// 8.14 自定义组件属性声明一致性：WXML 传给自定义组件的属性必须在组件 TS 的
//      properties 里声明过（拼错属性名或组件改名后静默失效），反向声明的属性
//      也必须有页面传过（保留的默认开关在 ALLOW_UNUSED_COMPONENT_PROPS 里豁免）。
const componentProps = require('./component-props')
const componentPropsByTag = {}
const componentPropsPathCache = {}
function readComponentProps(componentBase) {
  if (!(componentBase in componentPropsPathCache)) {
    const tsFile = componentBase + '.ts'
    componentPropsPathCache[componentBase] = fs.existsSync(tsFile)
      ? componentProps.extractComponentProperties(fs.readFileSync(tsFile, 'utf8'))
      : []
  }
  return componentPropsPathCache[componentBase]
}
function registerUsingComponents(jsonFile, using) {
  for (const name of Object.keys(using || {})) {
    const target = using[name]
    if (typeof target !== 'string') {
      continue
    }
    const base = target.startsWith('/')
      ? path.join(ROOT, target)
      : path.resolve(path.dirname(jsonFile), target)
    componentPropsByTag[name] = readComponentProps(base)
  }
}
registerUsingComponents(path.join(ROOT, 'app.json'), appJson.usingComponents || {})
for (const file of files.filter(f => f.endsWith('.json'))) {
  if (file === path.join(ROOT, 'app.json')) {
    continue
  }
  try {
    registerUsingComponents(
      file,
      JSON.parse(fs.readFileSync(file, 'utf8')).usingComponents || {}
    )
  } catch (e) {
    // JSON 解析失败已由第 1 节报告
  }
}
const ALLOW_UNUSED_COMPONENT_PROPS = [
  // dish-card 的「显示加购按钮」默认开关：当前所有页面都用默认 true，保留给以后隐藏按钮
  'dish-card.showAdd'
]
const allComponentUsages = []
for (const file of files.filter(f => f.endsWith('.wxml'))) {
  const rel = path.relative(ROOT, file).replace(/\\/g, '/')
  const source = fs.readFileSync(file, 'utf8')
  for (const problem of componentProps.checkComponentProps(
    source,
    componentPropsByTag
  )) {
    errors.push(`${rel}: ${problem}`)
  }
  for (const usage of componentProps.extractComponentUsages(
    source,
    Object.keys(componentPropsByTag)
  )) {
    allComponentUsages.push(usage)
  }
}
for (const problem of componentProps.findUnusedComponentProps(
  componentPropsByTag,
  allComponentUsages,
  ALLOW_UNUSED_COMPONENT_PROPS
)) {
  errors.push(problem)
}

// 8.15 自定义 tabBar 与组件声明一致性：app.json tabBar.custom 为 true 时，
//      custom-tab-bar/index.ts 的 data.list 必须与 app.json tabBar.list 的顺序 /
//      pagePath / text 一致（新增或改名 tab 页漏改自定义 tabBar 时入口错位）；
//      components/*/index.json、custom-tab-bar/index.json 以及 usingComponents
//      指向的目标 json 都必须声明 "component": true，否则小程序按页面解析、渲染失败。
const tabbarRefs = require('./tabbar-refs')
const tabbarTsPath = path.join(ROOT, 'custom-tab-bar', 'index.ts')
const customTabList = fs.existsSync(tabbarTsPath)
  ? tabbarRefs.extractCustomTabList(fs.readFileSync(tabbarTsPath, 'utf8'))
  : null
for (const problem of tabbarRefs.checkCustomTabBar(appJson, customTabList)) {
  errors.push(problem)
}
const parsedJsonByFile = {}
for (const file of files.filter(f => f.endsWith('.json'))) {
  try {
    parsedJsonByFile[file] = JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch (e) {
    parsedJsonByFile[file] = null
  }
}
const componentJsonEntries = files
  .filter(f => f.endsWith('.json'))
  .map(f => ({
    rel: path.relative(ROOT, f).replace(/\\/g, '/'),
    json: parsedJsonByFile[f]
  }))
for (const problem of tabbarRefs.checkComponentJsons(componentJsonEntries)) {
  errors.push(problem)
}
const componentUsages = []
for (const file of files.filter(f => f.endsWith('.json'))) {
  const json = parsedJsonByFile[file]
  if (!json || !json.usingComponents) {
    continue
  }
  const from = path.relative(ROOT, file).replace(/\\/g, '/')
  for (const name of Object.keys(json.usingComponents)) {
    const target = json.usingComponents[name]
    if (typeof target !== 'string') {
      continue
    }
    const base = target.startsWith('/')
      ? path.join(ROOT, target.slice(1))
      : path.resolve(path.dirname(file), target)
    const targetJsonFile = base + '.json'
    componentUsages.push({
      from,
      name,
      target,
      json: targetJsonFile in parsedJsonByFile
        ? parsedJsonByFile[targetJsonFile]
        : fs.existsSync(targetJsonFile)
          ? (() => {
              try {
                return JSON.parse(fs.readFileSync(targetJsonFile, 'utf8'))
              } catch (e) {
                return null
              }
            })()
          : null
    })
  }
}
for (const problem of tabbarRefs.checkUsingComponents(componentUsages)) {
  errors.push(problem)
}

// 8.16 页面注册与生命周期配置一致性：页面 TS 必须且只能调用一次 Page({...})、
//      组件 TS 必须且只能调用一次 Component({...})；enablePullDownRefresh 与
//      onPullDownRefresh 必须成对出现；pages/ 下的孤儿页面报错；json 里
//      usingComponents 登记了却未在 WXML 使用的死登记报错；USE_CLOUD 为 false 时告警。
const pageRefs = require('./page-refs')
for (const page of appJson.pages || []) {
  const tsFile = path.join(ROOT, page + '.ts')
  if (fs.existsSync(tsFile)) {
    const tsSource = fs.readFileSync(tsFile, 'utf8')
    for (const problem of pageRefs.checkPageRegistration(tsSource)) {
      errors.push(`${page}.ts: ${problem}`)
    }
    const jsonFile = path.join(ROOT, page + '.json')
    const pageJson = parsedJsonByFile[jsonFile] || null
    if (pageJson) {
      for (const problem of pageRefs.checkPullDownConfig(pageJson, tsSource)) {
        errors.push(`${page}: ${problem}`)
      }
    }
  }
}
const pageWxmlEntries = []
for (const file of files.filter(f => f.endsWith('.wxml'))) {
  const rel = path.relative(ROOT, file).replace(/\\/g, '/').replace(/\.wxml$/, '')
  if (rel.startsWith('pages/')) {
    pageWxmlEntries.push(rel)
  }
}
for (const problem of pageRefs.findOrphanPages(pageWxmlEntries, appJson.pages || [])) {
  errors.push(problem)
}
const usingEntries = []
for (const file of files.filter(f => f.endsWith('.json'))) {
  const rel = path.relative(ROOT, file).replace(/\\/g, '/')
  if (rel === 'app.json') {
    continue
  }
  const wxmlFile = file.replace(/\.json$/, '.wxml')
  usingEntries.push({
    rel,
    json: parsedJsonByFile[file] || null,
    wxml: fs.existsSync(wxmlFile) ? fs.readFileSync(wxmlFile, 'utf8') : null
  })
}
for (const problem of pageRefs.findUnusedUsingComponents(usingEntries)) {
  errors.push(problem)
}
for (const file of files.filter(f => f.endsWith('.json'))) {
  const json = parsedJsonByFile[file]
  if (!json || json.component !== true) {
    continue
  }
  const tsFile = file.replace(/\.json$/, '.ts')
  if (!fs.existsSync(tsFile)) {
    continue
  }
  const rel = path.relative(ROOT, tsFile).replace(/\\/g, '/')
  for (const problem of pageRefs.checkComponentRegistration(
    fs.readFileSync(tsFile, 'utf8')
  )) {
    errors.push(`${rel}: ${problem}`)
  }
}
const configTsPath = path.join(ROOT, 'config.ts')
if (fs.existsSync(configTsPath)) {
  const switchWarning = pageRefs.checkCloudSwitch(
    fs.readFileSync(configTsPath, 'utf8')
  )
  if (switchWarning) {
    warnings.push(switchWarning)
  }
}

// 8.17 云函数数据引用一致性：云函数源码里对数据库集合的引用（.collection('x') /
//      ensureCollection('x') / saveSyncedDoc 等集合名辅助函数调用的首参）必须命中
//      允许的集合白名单，拼错集合名会读写到不存在的影子集合（写丢失、读为空）；
//      白名单里的集合必须都被引用过；COLLECTIONS 初始化数组只能含白名单集合；
//      动态集合名只允许来自所在函数参数。客户端 wx.cloud.callFunction({ name })
//      的 name 必须是字面量且 cloudfunctions/ 下有对应目录，反之每个云函数目录
//      都必须被客户端调用过（改名遗漏或死目录）。
const cloudDataRefs = require('./cloud-data-refs')
const PROJECT_ROOT = path.join(__dirname, '..')
const CLOUD_FN_DIR = path.join(PROJECT_ROOT, 'cloudfunctions')
const CLOUD_COLLECTIONS = [
  'categories',
  'config',
  'coupons',
  'dishes',
  'eaten',
  'favorites',
  'menus',
  'orders',
  'stock_logs',
  'users',
  'wishes'
]
const usedCollections = []
if (fs.existsSync(CLOUD_FN_DIR)) {
  const cloudJsFiles = walk(CLOUD_FN_DIR).filter(
    f => f.endsWith('.js') && !/[\\/]node_modules[\\/]/.test(f)
  )
  for (const file of cloudJsFiles) {
    const rel = path.relative(PROJECT_ROOT, file).replace(/\\/g, '/')
    const source = fs.readFileSync(file, 'utf8')
    for (const problem of cloudDataRefs.checkCloudCollections(
      source,
      CLOUD_COLLECTIONS
    )) {
      errors.push(`${rel}: ${problem}`)
    }
    usedCollections.push(...cloudDataRefs.collectCollectionNames(source))
  }
}
for (const problem of cloudDataRefs.findUnusedCollections(
  usedCollections,
  CLOUD_COLLECTIONS
)) {
  errors.push(problem)
}
const cloudFunctionNames = fs.existsSync(CLOUD_FN_DIR)
  ? fs
      .readdirSync(CLOUD_FN_DIR, { withFileTypes: true })
      .filter(
        entry =>
          entry.isDirectory() &&
          fs.existsSync(path.join(CLOUD_FN_DIR, entry.name, 'index.js'))
      )
      .map(entry => entry.name)
  : []
const calledCloudFunctions = []
for (const file of files.filter(f => /\.(ts|js)$/.test(f))) {
  const rel = path.relative(ROOT, file).replace(/\\/g, '/')
  const source = fs.readFileSync(file, 'utf8')
  for (const problem of cloudDataRefs.checkCloudFunctionNames(
    source,
    cloudFunctionNames
  )) {
    errors.push(`${rel}: ${problem}`)
  }
  calledCloudFunctions.push(
    ...cloudDataRefs.extractCallFunctionNames(source).calls.map(c => c.name)
  )
}
for (const problem of cloudDataRefs.findOrphanCloudFunctions(
  cloudFunctionNames,
  calledCloudFunctions
)) {
  errors.push(problem)
}

// 8.18 TS 数据字段读取一致性：页面/组件 TS 里读取的 this.data.X / this.data['X'] /
//      const { a } = this.data / this.properties.X 必须在同文件的 data / properties
//      对象字面量、this.setData({...}) 字面量、this.setData(IDENT) 的命名对象字面量
//      或 this.data.X = 赋值里定义过。拼错字段名或删字段漏改 TS 读取处不会报错，
//      运行时静默得到 undefined（wxml-data 只校验模板 → TS 方向，管不到这里）。
//      反向：this.setData 字面量键与 this.data.X = 赋值写出的字段必须在同文件
//      data / properties 对象字面量里声明过（写错字段名或漏声明时模板读不到新值）。
const tsDataRefs = require('./ts-data-refs')
for (const file of files.filter(f => f.endsWith('.ts'))) {
  const rel = path.relative(ROOT, file).replace(/\\/g, '/')
  const source = fs.readFileSync(file, 'utf8')
  for (const problem of tsDataRefs.checkTsDataRefs(source)) {
    errors.push(`${rel}: ${problem}`)
  }
  for (const problem of tsDataRefs.checkSetDataDeclarations(source)) {
    errors.push(`${rel}: ${problem}`)
  }
}

// 8.19 TS this.成员 引用一致性：页面/组件 TS 里 this.X / this?.X / this['X'] /
//      const { a } = this 引用的成员必须在同文件 Page/Component 配置（顶层成员、
//      Component 的 methods / lifetimes / pageLifetimes / observers 与 properties）
//      或 this.X = 赋值里定义过，实例内置成员（setData / triggerEvent 等）放行。
//      strict:false 下 tsc 不检查 Page/Component 的 this，拼错方法名运行时静默无效或
//      抛 TypeError（ts-data-refs 只管 this.data.X 读取，管不到实例方法）。
const tsMethodRefs = require('./ts-method-refs')
for (const file of files.filter(f => f.endsWith('.ts'))) {
  const rel = path.relative(ROOT, file).replace(/\\/g, '/')
  const source = fs.readFileSync(file, 'utf8')
  for (const problem of tsMethodRefs.checkTsMethodRefs(source)) {
    errors.push(`${rel}: ${problem}`)
  }
}

// 8.20 WXSS 引用一致性：var(--x) 引用的自定义属性必须在 app.wxss 或所在文件
//      WXSS 定义过（带 fallback 的跳过）；animation / animation-name 引用的动画名
//      必须在当前作用域 @keyframes 定义过（页面可用 app.wxss + 自身，自定义组件
//      样式隔离只看自身）；定义后从未被使用的 @keyframes 报错。
const wxssRefs = require('./wxss-refs')
const wxssFiles = files.filter(f => f.endsWith('.wxss'))
const appWxssSource = fs.existsSync(appWxssPath)
  ? fs.readFileSync(appWxssPath, 'utf8')
  : ''
const appCssVars = wxssRefs.extractCssVarDefs(appWxssSource)
const appKeyframes = wxssRefs.extractKeyframes(appWxssSource)
const isWxssComponent = rel =>
  rel.startsWith('components/') || rel.startsWith('custom-tab-bar/')
const pageAnimationRefs = new Set()
for (const file of wxssFiles) {
  const rel = path.relative(ROOT, file).replace(/\\/g, '/')
  if (isWxssComponent(rel)) {
    continue
  }
  for (const name of wxssRefs.extractAnimationRefs(
    fs.readFileSync(file, 'utf8')
  )) {
    pageAnimationRefs.add(name)
  }
}
for (const file of wxssFiles) {
  const rel = path.relative(ROOT, file).replace(/\\/g, '/')
  const source = fs.readFileSync(file, 'utf8')
  const ownVars = wxssRefs.extractCssVarDefs(source)
  const ownKeyframes = wxssRefs.extractKeyframes(source)
  const isComponent = isWxssComponent(rel)
  const availableVars = new Set([...appCssVars, ...ownVars])
  for (const problem of wxssRefs.checkWxssVars(source, availableVars)) {
    errors.push(`${rel}: ${problem}`)
  }
  const availableKeyframes = isComponent
    ? ownKeyframes
    : new Set([...appKeyframes, ...ownKeyframes])
  for (const problem of wxssRefs.checkWxssAnimations(
    source,
    availableKeyframes
  )) {
    errors.push(`${rel}: ${problem}`)
  }
  const usedNames =
    rel === 'app.wxss'
      ? pageAnimationRefs
      : wxssRefs.extractAnimationRefs(source)
  for (const problem of wxssRefs.findUnusedKeyframes(source, usedNames)) {
    errors.push(`${rel}: ${problem}`)
  }
}

// 8.21 本地存储键一致性：wx.getStorageSync / setStorageSync / removeStorageSync（含异步版
//      wx.getStorage / setStorage / removeStorage 的 key）的键必须静态可确定——字符串字面量、
//      同文件字符串常量，或外层命名函数参数（沿同文件调用点回溯，支持参数透传）；键名统一
//      kfl_ 前缀小写下划线（历史遗留键白名单豁免）。跨文件：读取的键全项目必须有人写入、
//      写入的键必须有人读取、同一个键不被不同常量名重复绑定、*_KEY 常量不冲突不闲置。
//      键拼错时小程序不报任何错，只是静默读不到数据或写到别的槽位。
const storageRefs = require('./storage-refs')
const storageEntries = []
for (const file of files.filter(f => f.endsWith('.ts'))) {
  const rel = path.relative(ROOT, file).replace(/\\/g, '/')
  const analysis = storageRefs.analyzeStorageSource(
    fs.readFileSync(file, 'utf8')
  )
  for (const problem of analysis.problems) {
    errors.push(`${rel}: ${problem}`)
  }
  storageEntries.push({ rel, analysis })
}
for (const problem of storageRefs.checkStorageRepoConsistency(storageEntries)
  .problems) {
  errors.push(problem)
}

// 8.22 JSON 配置键与取值白名单：app.json / 页面 json / 组件 json / sitemap.json
//      的配置键必须在已知白名单内（拼错的键如 enablePullDownrefresh 会被小程序
//      静默忽略，下拉刷新/标题等配置直接失效），常见枚举、布尔与颜色取值按微信
//      文档校验；样式隔离、tabBar、sitemap 规则键一并覆盖。
const jsonConfig = require('./json-config')
for (const problem of jsonConfig.checkAppConfig(appJson)) {
  errors.push(problem)
}
const sitemapFilePath = path.join(ROOT, sitemapRel)
if (sitemapFilePath in parsedJsonByFile && parsedJsonByFile[sitemapFilePath]) {
  for (const problem of jsonConfig.checkSitemapConfig(
    parsedJsonByFile[sitemapFilePath]
  )) {
    errors.push(problem)
  }
}
for (const file of files.filter(f => f.endsWith('.json'))) {
  const rel = path.relative(ROOT, file).replace(/\\/g, '/')
  const json = parsedJsonByFile[file]
  if (!json || rel === 'app.json' || rel === sitemapRel) {
    continue
  }
  const isComponent =
    rel.startsWith('components/') || rel.startsWith('custom-tab-bar/')
  const problems = isComponent
    ? jsonConfig.checkComponentConfig(json, rel)
    : rel.startsWith('pages/')
      ? jsonConfig.checkPageConfig(json, rel)
      : []
  for (const problem of problems) {
    errors.push(problem)
  }
}

// 8.23 客户端 callApi payload 与服务端处理函数读取一致性：route case 调用的处理
//      函数对 payload 参数的字段读取（payload.x / payload['x'] / 解构 / 透传给同文件
//      顶层函数）必须是客户端静态调用点传过的字段；客户端静态调用点传的字段也必须
//      是处理函数读取过的（createOrder.amount 等服务端故意忽略的字段白名单豁免）。
//      两侧字段名拼错时运行时都是静默 undefined / 被忽略，不报任何错。
const cloudPayload = require('./cloud-payload')
const typesPath = path.join(
  __dirname,
  '..',
  'miniprogram',
  'services',
  'types.ts'
)
if (fs.existsSync(apiPath) && fs.existsSync(serverPath)) {
  for (const problem of cloudPayload.checkPayloadConsistency({
    apiSource: fs.readFileSync(apiPath, 'utf8'),
    indexSource: fs.readFileSync(serverPath, 'utf8'),
    typesSource: fs.existsSync(typesPath)
      ? fs.readFileSync(typesPath, 'utf8')
      : ''
  })) {
    errors.push(problem)
  }
}

// 8.24 WXSS 声明属性名与枚举取值一致性：WXSS（含 WXML 内联 style）声明的属性名必须是
//      标准 CSS 属性（含厂商前缀与 --自定义属性），display / position / flex-direction
//      等封闭枚举属性的单关键字取值必须合法；拼错的属性名或取值会被编译器静默丢弃，
//      样式直接失效且没有任何报错。
const wxssDecls = require('./wxss-decls')
for (const file of files.filter(f => f.endsWith('.wxss'))) {
  const rel = path.relative(ROOT, file).replace(/\\/g, '/')
  for (const problem of wxssDecls.checkWxssDeclarations(
    fs.readFileSync(file, 'utf8')
  )) {
    errors.push(`${rel}: ${problem}`)
  }
}
for (const file of files.filter(f => f.endsWith('.wxml'))) {
  const rel = path.relative(ROOT, file).replace(/\\/g, '/')
  for (const problem of wxssDecls.checkInlineStyleDeclarations(
    fs.readFileSync(file, 'utf8')
  )) {
    errors.push(`${rel}: ${problem}`)
  }
}

// 8.25 WXML 内置组件属性名、事件名与枚举取值一致性：内置组件标签上的属性名必须命中
//      全局属性 / wx: 指令白名单 / data-* / 事件绑定前缀或该组件属性白名单，绑定的事件名
//      必须全小写字母数字且在内置事件白名单内（bindTap 这类大小写错误不触发），
//      image.mode / input.type / picker.mode / button.open-type 等封闭枚举属性按合法值
//      校验；拼错的属性名或事件名会被小程序静默忽略，没有任何报错。
const wxmlAttrs = require('./wxml-attrs')
for (const file of files.filter(f => f.endsWith('.wxml'))) {
  const jsonPath = file.replace(/\.wxml$/, '.json')
  let ownComponents = {}
  if (fs.existsSync(jsonPath)) {
    try {
      ownComponents =
        JSON.parse(fs.readFileSync(jsonPath, 'utf8')).usingComponents || {}
    } catch (e) {
      ownComponents = {}
    }
  }
  const declared = Object.assign({}, globalComponents, ownComponents)
  const rel = path.relative(ROOT, file).replace(/\\/g, '/')
  for (const problem of wxmlAttrs.checkWxmlAttributes(
    fs.readFileSync(file, 'utf8'),
    declared
  )) {
    errors.push(`${rel}: ${problem}`)
  }
}

// 8.26 WXML 模板表达式 {{ }} 语法与禁止构造：小程序 WXML 表达式只支持 JS 表达式
//      子集，函数调用（WXS 模块函数除外）、new / function / 箭头函数 / 模板字符串、
//      赋值运算、分号、括号不匹配、未闭合的 {{ 都会在运行时静默失效或报错（如
//      {{ name.trim() }} 渲染为空、{{ a = b }} 不比较），check-project 其它节发现不了。
const wxmlExpr = require('./wxml-expr')
for (const file of files.filter(f => f.endsWith('.wxml'))) {
  const rel = path.relative(ROOT, file).replace(/\\/g, '/')
  for (const problem of wxmlExpr.checkWxmlExpressions(
    fs.readFileSync(file, 'utf8')
  )) {
    errors.push(`${rel}: ${problem}`)
  }
}

// 8.27 wx.* API 名称白名单：miniprogram 下 TS/JS 里的 wx.xxx 引用必须是已知的
//      微信小程序 API（wx.cloud / wx.env 命名空间对象及其成员同样按白名单校验）；
//      typings 把 wx 声明为 any，tsc 抓不到拼写错误（wx.showTost / wx.navigateTO），
//      拼错的接口运行时直接 TypeError 或静默无效。
const wxApi = require('./wx-api')
for (const file of files.filter(f => /\.(ts|js)$/.test(f))) {
  const rel = path.relative(ROOT, file).replace(/\\/g, '/')
  for (const problem of wxApi.checkWxApiRefs(
    fs.readFileSync(file, 'utf8')
  )) {
    errors.push(`${rel}: ${problem}`)
  }
}

// 8.28 Page / Component / App 配置结构：Component 顶层字段与 lifetimes / pageLifetimes /
//      options 键白名单、properties.type 内置构造器、observers 监听名必须来自
//      properties/data、properties 与 data 不重名；Page/App 禁止 Component 专属容器键
//      与生命周期大小写错误；配置对象（含嵌套容器）内重复键报错——这些写错都会被
//      小程序静默忽略、运行时不报错。
const componentConfig = require('./component-config')
for (const file of files.filter(f => f.endsWith('.ts'))) {
  const rel = path.relative(ROOT, file).replace(/\\/g, '/')
  const source = fs.readFileSync(file, 'utf8')
  let problems = []
  if (rel === 'app.ts') {
    problems = componentConfig.checkAppConfig(source)
  } else if (rel.startsWith('pages/')) {
    problems = componentConfig.checkPageConfig(source)
  } else if (rel.startsWith('components/') || rel.startsWith('custom-tab-bar/')) {
    problems = componentConfig.checkComponentConfig(source)
  } else {
    continue
  }
  for (const problem of problems) {
    errors.push(`${rel}: ${problem}`)
  }
}

// 8.29 云函数路由权限闸门：api/index.js 的 route() 每个 case 都必须登记权限分类
//      （admin / user / public，见 cloud-auth.js ACTION_ROLES）：管理员动作的处理函数
//      必须直接或经同文件辅助函数调用 requireAdmin，用户动作必须接收并使用 openid
//      做归属过滤，公开动作不得传 openid；路由漏传 openid、处理函数缺失、登记表与
//      路由不一致、requireAdmin 未调用 isAdminOpenid、default 分支不抛错都报错——
//      漏写权限校验时运行时不报错，普通用户就能直接改菜单、看统计或操作别人的订单。
const cloudAuth = require('./cloud-auth')
{
  const cloudIndex = path.join(PROJECT_ROOT, 'cloudfunctions', 'api', 'index.js')
  if (fs.existsSync(cloudIndex)) {
    const source = fs.readFileSync(cloudIndex, 'utf8')
    for (const problem of cloudAuth.checkCloudAuth(source)) {
      errors.push(`cloudfunctions/api/index.js: ${problem}`)
    }
  } else {
    warnings.push('未找到 cloudfunctions/api/index.js，跳过路由权限闸门检查')
  }
}

// 8.30 getApp() 全局数据字段一致性：页面/组件 TS 里通过 getApp() 读写
//      app.globalData 的字段（app.globalData.X / ['X'] / 解构 / getApp().globalData.X /
//      const gd = app.globalData 别名）必须在 app.ts 的 App({ globalData: {...} })
//      字面量里声明过；反向 globalData 声明的字段必须至少被一处引用（死字段）。
//      页面普遍写 `const app: any = getApp()`，tsc 不检查 any 上的字段名，拼错或
//      改名漏改调用处时运行时静默读到 undefined。
const appGlobal = require('./app-global')
const ALLOW_UNUSED_GLOBAL_DATA = []
{
  const appTsPath = path.join(ROOT, 'app.ts')
  if (fs.existsSync(appTsPath)) {
    const declared = appGlobal.extractGlobalDataFields(
      fs.readFileSync(appTsPath, 'utf8')
    )
    if (declared) {
      const usedGlobalData = []
      for (const file of files.filter(
        f => f.endsWith('.ts') && !f.endsWith('.d.ts')
      )) {
        const rel = path.relative(ROOT, file).replace(/\\/g, '/')
        if (rel === 'app.ts') {
          continue
        }
        const source = fs.readFileSync(file, 'utf8')
        usedGlobalData.push(...appGlobal.extractGetAppFields(source))
        for (const problem of appGlobal.checkAppGlobalRefs(source, declared)) {
          errors.push(`${rel}: ${problem}`)
        }
      }
      for (const problem of appGlobal.checkUnusedGlobalData(
        declared,
        usedGlobalData,
        ALLOW_UNUSED_GLOBAL_DATA
      )) {
        errors.push(`app.ts: ${problem}`)
      }
    } else {
      warnings.push('app.ts 未找到 globalData 对象字面量，跳过 getApp 全局字段检查')
    }
  }
}

// 8.31 生命周期资源清理一致性：onPullDownRefresh 方法体内必须调用
//      wx.stopPullDownRefresh()（否则下拉转圈永不收起）；赋给 this._x / 模块变量的
//      setInterval/setTimeout 必须在同文件被对应的 clearInterval/clearTimeout 清理；
//      xxx.subscribe(...) 必须保存退订函数并在同文件调用（未保存或保存后未调用
//      都会在页面卸载后泄漏监听器）。见 scripts/lifecycle-cleanup.js。
const lifecycleCleanup = require('./lifecycle-cleanup')
{
  for (const file of files.filter(f => f.endsWith('.ts') && !f.endsWith('.d.ts'))) {
    const rel = path.relative(ROOT, file).replace(/\\/g, '/')
    const source = fs.readFileSync(file, 'utf8')
    for (const problem of lifecycleCleanup.checkPullDownStop(source)) {
      errors.push(`${rel}: ${problem}`)
    }
    for (const problem of lifecycleCleanup.checkTimerCleanup(source)) {
      errors.push(`${rel}: ${problem}`)
    }
    for (const problem of lifecycleCleanup.checkSubscriptionCleanup(source)) {
      errors.push(`${rel}: ${problem}`)
    }
  }
}

// 8.32 前后端共享枚举与订单状态机口径一致性：客户端 constants.ts / types.ts
//      与云函数 api/index.js 各自维护一份订单状态、餐次、菜品状态、许愿状态、
//      评价标签等枚举，改一处漏改另一处两边都不会报错——时间线文案对不上、
//      客户端给出的下一步状态被云函数状态机拒绝、餐次/标签被静默忽略。
//      校验：STATUS_STEP_TEXT=STEP_TITLES、NEXT_STATUS⊆ALLOWED_TRANSITIONS（起点集合一致）、
//      OrderStatus=云端状态机全部状态、MEALS/MealId=云函数 MEALS=MEAL_KEYS、
//      Dish.status=DISH_STATUS、WishStatus=WISH_STATUS、RATING_TAGS=云函数 RATING_TAGS。
const sharedEnums = require('./shared-enums')
{
  const constantsPath = path.join(ROOT, 'utils', 'constants.ts')
  const typesPath = path.join(ROOT, 'services', 'types.ts')
  const cloudIndex = path.join(PROJECT_ROOT, 'cloudfunctions', 'api', 'index.js')
  const orderDetailPath = path.join(ROOT, 'pages', 'order-detail', 'index.ts')
  if (
    fs.existsSync(constantsPath) &&
    fs.existsSync(typesPath) &&
    fs.existsSync(cloudIndex)
  ) {
    const parsedProblems = sharedEnums.checkSharedEnums({
      constantsSource: fs.readFileSync(constantsPath, 'utf8'),
      typesSource: fs.readFileSync(typesPath, 'utf8'),
      cloudSource: fs.readFileSync(cloudIndex, 'utf8'),
      orderDetailSource: fs.existsSync(orderDetailPath)
        ? fs.readFileSync(orderDetailPath, 'utf8')
        : ''
    })
    for (const problem of parsedProblems) {
      errors.push(`${problem}`)
    }
  } else {
    warnings.push(
      '缺少 constants.ts / types.ts / cloudfunctions/api/index.js，跳过共享枚举一致性检查'
    )
  }
}

// 8.33 页面选择器查询与 WXML 节点一致性：TS 里 createSelectorQuery 链上的
//      .select('#id') / .select('.cls') 与 selectComponent(...) 的字面量选择器必须命中
//      同目录 WXML 的静态 id / class（含 {{ }} 里的字符串分支），选中的 <canvas> 必须
//      带 type="2d"（否则 fields({ node: true }) 取不到节点，海报生成只提示「画布还
//      没准备好」）；反向：WXML 里带静态 id 的 <canvas type="2d"> 必须被同目录 TS 的
//      选择器选中，2d canvas 缺少静态 id 也报错。
const selectorRefs = require('./selector-refs')
{
  let selectorCount = 0
  for (const file of files.filter(f => f.endsWith('.ts') && !f.endsWith('.d.ts'))) {
    const rel = path.relative(ROOT, file).replace(/\\/g, '/')
    const tsSource = fs.readFileSync(file, 'utf8')
    const calls = selectorRefs.extractSelectorCalls(tsSource)
    if (!calls.length) {
      continue
    }
    selectorCount += calls.length
    const wxmlPath = file.replace(/\.ts$/, '.wxml')
    if (!fs.existsSync(wxmlPath)) {
      errors.push(`${rel}: 使用了选择器查询但同目录缺少 WXML`)
      continue
    }
    const wxmlSource = fs.readFileSync(wxmlPath, 'utf8')
    for (const problem of selectorRefs.checkSelectorRefs(tsSource, wxmlSource)) {
      errors.push(`${rel}: ${problem}`)
    }
  }
  // 没有选择器调用的 TS 也要做反向检查（死 canvas）
  for (const file of files.filter(f => f.endsWith('.wxml'))) {
    const tsPath = file.replace(/\.wxml$/, '.ts')
    if (!fs.existsSync(tsPath)) {
      continue
    }
    const tsSource = fs.readFileSync(tsPath, 'utf8')
    if (selectorRefs.extractSelectorCalls(tsSource).length) {
      continue
    }
    const rel = path.relative(ROOT, file).replace(/\\/g, '/')
    for (const problem of selectorRefs.checkSelectorRefs(
      '// no selector calls',
      fs.readFileSync(file, 'utf8')
    )) {
      errors.push(`${rel}: ${problem.replace(/^WXML 第/, '第')}`)
    }
  }
  if (selectorCount === 0) {
    warnings.push('未发现任何选择器查询调用，跳过选择器与 WXML 节点一致性检查')
  }
}

// 8.34 云函数清单与配置一致性：每个云函数目录的 package.json 可解析、入口文件
//      （main，默认 index.js）存在且导出 exports.main；所有 .js 必须语法合法
//      （tsconfig 不含云端 JS）；相对 require 目标存在、第三方包已在 dependencies
//      声明；config.json 的 permissions.openapi 条目格式合法且覆盖源码里所有
//      cloud.openapi.X.Y(...) 调用（未声明部署后报权限错误），声明未用的给提示；
//      timer 触发器 cron 必须 7 段、name 非空不重复，timeout 为正整数秒。
const cloudManifest = require('./cloud-manifest')
{
  const cloudRoot = path.join(path.dirname(ROOT), 'cloudfunctions')
  let cloudCount = 0
  let requireCount = 0
  if (fs.existsSync(cloudRoot)) {
    for (const entry of fs.readdirSync(cloudRoot, { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.name === 'node_modules') {
        continue
      }
      const dir = path.join(cloudRoot, entry.name)
      const sourceFiles = {}
      const stack = [dir]
      while (stack.length) {
        const cur = stack.pop()
        for (const item of fs.readdirSync(cur, { withFileTypes: true })) {
          if (item.name === 'node_modules') {
            continue
          }
          const full = path.join(cur, item.name)
          if (item.isDirectory()) {
            stack.push(full)
            continue
          }
          if (!/\.(js|cjs|json)$/.test(item.name)) {
            continue
          }
          const rel = path.relative(dir, full).replace(/\\/g, '/')
          sourceFiles[rel] = fs.readFileSync(full, 'utf8')
        }
      }
      cloudCount++
      const result = cloudManifest.checkCloudFunction(entry.name, sourceFiles)
      for (const problem of result.problems) {
        errors.push(`cloudfunctions/${entry.name}: ${problem}`)
      }
      for (const warning of result.warnings) {
        warnings.push(`cloudfunctions/${entry.name}: ${warning}`)
      }
      requireCount += result.stats.requires
    }
  }
  if (cloudCount === 0) {
    warnings.push('未找到云函数目录，跳过云函数清单一致性检查')
  } else if (requireCount === 0) {
    warnings.push('云函数源码里未发现 require 调用，跳过云函数清单一致性检查')
  }
}

// 8.35 订阅消息模板 ID 与通知数据一致性：客户端 config.ts 的
//      TEMPLATE_ORDER_STATUS / TEMPLATE_NEW_ORDER 与云函数 templates.js 的
//      ORDER_STATUS_TEMPLATE_ID / NEW_ORDER_TEMPLATE_ID 是两份手工同步的模板 ID，
//      漂移时客户端拉起 A 模板授权、云端按 B 模板发送，微信 43101 被 catch 吞掉，
//      通知静默全丢；index.js 的 tpl.<member> 必须是 templates.js 的导出且导出无
//      死成员；sendSubscribe 调用的模板 ID 常量与数据构造函数必须成对（配错字段
//      会被 47003 拒绝）；数据对象字段名须为「关键字+序号」且值为 { value: ... }、
//      不重复；客户端 requestSubscribeMessage 的 tmplIds 只能引用 config.ts 常量，
//      res[KEY] === 'accept' 的 KEY 须与订阅常量一致，已配置的常量必须被某页面用
//      于拉起授权。见 scripts/subscribe-refs.js。
const subscribeRefs = require('./subscribe-refs')
{
  const clientConfigPath = path.join(ROOT, 'config.ts')
  const cloudTemplatesPath = path.join(
    PROJECT_ROOT,
    'cloudfunctions',
    'api',
    'templates.js'
  )
  const cloudIndexPath = path.join(
    PROJECT_ROOT,
    'cloudfunctions',
    'api',
    'index.js'
  )
  if (
    fs.existsSync(clientConfigPath) &&
    fs.existsSync(cloudTemplatesPath) &&
    fs.existsSync(cloudIndexPath)
  ) {
    const pageSources = {}
    for (const file of files.filter(
      f => f.endsWith('.ts') && !f.endsWith('.d.ts')
    )) {
      const rel = path.relative(ROOT, file).replace(/\\/g, '/')
      if (rel === 'config.ts') {
        continue
      }
      pageSources[rel] = fs.readFileSync(file, 'utf8')
    }
    const result = subscribeRefs.checkSubscribeConsistency({
      clientConfigSource: fs.readFileSync(clientConfigPath, 'utf8'),
      cloudTemplatesSource: fs.readFileSync(cloudTemplatesPath, 'utf8'),
      cloudIndexSource: fs.readFileSync(cloudIndexPath, 'utf8'),
      pageSources
    })
    for (const problem of result.problems) {
      errors.push(problem)
    }
    for (const warning of result.warnings) {
      warnings.push(warning)
    }
  } else {
    warnings.push(
      '缺少 config.ts / templates.js / 云函数 index.js，跳过订阅消息一致性检查'
    )
  }
}

// 8.36 弹层 / 提示 API 参数上限一致性：微信这些接口超限时要么整个调用直接失败、
//      要么文案被悄悄截断，编译和运行时都不报错——wx.showActionSheet 的 itemList
//      最多 6 项且不能为空（第 92 轮厨房批量改分类就是超过 6 项）；wx.showModal 的
//      confirmText / cancelText 最多 4 个字符；wx.showToast 在 icon 缺省（success）
//      或带图标时 title 最多显示 7 个汉字、duration 上限 10000ms；wx.showLoading 的
//      title 最多 7 个汉字。只校验字面量 / 同文件 const 常量 / 数组字面量 /
//      X.concat(...) / 条件表达式分支，动态值跳过。见 scripts/ui-dialog-limits.js。
const uiDialogLimits = require('./ui-dialog-limits')
{
  let dialogCallCount = 0
  for (const file of files.filter(f => f.endsWith('.ts') && !f.endsWith('.d.ts'))) {
    const rel = path.relative(ROOT, file).replace(/\\/g, '/')
    const tsSource = fs.readFileSync(file, 'utf8')
    dialogCallCount += uiDialogLimits.countDialogCalls(tsSource)
    for (const problem of uiDialogLimits.checkDialogLimits(tsSource)) {
      errors.push(`${rel}: ${problem}`)
    }
  }
  if (dialogCallCount === 0) {
    warnings.push(
      '未发现 showModal/showToast/showLoading/showActionSheet 调用，跳过弹层参数上限检查'
    )
  }
}

// 8.37 微信 API 调用参数名白名单一致性：wx.xxx({ ... }) / wx.cloud.xxx({ ... })
//      对象字面量的键名必须是该接口已知参数或通用回调 success/fail/complete——
//      拼错的键会被微信静默忽略（titles 写错就白弹一次 toast），编译与运行时都不
//      报错；wx.showToast 的 icon 静态取值须为 success/error/loading/none。
//      实参为变量、展开属性与未收录接口跳过。见 scripts/wx-api-params.js。
const wxApiParams = require('./wx-api-params')
{
  let optionCallCount = 0
  for (const file of files.filter(f => f.endsWith('.ts') && !f.endsWith('.d.ts'))) {
    const rel = path.relative(ROOT, file).replace(/\\/g, '/')
    const tsSource = fs.readFileSync(file, 'utf8')
    optionCallCount += wxApiParams.countWxOptionCalls(tsSource)
    for (const problem of wxApiParams.checkWxApiParams(tsSource)) {
      errors.push(`${rel}: ${problem}`)
    }
  }
  if (optionCallCount === 0) {
    warnings.push('未发现 wx.*({...}) 对象参数调用，跳过微信 API 参数名检查')
  }
}

// 8.38 分享配置一致性：onShareAppMessage 返回对象里的 path 必须是以 / 开头的
//      已注册页面；path 的 query 与 onShareTimeline 的 query 里的参数键必须被
//      目标页面 onLoad(options) 读取过；静态本地 imageUrl 文件必须存在；
//      WXML 用了 open-type="share" 按钮的页面必须定义 onShareAppMessage。
//      写错这些微信都不报错，只有用户点开分享卡才发现白屏或丢参。见 scripts/share-refs.js。
const shareRefs = require('./share-refs')
{
  const pageKeys = (appJson.pages || []).map(p => String(p).replace(/^\/+/, ''))
  const shareReaders = {}
  for (const page of pageKeys) {
    const tsFile = path.join(ROOT, page + '.ts')
    if (fs.existsSync(tsFile)) {
      shareReaders['/' + page] = componentRefs.extractPageReadParams(
        fs.readFileSync(tsFile, 'utf8')
      )
    }
  }
  let shareHandlerCount = 0
  for (const page of pageKeys) {
    const tsFile = path.join(ROOT, page + '.ts')
    const wxmlFile = path.join(ROOT, page + '.wxml')
    const tsSource = fs.existsSync(tsFile) ? fs.readFileSync(tsFile, 'utf8') : ''
    const wxmlSource = fs.existsSync(wxmlFile)
      ? fs.readFileSync(wxmlFile, 'utf8')
      : ''
    shareHandlerCount += shareRefs.countShareHandlers(tsSource)
    const problems = shareRefs.checkSharePage({
      pageKey: page,
      source: tsSource,
      wxml: wxmlSource,
      pages: pageKeys,
      readers: shareReaders,
      fileExists: rel => fs.existsSync(path.join(ROOT, rel))
    })
    for (const problem of problems) {
      const label = problem.startsWith('WXML ') ? page + '.wxml' : page + '.ts'
      errors.push(`${label}: ${problem}`)
    }
  }
  if (shareHandlerCount === 0) {
    warnings.push('未发现 onShareAppMessage / onShareTimeline 定义，跳过分享配置检查')
  }
}

// 8.39 测试清单与 npm test 入口一致性：每轮新增的 tests/**/*.test.ts 必须接入
//      package.json 的 test 脚本（node --test .test-build/tests/xxx.test.js），且被
//      tsconfig.test.json 的 include 覆盖——漏加或写错时 npm test / CI 不报错，新测试
//      只是静默不跑；反向也查 test 脚本里找不到源测试文件的孤儿条目与重复条目。
//      见 scripts/test-manifest.js。
const testManifest = require('./test-manifest')
{
  const pkgFile = path.join(PROJECT_ROOT, 'package.json')
  const tsconfigTestFile = path.join(PROJECT_ROOT, 'tsconfig.test.json')
  if (fs.existsSync(pkgFile) && fs.existsSync(tsconfigTestFile)) {
    const pkg = JSON.parse(fs.readFileSync(pkgFile, 'utf8'))
    const tsconfigTest = JSON.parse(fs.readFileSync(tsconfigTestFile, 'utf8'))
    const testDir = path.join(PROJECT_ROOT, 'tests')
    const testFiles = []
    const walkTests = (dir, relBase) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name)
        const rel = relBase ? relBase + '/' + entry.name : entry.name
        if (entry.isDirectory()) {
          walkTests(full, rel)
        } else if (entry.name.endsWith('.test.ts')) {
          testFiles.push(rel)
        }
      }
    }
    if (fs.existsSync(testDir)) {
      walkTests(testDir, 'tests')
    }
    for (const problem of testManifest.checkTestManifest({
      testFiles,
      testScript: String((pkg.scripts && pkg.scripts.test) || ''),
      tsconfigTest
    })) {
      errors.push(`package.json: ${problem}`)
    }
  } else {
    warnings.push('缺少 package.json / tsconfig.test.json，跳过测试清单一致性检查')
  }
}

// 8.40 Promise 化接口未捕获拒绝一致性：wx.showModal / wx.showActionSheet /
//      wx.setClipboardData、用户取消或授权拒绝会拒绝的交互接口（wx.chooseMedia /
//      wx.chooseImage / wx.saveImageToPhotosAlbum / wx.openSetting / wx.authorize 等）
//      与 wx.cloud.uploadFile 等云存储文件接口，不传 success/fail/complete 时返回
//      Promise——调用既不在带 catch 的 try 块里，也没有 .catch() / 变量 catch /
//      fail 回调 / return 交还调用方时，失败会成为未处理的 Promise 拒绝（弹层打断
//      确认流程，取消选图/拒绝授权/上传失败同样中断后续提示）。历史多轮都修过
//      这类问题。见 scripts/wx-promise.js。
const wxPromise = require('./wx-promise')
{
  let dialogCallCount = 0
  for (const file of files.filter(f => f.endsWith('.ts') && !f.endsWith('.d.ts'))) {
    const rel = path.relative(ROOT, file).replace(/\\/g, '/')
    const tsSource = fs.readFileSync(file, 'utf8')
    dialogCallCount += wxPromise.extractPromiseCalls(tsSource).length
    for (const problem of wxPromise.checkWxPromiseHandling(tsSource)) {
      errors.push(`${rel}: ${problem}`)
    }
  }
  if (dialogCallCount === 0) {
    warnings.push('未发现 8.40 节收录的 Promise 化接口调用，跳过 Promise 拒绝检查')
  }
}

// 8.41 showToast / hideLoading 调用顺序一致性：showToast 与 showLoading 共用同一
//      原生提示层，showToast 之后调用 wx.hideLoading 会把刚弹出的提示一并关掉。
//      校验两类写法：同一代码块内 showToast 早于 hideLoading；try 块（同函数
//      作用域的同步 toast）里有 showToast 而 finally 里有 hideLoading。见 scripts/wx-toast-loading.js。
const wxToastLoading = require('./wx-toast-loading')
{
  let toastCallCount = 0
  for (const file of files.filter(f => f.endsWith('.ts') && !f.endsWith('.d.ts'))) {
    const rel = path.relative(ROOT, file).replace(/\\/g, '/')
    const tsSource = fs.readFileSync(file, 'utf8')
    if (/\bshowToast\b/.test(tsSource)) {
      toastCallCount++
    }
    for (const problem of wxToastLoading.checkToastLoadingOrder(tsSource)) {
      errors.push(`${rel}: ${problem}`)
    }
  }
  if (toastCallCount === 0) {
    warnings.push('未发现 wx.showToast 调用，跳过 toast/hideLoading 顺序检查')
  }
}

// 8.42 navigateTo 页面栈满兜底一致性：wx.navigateTo 在页面栈已满（最多 10 层）
//      等情况下会失败，没有 fail 回调时点击没有任何反应——每个
//      wx.navigateTo({...}) 都必须带 fail 并在回调体里用 wx.redirectTo 兜底
//      （仓内统一用 utils/nav.ts 的 navTo）。见 scripts/nav-refs.js。
{
  let navToCallCount = 0
  for (const file of files.filter(f => f.endsWith('.ts') && !f.endsWith('.d.ts'))) {
    const rel = path.relative(ROOT, file).replace(/\\/g, '/')
    const tsSource = fs.readFileSync(file, 'utf8')
    navToCallCount += navRefs.countNavigateToCalls(tsSource)
    for (const problem of navRefs.checkNavigateToFallback(tsSource)) {
      errors.push(`${rel}: ${problem}`)
    }
  }
  if (navToCallCount === 0) {
    warnings.push('未发现 wx.navigateTo 调用，跳过页面栈满兜底检查')
  }
}

// 8.43 页面跳转 query 参数编解码一致性：url query 是字符串拼接不会自动转义——
//      动态值（非 id/meal/date/filter/copyFrom 等安全参数）必须整体包在
//      encodeURIComponent(...) 里，否则含 & # ? 空格等会截断/错位；反过来被编码
//      的参数目标页 onLoad 必须对 options.xxx 做 decodeURIComponent 再使用。
//      见 scripts/query-encoding.js。
const queryEncoding = require('./query-encoding')
{
  const pageSources = {}
  for (const page of appJson.pages || []) {
    const tsFile = path.join(ROOT, page + '.ts')
    if (fs.existsSync(tsFile)) {
      pageSources['/' + page] = fs.readFileSync(tsFile, 'utf8')
    }
  }
  const routeFiles = files
    .filter(f => f.endsWith('.ts') && !f.endsWith('.d.ts'))
    .map(f => ({
      rel: path.relative(ROOT, f).replace(/\\/g, '/'),
      source: fs.readFileSync(f, 'utf8')
    }))
  const dynamicQueryCount = queryEncoding.countDynamicQueryValues(routeFiles)
  for (const problem of queryEncoding.checkQueryEncoding(
    routeFiles,
    pageSources
  )) {
    errors.push(problem)
  }
  if (dynamicQueryCount === 0) {
    warnings.push('未发现动态 query 参数，跳过 query 编解码一致性检查')
  }
}

// 8.44 navigateBack 无上一页兜底一致性：页面栈只有一页（分享/编译直达）时
//      wx.navigateBack 直接失败且没有任何反应——每个 wx.navigateBack({...}) 都必须
//      带 fail 回调兜底（仓内统一用 utils/nav.ts 的 navBack 或 backAfter）。
//      见 scripts/nav-refs.js。
{
  let navBackCallCount = 0
  for (const file of files.filter(f => f.endsWith('.ts') && !f.endsWith('.d.ts'))) {
    const rel = path.relative(ROOT, file).replace(/\\/g, '/')
    const tsSource = fs.readFileSync(file, 'utf8')
    navBackCallCount += navRefs.countNavigateBackCalls(tsSource)
    for (const problem of navRefs.checkNavigateBackFallback(tsSource)) {
      errors.push(`${rel}: ${problem}`)
    }
  }
  if (navBackCallCount === 0) {
    warnings.push('未发现 wx.navigateBack 调用，跳过返回兜底检查')
  }
}

// 8.45 redirectTo 失败兜底一致性：wx.redirectTo 失败（页面路径异常、webview 数
//      超限等）时同样没有任何反应——每个 wx.redirectTo({...}) 必须带内联 fail
//      回调且回调体里有兜底动作（reLaunch / switchTab / navigateTo / toast，仓内
//      统一用 utils/nav.ts 的 navRedirect：失败改用 reLaunch 再失败 toast）。
//      见 scripts/nav-refs.js。
{
  let redirectToCallCount = 0
  for (const file of files.filter(f => f.endsWith('.ts') && !f.endsWith('.d.ts'))) {
    const rel = path.relative(ROOT, file).replace(/\\/g, '/')
    const tsSource = fs.readFileSync(file, 'utf8')
    redirectToCallCount += navRefs.countRedirectToCalls(tsSource)
    for (const problem of navRefs.checkRedirectToFallback(tsSource)) {
      errors.push(`${rel}: ${problem}`)
    }
  }
  if (redirectToCallCount === 0) {
    warnings.push('未发现 wx.redirectTo 调用，跳过替换跳转兜底检查')
  }
}

// 8.46 自定义组件事件 detail 载荷与页面处理函数读取一致性：8.8 节只校验事件名
//      是组件 triggerEvent 触发过的；但组件传出的 detail 结构与页面处理函数读取
//      的字段（e.detail.dish / e.detail.line 等）对不上时同样静默读到 undefined。
//      组件侧解析 triggerEvent 第二参对象字面量的顶层键（未知形态跳过），页面侧
//      解析处理函数里的 detail.xxx / 解构 / 别名读取，读取的键必须由组件提供；
//      同一处理函数还绑定了原生事件（bindtap/bindinput 等）时跳过不误报。
//      见 scripts/component-event-detail.js。
{
  const eventDetail = require('./component-event-detail')
  const componentPayloads = {}
  for (const file of files.filter(f => f.endsWith('.json'))) {
    let json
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
    componentPayloads[path.dirname(file)] =
      eventDetail.extractTriggerEventPayloads(
        fs.readFileSync(tsFile, 'utf8')
      )
  }
  let detailBindingCount = 0
  for (const file of files.filter(f => f.endsWith('.wxml'))) {
    const jsonPath = file.replace(/\.wxml$/, '.json')
    let ownComponents = {}
    if (fs.existsSync(jsonPath)) {
      try {
        ownComponents =
          JSON.parse(fs.readFileSync(jsonPath, 'utf8')).usingComponents || {}
      } catch (e) {
        ownComponents = {}
      }
    }
    const declared = Object.assign({}, globalComponents, ownComponents)
    const bindablePayloads = {}
    for (const tag of Object.keys(declared)) {
      const target = String(declared[tag] || '')
      if (!target) {
        continue
      }
      const base = target.startsWith('/')
        ? path.join(ROOT, target)
        : path.resolve(path.dirname(file), target)
      const dir = path.dirname(base.replace(/\.(ts|js|json|wxml|wxss)$/, ''))
      if (componentPayloads[dir]) {
        bindablePayloads[tag] = componentPayloads[dir]
      }
    }
    if (!Object.keys(bindablePayloads).length) {
      continue
    }
    const wxmlSource = fs.readFileSync(file, 'utf8')
    const tsPath = file.replace(/\.wxml$/, '.ts')
    const tsSource = fs.existsSync(tsPath)
      ? fs.readFileSync(tsPath, 'utf8')
      : ''
    detailBindingCount += eventDetail.countComponentEventDetailBindings(
      wxmlSource,
      bindablePayloads
    )
    const rel = path.relative(ROOT, file).replace(/\\/g, '/')
    for (const problem of eventDetail.checkComponentEventDetails(
      wxmlSource,
      tsSource,
      bindablePayloads
    )) {
      errors.push(`${rel}: ${problem}`)
    }
  }
  if (detailBindingCount === 0) {
    warnings.push('未发现自定义组件事件绑定，跳过 detail 载荷一致性检查')
  }
}

// 8.47 wx.showLoading / wx.hideLoading 配对一致性：showLoading 弹出的原生提示层
//      （多数还带 mask: true）漏掉 hideLoading 会一直挡在屏幕上、用户只能杀进程；
//      校验两点：① showLoading 之后同一函数内必须有 hideLoading；② showLoading 到
//      第一个 hideLoading 之间的 await 必须被带 hideLoading 的 catch/finally 的
//      try 保护，或 catch 吞错继续往下走到 try 之后的 hideLoading，否则 await 抛错
//      时 loading 关不掉。见 scripts/wx-loading-pairing.js。
const wxLoadingPairing = require('./wx-loading-pairing')
{
  let loadingShowCount = 0
  for (const file of files.filter(f => f.endsWith('.ts') && !f.endsWith('.d.ts'))) {
    const rel = path.relative(ROOT, file).replace(/\\/g, '/')
    const tsSource = fs.readFileSync(file, 'utf8')
    loadingShowCount += wxLoadingPairing.countShowLoadingCalls(tsSource)
    for (const problem of wxLoadingPairing.checkLoadingPairing(tsSource)) {
      errors.push(`${rel}: ${problem}`)
    }
  }
  if (loadingShowCount === 0) {
    warnings.push('未发现 wx.showLoading 调用，跳过 loading 配对检查')
  }
}

// 8.48 下拉刷新失败路径停止转圈一致性：8.31 节只校验 onPullDownRefresh 方法体
//      里「有没有」wx.stopPullDownRefresh；这里校验「加载失败时是否仍执行得到」——
//      `load().then(() => wx.stopPullDownRefresh())` 在 load 拒绝时 .then 不执行，
//      转圈不会收起且产生未处理拒绝；.then 回调里的 stop 必须被同链紧邻的 .catch
//      （不 rethrow）兜底、或 .then 双参 / 紧跟 .catch 也停、或 .finally 包裹；
//      async 方法里 await 之后（或 try 块里 await 之后）的 stop 必须由 finally /
//      吞错 catch + 后续 stop 兜底。见 scripts/pull-down-refresh.js。
const pullDownRefresh = require('./pull-down-refresh')
{
  let pullDownHandlerCount = 0
  for (const file of files.filter(f => f.endsWith('.ts') && !f.endsWith('.d.ts'))) {
    const rel = path.relative(ROOT, file).replace(/\\/g, '/')
    const tsSource = fs.readFileSync(file, 'utf8')
    pullDownHandlerCount += pullDownRefresh.countPullDownRefreshHandlers(tsSource)
    for (const problem of pullDownRefresh.checkRefreshStop(tsSource)) {
      errors.push(`${rel}: ${problem}`)
    }
  }
  if (pullDownHandlerCount === 0) {
    warnings.push('未发现 onPullDownRefresh 处理函数，跳下拉刷新停止转圈检查')
  }
}

// 8.49 本地存储与序列化解析异常保护：JSON.parse(x)（非法 JSON 抛 SyntaxError）、
//      decodeURIComponent / decodeURI（畸形 % 转义抛 URIError）与
//      wx.getStorageSync / wx.setStorageSync / wx.removeStorageSync（存储损坏或
//      10MB 写满时抛出）必须词法上位于 try { ... } 块内，否则存储被写坏 / query
//      畸形 / 存储写满时整段页面逻辑直接中断（onShow 里还会让后续加载不再执行）；
//      JSON.parse 的字符串字面量与 JSON.stringify 深拷贝参数豁免，catch / finally
//      块不算保护。见 scripts/safe-call-guard.js。
const safeCallGuard = require('./safe-call-guard')
{
  let safeCallCount = 0
  for (const file of files.filter(f => f.endsWith('.ts') && !f.endsWith('.d.ts'))) {
    const rel = path.relative(ROOT, file).replace(/\\/g, '/')
    const tsSource = fs.readFileSync(file, 'utf8')
    safeCallCount += safeCallGuard.countCheckedCalls(tsSource)
    for (const problem of safeCallGuard.checkSafeCalls(tsSource)) {
      errors.push(`${rel}: ${problem}`)
    }
  }
  if (safeCallCount === 0) {
    warnings.push('未发现需要保护的存储 / 解析调用，跳过存储与解析异常保护检查')
  }
}

// 8.50 云函数处理函数返回字段与客户端 callApi<T> 期望字段反向一致性：8.23 节只校验
//      请求方向（客户端 payload 字段 ↔ 服务端读取字段）；云函数是纯 JS 没有类型
//      检查，处理函数改名 / 删掉一个返回字段，或客户端 types.ts / 内联泛型里字段名
//      拼错时，运行时客户端读到的都是静默 undefined。只校验处理函数自身 return 的
//      对象字面量（if/try/for 块里的 return 照常算，嵌套回调 / 方法体内的不算；
//      返回数组 / withId(...) 等非字面量形态跳过）；客户端期望类型的必填字段必须在
//      服务端返回字段里出现过，服务端多返回的字段也必须在客户端类型里声明。
const typesFile = path.join(
  __dirname,
  '..',
  'miniprogram',
  'services',
  'types.ts'
)
{
  const cloudResponse = require('./cloud-response')
  const indexSource = fs.existsSync(serverPath)
    ? fs.readFileSync(serverPath, 'utf8')
    : ''
  const apiClientSource = fs.existsSync(apiPath)
    ? fs.readFileSync(apiPath, 'utf8')
    : ''
  const typesSource = fs.existsSync(typesFile)
    ? fs.readFileSync(typesFile, 'utf8')
    : ''
  if (indexSource && apiClientSource && typesSource) {
    const responseResult = cloudResponse.analyzeCloudResponses({
      apiSource: apiClientSource,
      indexSource,
      typesSource
    })
    responseResult.problems.forEach(p => errors.push(p))
    if (responseResult.checked.length === 0) {
      warnings.push(
        '未发现可校验的 callApi 返回类型与对象字面量 return，跳过返回字段一致性检查'
      )
    }
  } else {
    warnings.push('缺少云函数入口或客户端 api/types，跳过返回字段一致性检查')
  }
}

// 8.51 下拉刷新配置与生命周期处理函数一致性：页面 TS 定义了 onPullDownRefresh 但
//      页面 json 未开启 enablePullDownRefresh（且未从 app.json window 继承）时
//      下拉手势永远不触发该生命周期；反过来 json 开了 enablePullDownRefresh 但
//      TS 没定义 onPullDownRefresh 时下拉转圈无人调用 stopPullDownRefresh 收起。
//      页面 json 显式配置优先于 app.json window 继承值。见 scripts/pull-down-config.js。
{
  const pullDownConfig = require('./pull-down-config')
  const registeredPages = appJson.pages || []
  const pageSources = {}
  const pageConfigs = {}
  for (const page of registeredPages) {
    if (typeof page !== 'string' || !page) {
      continue
    }
    const tsPath = path.join(ROOT, page + '.ts')
    if (fs.existsSync(tsPath)) {
      pageSources[page] = fs.readFileSync(tsPath, 'utf8')
    }
    const jsonPath = path.join(ROOT, page + '.json')
    if (parsedJsonByFile[jsonPath]) {
      pageConfigs[page] = parsedJsonByFile[jsonPath]
    }
  }
  for (const problem of pullDownConfig.checkPullDownConfig({
    pages: registeredPages,
    pageSources,
    pageConfigs,
    appWindow: appJson.window || {}
  })) {
    errors.push(problem)
  }
  if (pullDownConfig.countCheckedPages(registeredPages) === 0) {
    warnings.push('未发现已注册页面，跳下拉刷新配置一致性检查')
  }
}

// 8.52 WXML wx:key 取值有效性：wx:key 只支持 *this 或 item 的唯一属性名——
//      wx:key="index" 不会引用循环下标变量，而是被当成 item.index（列表项没有
//      index 字段时所有项 key 都是 undefined，增删重排时节点复用错位）；写成
//      wx:for-item 变量名、{{ }} 动态表达式、空值或非法属性名同理无效。
//      缺失 wx:key 仍由 5.5 节校验。见 scripts/wx-key.js。
{
  const wxKey = require('./wx-key')
  let checkedTags = 0
  for (const file of files.filter(f => f.endsWith('.wxml'))) {
    const rel = path.relative(ROOT, file).replace(/\\/g, '/')
    const wxmlSource = fs.readFileSync(file, 'utf8')
    checkedTags += wxKey.countWxForTags(wxmlSource)
    for (const problem of wxKey.findKeyProblems(wxmlSource)) {
      errors.push(`${rel}: ${problem}`)
    }
  }
  if (checkedTags === 0) {
    warnings.push('未发现 wx:for 标签，跳过 wx:key 取值有效性检查')
  }
}

// 8.53 WXML 嵌套事件绑定冒泡一致性：冒泡事件（tap / longpress / touchstart /
//      touchmove / touchend / touchcancel）在子元素触发后会冒泡到所有祖先——
//      祖先 bindtap / bindlongpress 与内部 bind 同事件重叠时里外两个处理器都会
//      执行（点内部「收藏」同时触发整卡打开、长按单品同时复制整单）；内层必须用
//      catch<event> 或内外之间隔 catch 边界；同一元素 bind+catch、重复 bind 一并
//      报出；capture-bind 属捕获阶段监听不误报。见 scripts/wxml-event-bubble.js。
{
  const wxmlEventBubble = require('./wxml-event-bubble')
  let checkedBindings = 0
  for (const file of files.filter(f => f.endsWith('.wxml'))) {
    const rel = path.relative(ROOT, file).replace(/\\/g, '/')
    const wxmlSource = fs.readFileSync(file, 'utf8')
    checkedBindings += wxmlEventBubble.countEventBindings(wxmlSource)
    for (const problem of wxmlEventBubble.findEventBubbleProblems(wxmlSource)) {
      errors.push(`${rel}: ${problem}`)
    }
  }
  if (checkedBindings === 0) {
    warnings.push('未发现冒泡事件绑定，跳过嵌套事件冒泡一致性检查')
  }
}

// 8.54 Promise `.then()` 链拒绝处理一致性：不带拒绝处理器的 `.then(onFulfilled)`
//      链在 Promise 被拒绝时不会调用回调，拒绝直接冒泡成「未处理的 Promise 拒绝」
//      ——小程序不报错、页面无提示；onShow 里 `store.syncFromCloud(true).then(...)`
//      云同步在 strict 模式失败会上抛，整条链无人兜底。链上必须有 `.catch()` 或
//      双参 `.then(onFulfilled, onRejected)`；`.finally()` 不吞拒绝；链被 await /
//      return / 赋值给变量时视为把拒绝责任交给调用方放行。见 scripts/then-catch.js。
{
  const thenCatch = require('./then-catch')
  let checkedChains = 0
  for (const file of files.filter(f => f.endsWith('.ts'))) {
    const rel = path.relative(ROOT, file).replace(/\\/g, '/')
    const tsSource = fs.readFileSync(file, 'utf8')
    checkedChains += thenCatch.countThenChains(tsSource)
    for (const problem of thenCatch.checkThenChains(tsSource)) {
      errors.push(`${rel}: ${problem}`)
    }
  }
  if (checkedChains === 0) {
    warnings.push('未发现 .then() 链，跳过 Promise 链拒绝处理检查')
  }
}

// 8.55 云函数数据库集合查询未显式 limit 检查：云函数端集合查询 `.get()` 默认且
//      单次最多返回 100 条，不写 `.limit()` 时超出部分被静默截断、不报错——
//      菜品/分类/订单/统计查询超过 100 条数据就悄悄少读少算。每个集合查询
//      `.get()` 调用链上必须显式 `.limit(...)`；`.doc(id).get()` 单文档读取与
//      `where({ _id: _.in(ids) }).get()` 按主键精确取（入参数组已限量）放行。
//      见 scripts/cloud-query-limit.js。
{
  const cloudQueryLimit = require('./cloud-query-limit')
  const cloudRoot = path.join(PROJECT_ROOT, 'cloudfunctions')
  let checkedGets = 0
  if (fs.existsSync(cloudRoot)) {
    const stack = [cloudRoot]
    while (stack.length) {
      const cur = stack.pop()
      for (const item of fs.readdirSync(cur, { withFileTypes: true })) {
        if (item.name === 'node_modules') {
          continue
        }
        const full = path.join(cur, item.name)
        if (item.isDirectory()) {
          stack.push(full)
          continue
        }
        if (!item.name.endsWith('.js')) {
          continue
        }
        const rel = path.relative(PROJECT_ROOT, full).replace(/\\/g, '/')
        const source = fs.readFileSync(full, 'utf8')
        const result = cloudQueryLimit.analyzeQueryLimits(source)
        checkedGets += result.checked
        for (const problem of result.problems) {
          errors.push(`${rel}: ${problem}`)
        }
      }
    }
  }
  if (checkedGets === 0) {
    warnings.push('未发现云函数集合查询 .get()，跳过查询 limit 检查')
  }
}

// 8.56 WXML 静态字面量布尔属性与条件指令一致性：WXML 里没包 {{ }} 的属性值一律
//      按字符串传——内置组件布尔属性写 checked="false" 是非空字符串按 true 处理
//      （想关掉却打开了）；wx:if="false" / wx:if="showList" 恒为真、分支永远渲染；
//      wx:for="list" 会把字符串逐字符遍历。布尔属性不写值的简写与静态 "true" 放行，
//      自定义组件标签的属性由 component-props 按声明类型校验、不走布尔属性规则。
//      见 scripts/wxml-literal-bool.js。
{
  const wxmlLiteralBool = require('./wxml-literal-bool')
  let checkedLiteralBool = 0
  for (const file of files.filter(f => f.endsWith('.wxml'))) {
    const jsonPath = file.replace(/\.wxml$/, '.json')
    let ownComponents = {}
    if (fs.existsSync(jsonPath)) {
      try {
        ownComponents =
          JSON.parse(fs.readFileSync(jsonPath, 'utf8')).usingComponents || {}
      } catch (e) {
        ownComponents = {}
      }
    }
    const declared = Object.assign({}, globalComponents, ownComponents)
    const rel = path.relative(ROOT, file).replace(/\\/g, '/')
    const source = fs.readFileSync(file, 'utf8')
    checkedLiteralBool += wxmlLiteralBool.countCheckedLiteralBoolAttrs(
      source,
      declared
    )
    for (const problem of wxmlLiteralBool.checkWxmlLiteralBool(
      source,
      declared
    )) {
      errors.push(`${rel}: ${problem}`)
    }
  }
  if (checkedLiteralBool === 0) {
    warnings.push('未发现布尔属性或条件指令绑定，跳过静态字面量布尔检查')
  }
}

if (warnings.length) {
  console.log('提示:')
  warnings.forEach(w => console.log('  - ' + w))
}

if (errors.length) {
  console.error(`自检失败，共 ${errors.length} 个问题:`)
  errors.forEach(e => console.error('  - ' + e))
  process.exit(1)
}

console.log(
  `自检通过：${(appJson.pages || []).length} 个页面，${files.length} 个文件。`
)
