/**
 * WXSS 引用静态一致性校验纯函数（供 scripts/check-project.js 与单测共用）：
 * - `var(--x)` 引用的 CSS 自定义属性必须在 app.wxss（全局）或所在文件
 *   WXSS 中定义过；带 fallback 的 `var(--x, #fff)` 属合法写法，跳过；
 *   拼错变量名时样式静默失效（颜色/圆角回落到初始值）。
 * - `animation` / `animation-name` 引用的动画名必须在同作用域 `@keyframes`
 *   中定义过：页面可用 app.wxss + 自身 WXSS，自定义组件默认样式隔离只看自身；
 *   拼错动画名时动画静默不播放。
 * - 定义后从未被引用的 `@keyframes` 报错；CSS 自定义属性不查「未使用」，
 *   因为 app.wxss 的调色板 token（--blue/--pink/--green/--muted 等）是
 *   刻意保留的备用色，不属于失效引用。
 */

const COMMENT_RE = /\/\*[\s\S]*?\*\//g

// animation 简写/长写里不是动画名的关键字
const ANIMATION_KEYWORDS = new Set([
  'none',
  'normal',
  'reverse',
  'alternate',
  'alternate-reverse',
  'infinite',
  'forwards',
  'backwards',
  'both',
  'running',
  'paused',
  'ease',
  'linear',
  'ease-in',
  'ease-out',
  'ease-in-out',
  'step-start',
  'step-end',
  'initial',
  'inherit',
  'unset',
  'revert'
])

function stripComments(source) {
  return String(source || '').replace(COMMENT_RE, '')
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

// 抽出 WXSS 里的自定义属性声明（`--name: value`），返回 Set（保序）。
function extractCssVarDefs(source) {
  const text = stripComments(source)
  const defs = new Set()
  const re = /(?:^|[;{])\s*(--[A-Za-z0-9_-]+)\s*:/g
  let match
  while ((match = re.exec(text))) {
    defs.add(match[1])
  }
  return defs
}

// 抽出 `var(--name)` / `var(--name, fallback)` 引用：[{ name, hasFallback }]。
function extractCssVarRefs(source) {
  const text = stripComments(source)
  const refs = []
  const re = /var\(\s*(--[A-Za-z0-9_-]+)\s*(,?)/g
  let match
  while ((match = re.exec(text))) {
    refs.push({ name: match[1], hasFallback: match[2] === ',' })
  }
  return refs
}

// 抽出 `@keyframes name`（兼容 `@-webkit-keyframes`），返回 Set（保序）。
function extractKeyframes(source) {
  const text = stripComments(source)
  const names = new Set()
  const re = /@(?:-[a-z]+-)?keyframes\s+([A-Za-z_-][A-Za-z0-9_-]*)/gi
  let match
  while ((match = re.exec(text))) {
    names.add(match[1])
  }
  return names
}

function splitTopLevel(value) {
  const parts = []
  let depth = 0
  let start = 0
  for (let i = 0; i < value.length; i++) {
    const ch = value[i]
    if (ch === '(') {
      depth++
    } else if (ch === ')') {
      depth = Math.max(0, depth - 1)
    } else if (ch === ',' && depth === 0) {
      parts.push(value.slice(start, i))
      start = i + 1
    }
  }
  parts.push(value.slice(start))
  return parts
}

// 抽出 `animation` / `animation-name` 声明里引用的动画名（跳过关键字、
// 时长、缓动函数与含 var() 的动态声明）。
function extractAnimationRefs(source) {
  const text = stripComments(source)
  const names = []
  const declRe =
    /(?:^|[;{])\s*(?:-[a-z]+-)?(animation-name|animation)\s*:\s*([^;}]+)/g
  let match
  while ((match = declRe.exec(text))) {
    const prop = match[1]
    const value = match[2].trim()
    if (!value) {
      continue
    }
    for (const part of splitTopLevel(value)) {
      const trimmed = part.trim()
      if (!trimmed || trimmed.includes('var(')) {
        continue
      }
      if (prop === 'animation-name') {
        const lower = trimmed.toLowerCase()
        if (
          /^[A-Za-z_-][A-Za-z0-9_-]*$/.test(trimmed) &&
          !ANIMATION_KEYWORDS.has(lower)
        ) {
          names.push(trimmed)
        }
        continue
      }
      const stripped = trimmed.replace(/[A-Za-z-]+\([^)]*\)/g, ' ')
      for (const token of stripped.split(/\s+/)) {
        if (!token) {
          continue
        }
        if (ANIMATION_KEYWORDS.has(token.toLowerCase())) {
          continue
        }
        if (/^[\d.]+(?:m?s)?$/i.test(token)) {
          continue
        }
        if (/^[A-Za-z_-][A-Za-z0-9_-]*$/.test(token)) {
          names.push(token)
        }
        break
      }
    }
  }
  return names
}

// 校验 `var(--x)` 引用的自定义属性是否都在 definedVars 里（无 fallback 才报）。
function checkWxssVars(source, definedVars) {
  const allowed = toSet(definedVars)
  const problems = []
  const seen = new Set()
  for (const ref of extractCssVarRefs(source)) {
    if (ref.hasFallback || allowed.has(ref.name)) {
      continue
    }
    if (seen.has(ref.name)) {
      continue
    }
    seen.add(ref.name)
    problems.push(`var(${ref.name}) 引用的自定义属性未定义`)
  }
  return problems
}

// 校验 animation 引用的动画名是否都在 definedKeyframes 里。
function checkWxssAnimations(source, definedKeyframes) {
  const allowed = toSet(definedKeyframes)
  const problems = []
  const seen = new Set()
  for (const name of extractAnimationRefs(source)) {
    if (allowed.has(name)) {
      continue
    }
    if (seen.has(name)) {
      continue
    }
    seen.add(name)
    problems.push(`animation 引用的动画 "${name}" 未在当前作用域 @keyframes 中定义`)
  }
  return problems
}

// 找出当前文件里定义、但在 usedNames 中从未出现的 @keyframes。
function findUnusedKeyframes(source, usedNames) {
  const used = toSet(usedNames)
  const problems = []
  for (const name of extractKeyframes(source)) {
    if (used.has(name)) {
      continue
    }
    problems.push(`@keyframes "${name}" 定义后从未被使用`)
  }
  return problems
}

module.exports = {
  stripComments,
  extractCssVarDefs,
  extractCssVarRefs,
  extractKeyframes,
  extractAnimationRefs,
  checkWxssVars,
  checkWxssAnimations,
  findUnusedKeyframes
}
