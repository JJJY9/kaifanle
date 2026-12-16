/**
 * WXML 类名与 WXSS 样式一致性的静态校验纯函数
 * （供 scripts/check-project.js 与单测共用）：
 * - WXML 标签上 class / hover-class / placeholder-class 的静态类名必须在对应
 *   WXSS 中定义过，否则拼错类名时样式静默失效（页面看起来「没生效」）；
 * - 页面可使用 app.wxss 里的全局类；自定义组件默认样式隔离（isolated），
 *   只能命中自身 WXSS（与小程序运行时生效范围一致）。
 * {{ }} 动态表达式里拼出的类名、`chip-{{type}}` 这类半动态类名无法静态判定，跳过。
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

module.exports = {
  extractWxmlClasses,
  extractWxssClasses,
  checkWxmlClasses
}
