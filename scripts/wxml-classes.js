/**
 * WXML 类名与 WXSS 样式一致性的静态校验纯函数
 * （供 scripts/check-project.js 与单测共用）：
 * - WXML 标签上 class / hover-class / placeholder-class 的静态类名必须在对应
 *   WXSS 中定义过，否则拼错类名时样式静默失效（页面看起来「没生效」）；
 * - class / hover-class 动态表达式 `{{ cond ? 'a' : 'b' }}` 里作为结果分支出现的
 *   字符串字面量同样是最终类名（如 `'is-soldout'`），也必须能在 WXSS 找到定义；
 *   比较操作数（`status === 'soldout'`）、函数调用参数（`indexOf('x')`）与字符串
 *   拼接片段（`'tag-' + type`）不是完整类名，跳过；`chip-{{type}}` 这类半动态类名
 *   无法静态判定，跳过；
 * - 页面可使用 app.wxss 里的全局类；自定义组件默认样式隔离（isolated），
 *   只能命中自身 WXSS（与小程序运行时生效范围一致）。
 */

const CLASS_ATTR_RE = /(?:^|\s)(class|hover-class|placeholder-class)\s*=\s*(?:"([^"]*)"|'([^']*)')/g
const DYNAMIC_RE = /\{\{[\s\S]*?\}\}/g
const DYNAMIC_MARK = '\u0000'

function stripWxmlComments(source) {
  return String(source || '').replace(/<!--[\s\S]*?-->/g, '')
}

function toSet(value) {
  if (!value) {
    return new Set()
  }
  if (value instanceof Set) {
    return value
  }
  if (Array.isArray(value)) {
    return new Set(value.map(String))
  }
  if (typeof value === 'object') {
    return new Set(Object.keys(value))
  }
  return new Set()
}

// 抽出 WXML 中所有静态类名：[{ attr, name }]（同属性同名去重保序）。
function extractWxmlClasses(source) {
  const text = stripWxmlComments(source)
  const result = []
  const seen = {}
  CLASS_ATTR_RE.lastIndex = 0
  let match
  while ((match = CLASS_ATTR_RE.exec(text))) {
    const attr = match[1]
    const value = String(match[2] !== undefined ? match[2] : match[3] || '')
    const masked = value.replace(DYNAMIC_RE, DYNAMIC_MARK)
    for (const token of masked.split(/\s+/)) {
      if (!token) {
        continue
      }
      // 与 {{ }} 拼接出的半动态类名（如 chip-{{type}}）整段跳过
      if (token.indexOf(DYNAMIC_MARK) > -1) {
        continue
      }
      // hover-class="none" 是关闭点击态的特殊值，不是类名
      if (attr === 'hover-class' && token === 'none') {
        continue
      }
      const key = attr + '=' + token
      if (seen[key]) {
        continue
      }
      seen[key] = true
      result.push({ attr, name: token })
    }
  }
  return result
}

// 抽出 WXSS 里所有类选择器定义（`.foo`），返回 Set。
function extractWxssClasses(source) {
  const text = String(source || '').replace(/\/\*[\s\S]*?\*\//g, '')
  const classes = new Set()
  const chunkRe = /([^{}]*)\{/g
  let match
  while ((match = chunkRe.exec(text))) {
    const selector = match[1].trim()
    if (!selector) {
      continue
    }
    // @media / @keyframes / @import 等 at-rule 本身不是选择器；
    // 其中嵌套的普通规则会在后续 chunk 里被正常匹配到。
    if (/^@/.test(selector)) {
      continue
    }
    // 属性选择器 [href="a.b"] 里的点不是类选择器
    const cleaned = selector.replace(/\[[^\]]*\]/g, ' ')
    const classRe = /\.(-?[A-Za-z_][A-Za-z0-9_-]*)/g
    let cls
    while ((cls = classRe.exec(cleaned))) {
      classes.add(cls[1])
    }
  }
  return classes
}

// 抽出 WXML 动态类名表达式里可能作为最终类名结果的字符串字面量。
// 返回 [{ attr, name, expr }]（按 attr + name 去重保序；expr 为所在 {{ }} 表达式，折叠空白）。
function extractDynamicClassNames(source) {
  const text = stripWxmlComments(source)
  const result = []
  const seen = {}
  CLASS_ATTR_RE.lastIndex = 0
  let match
  while ((match = CLASS_ATTR_RE.exec(text))) {
    const attr = match[1]
    if (attr === 'placeholder-class') {
      continue
    }
    const value = String(match[2] !== undefined ? match[2] : match[3] || '')
    if (value.indexOf('{{') === -1) {
      continue
    }
    DYNAMIC_RE.lastIndex = 0
    let dyn
    while ((dyn = DYNAMIC_RE.exec(value))) {
      const expr = dyn[0].slice(2, -2)
      const display = expr.replace(/\s+/g, ' ').trim()
      for (const name of extractExprClassLiterals(expr)) {
        if (attr === 'hover-class' && name === 'none') {
          continue
        }
        const key = attr + '=' + name
        if (seen[key]) {
          continue
        }
        seen[key] = true
        result.push({ attr, name, expr: display })
      }
    }
  }
  return result
}

// 从单个 {{ }} 表达式里提取「作为类名结果分支」的字符串字面量里的类名 token。
function extractExprClassLiterals(expr) {
  const tokens = []
  let i = 0
  while (i < expr.length) {
    const ch = expr[i]
    if (ch !== "'" && ch !== '"') {
      i++
      continue
    }
    // 找到闭合引号（支持反斜杠转义）
    let j = i + 1
    while (j < expr.length) {
      if (expr[j] === '\\' && j + 1 < expr.length) {
        j += 2
        continue
      }
      if (expr[j] === ch) {
        break
      }
      j++
    }
    if (j >= expr.length) {
      break
    }
    const literal = expr.slice(i + 1, j)
    let p = i - 1
    while (p >= 0 && /\s/.test(expr[p])) {
      p--
    }
    const prev = p >= 0 ? expr[p] : ''
    let n = j + 1
    while (n < expr.length && /\s/.test(expr[n])) {
      n++
    }
    const next = n < expr.length ? expr[n] : ''
    i = j + 1
    // 比较操作数 / 函数调用参数 / 下标键 / 字符串拼接片段都不是完整类名
    if ('(=!,<>[+'.indexOf(prev) > -1 || prev === ',' || next === '+') {
      continue
    }
    for (const token of literal.split(/\s+/)) {
      if (token) {
        tokens.push(token)
      }
    }
  }
  return tokens
}

// 校验 WXML 动态类名表达式里拼出的类名都能在 wxssClasses 里找到定义，
// 豁免规则与静态类名一致（hookClasses）。
function checkDynamicClasses(wxml, wxssClasses, hookClasses) {
  const allowed = toSet(wxssClasses)
  const hooks = toSet(hookClasses)
  const problems = []
  for (const item of extractDynamicClassNames(wxml)) {
    if (allowed.has(item.name) || hooks.has(item.name)) {
      continue
    }
    const snippet =
      item.expr.length > 60 ? item.expr.slice(0, 60) + '…' : item.expr
    problems.push(
      `${item.attr} 动态表达式中拼出的类名 "${item.name}" 在对应 WXSS 中找不到样式定义（{{ ${snippet} }}）`
    )
  }
  return problems
}

// 校验 WXML 中每个静态类名都能在 wxssClasses 里找到定义（或用 hookClasses
// 明确豁免，例如 mock UI 回归用作选择器钩子的无样式类名）。
// 返回问题描述数组（空数组表示通过）。
function checkWxmlClasses(wxml, wxssClasses, hookClasses) {
  const allowed = toSet(wxssClasses)
  const hooks = toSet(hookClasses)
  const problems = []
  for (const item of extractWxmlClasses(wxml)) {
    if (allowed.has(item.name) || hooks.has(item.name)) {
      continue
    }
    problems.push(`${item.attr}="${item.name}" 在对应 WXSS 中找不到样式定义`)
  }
  return problems
}

// 收集一段 WXML 里会被当作类名使用的全部名字（静态类名 + 动态表达式结果分支），返回 Set。
function collectWxmlClassNames(source) {
  const names = new Set()
  for (const item of extractWxmlClasses(source)) {
    names.add(item.name)
  }
  for (const item of extractDynamicClassNames(source)) {
    names.add(item.name)
  }
  return names
}

// 从 JS/TS 源码的字符串字面量（含模板字符串静态片段）里抽出可能作为类名使用的
// token。反向校验（WXSS → 使用方）时宁可多算「已使用」也不能误报，
// 所以注释与模板插值里的文本一并计入。
function extractScriptClassTokens(source) {
  const text = String(source || '')
  const tokens = new Set()
  const CLASS_TOKEN_RE = /^-?[A-Za-z_][A-Za-z0-9_-]*$/
  let i = 0
  while (i < text.length) {
    const ch = text[i]
    if (ch !== "'" && ch !== '"' && ch !== '`') {
      i++
      continue
    }
    let j = i + 1
    while (j < text.length) {
      if (text[j] === '\\' && j + 1 < text.length) {
        j += 2
        continue
      }
      if (text[j] === ch) {
        break
      }
      // 普通引号字符串不能跨行，遇到换行说明是误配的引号（如正则/撇号），
      // 截断在行尾避免把后面整段源码当成字符串内容
      if (ch !== '`' && text[j] === '\n') {
        break
      }
      j++
    }
    if (j >= text.length) {
      break
    }
    if (text[j] === ch) {
      for (const token of text.slice(i + 1, j).split(/\s+/)) {
        if (CLASS_TOKEN_RE.test(token)) {
          tokens.add(token)
        }
      }
      i = j + 1
    } else {
      i = j
    }
  }
  return tokens
}

// 找出 WXSS 里定义后从未被任何使用方（WXML 静态/动态类名、TS/JS 字符串里的
// 类名 token、测试钩子等）引用过的类选择器，按定义顺序返回类名数组。
function findUnusedWxssClasses(wxssSource, usedClasses) {
  const used = toSet(usedClasses)
  const unused = []
  for (const name of extractWxssClasses(wxssSource)) {
    if (!used.has(name)) {
      unused.push(name)
    }
  }
  return unused
}

module.exports = {
  extractWxmlClasses,
  extractDynamicClassNames,
  extractWxssClasses,
  extractScriptClassTokens,
  collectWxmlClassNames,
  findUnusedWxssClasses,
  checkWxmlClasses,
  checkDynamicClasses
}
