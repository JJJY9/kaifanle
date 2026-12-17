/**
 * 生命周期资源清理静态一致性校验纯函数（供 scripts/check-project.js 与单测共用）：
 * 1. 页面/组件 TS 定义了 onPullDownRefresh 时，方法体内必须调用
 *    wx.stopPullDownRefresh()——否则下拉刷新转圈永远不收起来，用户以为卡死；
 * 2. 赋给 this._x / (this as any)._x / 模块或局部变量的定时器
 *    （`lhs = setInterval(...)` / `lhs = setTimeout(...)`），同文件里必须存在对同一
 *    lhs 的清理调用（setInterval ↔ clearInterval、setTimeout ↔ clearTimeout），
 *    写错清理函数也报错——未赋值的 setTimeout（Promise 包装、一次性延迟）不参与；
 * 3. `lhs = xxx.subscribe(...)` 订阅必须在同文件里调用过退订函数（this._unsub() /
 *    self._unsub() / unsub()）；存在 `.subscribe(` 调用却没有赋给任何变量（退订函数
 *    被丢弃、监听器永久泄漏）也报错。
 * 注释与字符串内容不参与匹配（保留引号与换行、下标对齐）。
 */

const tsDataRefs = require('./ts-data-refs')
const wxmlDataset = require('./wxml-dataset')

function maskSource(source) {
  return tsDataRefs.maskStrings(tsDataRefs.stripComments(source))
}

// 规范化定时器目标的写法：(this as any)._x → this._x，去掉空白。
function normalizeTarget(raw) {
  return String(raw || '')
    .replace(/\s+/g, '')
    .replace(/^\(thisasany\)/, 'this')
}

// "this._x / (this as any)._x / 标识符" 目标表达式片段。
const TARGET_PAT = '(?:\\(\\s*this\\s+as\\s+any\\s*\\)|this)\\s*\\.\\s*[A-Za-z_$][\\w$]*|[A-Za-z_$][\\w$]*'

// 收集 `lhs = setInterval(...) / setTimeout(...)` 赋值（去重保序）。
// kind: 'interval' | 'timeout'，target 为规范化后的左值。
function extractTimerBindings(source) {
  const masked = maskSource(source)
  const re = new RegExp(
    `(?<![.\\w$])(${TARGET_PAT})\\s*=(?![=>])\\s*(setInterval|setTimeout)\\s*\\(`,
    'g'
  )
  const out = []
  const seen = new Set()
  let match
  while ((match = re.exec(masked))) {
    const target = normalizeTarget(match[1])
    const kind = match[2] === 'setInterval' ? 'interval' : 'timeout'
    const key = `${kind}:${target}`
    if (seen.has(key)) {
      continue
    }
    seen.add(key)
    out.push({ kind, target, index: match.index })
  }
  return out
}

// 收集 `clearInterval(x) / clearTimeout(x)` 调用。
function extractTimerClears(source) {
  const masked = maskSource(source)
  const re = new RegExp(`(clearInterval|clearTimeout)\\s*\\(\\s*(${TARGET_PAT})\\s*\\)`, 'g')
  const out = []
  let match
  while ((match = re.exec(masked))) {
    out.push({
      fn: match[1],
      target: normalizeTarget(match[2]),
      index: match.index
    })
  }
  return out
}

// 定时器创建与清理配对校验。
function checkTimerCleanup(source) {
  const bindings = extractTimerBindings(source)
  if (!bindings.length) {
    return []
  }
  const clears = extractTimerClears(source)
  const problems = []
  for (const binding of bindings) {
    const creator = binding.kind === 'interval' ? 'setInterval' : 'setTimeout'
    const wantClear = binding.kind === 'interval' ? 'clearInterval' : 'clearTimeout'
    const matched = clears.filter(c => c.target === binding.target)
    if (!matched.length) {
      problems.push(
        `${binding.target} = ${creator}(...) 在本文件里从未被 ${wantClear} 清理（页面卸载后计时器继续运行泄漏）`
      )
      continue
    }
    if (!matched.some(c => c.fn === wantClear)) {
      problems.push(
        `${binding.target} 由 ${creator} 创建，却用 ${matched[0].fn} 清理（应使用 ${wantClear}）`
      )
    }
  }
  return problems
}

// onPullDownRefresh 方法体内是否调用 wx.stopPullDownRefresh()。
function checkPullDownStop(source) {
  const masked = maskSource(source)
  const body = wxmlDataset.findHandlerBody(masked, 'onPullDownRefresh')
  if (!body) {
    return []
  }
  if (/stopPullDownRefresh\s*\(/.test(body)) {
    return []
  }
  return [
    '定义了 onPullDownRefresh 但方法体内没有调用 wx.stopPullDownRefresh()，下拉刷新转圈不会收起'
  ]
}

const SUB_BIND_RE = new RegExp(
  `(?<![.\\w$])(${TARGET_PAT})\\s*=(?![=>])[^;\\n]*\\.\\s*subscribe\\s*\\(`,
  'g'
)

// 收集 `lhs = xxx.subscribe(...)` 订阅绑定，field 为左值最后一个标识符名。
function extractSubscriptionBindings(source) {
  const masked = maskSource(source)
  const out = []
  const seen = new Set()
  let match
  while ((match = SUB_BIND_RE.exec(masked))) {
    const target = normalizeTarget(match[1])
    const name = target.split('.').pop()
    if (!name || seen.has(name)) {
      continue
    }
    seen.add(name)
    out.push({ target, name, index: match.index })
  }
  return out
}

// 订阅必须保存退订函数并在同文件调用；未保存的订阅直接报错。
function checkSubscriptionCleanup(source) {
  const masked = maskSource(source)
  const callCount = (masked.match(/\.\s*subscribe\s*\(/g) || []).length
  if (!callCount) {
    return []
  }
  const bindings = extractSubscriptionBindings(source)
  const problems = []
  if (callCount > bindings.length) {
    problems.push(
      '存在未保存退订函数的 .subscribe(...) 调用（退订函数被丢弃，监听器永久泄漏）'
    )
  }
  for (const binding of bindings) {
    const invokeRe = new RegExp(
      `(?:^|[^\\w$])${binding.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*(?:\\?\\.)?\\s*\\(`,
      'g'
    )
    if (!invokeRe.test(masked)) {
      problems.push(
        `${binding.target} 保存了 subscribe 的退订函数，但本文件从未调用 ${binding.name}() 退订（页面卸载后监听器泄漏）`
      )
    }
  }
  return problems
}

module.exports = {
  maskSource,
  normalizeTarget,
  extractTimerBindings,
  extractTimerClears,
  checkTimerCleanup,
  checkPullDownStop,
  extractSubscriptionBindings,
  checkSubscriptionCleanup
}
