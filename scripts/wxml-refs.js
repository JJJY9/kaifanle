/**
 * WXML 静态一致性校验的纯函数（供 scripts/check-project.js 与单测共用）：
 * - 事件绑定（bindtap / catchtap / bind:input 等）的处理函数必须在对应页面的 TS 中定义，
 *   否则交互静默失效（点了没反应、输入不回写）。
 * - wx:for 循环必须带 wx:key，避免列表 diff 复用错乱。
 */

function stripComments(source) {
  return String(source || '').replace(/<!--[\s\S]*?-->/g, '')
}

function escapeRegExp(text) {
  return String(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

// 返回 [{ type, handler }]，type 形如 'bindtap' / 'catch:tap'。
// 动态绑定（值含 {{ }}）跳过：运行时才知道函数名，静态无法校验。
function extractEventHandlers(source) {
  const text = stripComments(source)
  const re = /(?:^|\s)((?:bind|catch|capture-bind|capture-catch|mut-bind)(?::|-)?[a-zA-Z]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g
  const handlers = []
  let match
  while ((match = re.exec(text))) {
    const value = String(match[2] !== undefined ? match[2] : match[3] || '').trim()
    if (!value || value.indexOf('{{') > -1) {
      continue
    }
    handlers.push({ type: match[1], handler: value })
  }
  return handlers
}

// 在 TS 源码里找方法定义：`onTap(` 方法简写或 `onTap:` 属性赋值。
// `this.onTap(` 这类调用因前面是点号不会误判为定义。
function hasHandlerDefinition(tsSource, handler) {
  const text = String(tsSource || '')
  const name = escapeRegExp(handler)
  const re = new RegExp(
    `(?:^|[^A-Za-z0-9_$.])${name}\\s*(?:\\(|:)`
  )
  return re.test(text)
}

// 找出缺少 wx:key 的 wx:for 标签（wx:for-item / wx:for-index 不算）。
function findLoopsWithoutKey(source) {
  const text = stripComments(source)
  const tagRe = /<([a-zA-Z][a-zA-Z0-9-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/g
  const problems = []
  let match
  while ((match = tagRe.exec(text))) {
    const name = match[1]
    const attrs = match[2] || ''
    if (!/(?:^|\s)wx:for\s*=/.test(attrs)) {
      continue
    }
    if (!/(?:^|\s)wx:key\s*=/.test(attrs)) {
      problems.push(`<${name}> 上的 wx:for 缺少 wx:key`)
    }
  }
  return problems
}

// wxml 与对应 ts 一起校验，返回问题描述数组（空数组表示通过）。
function checkWxmlRefs(wxml, ts) {
  const problems = []
  const handlers = extractEventHandlers(wxml)
  const seen = {}
  for (const item of handlers) {
    const key = item.type + '=' + item.handler
    if (seen[key]) {
      continue
    }
    seen[key] = true
    if (!hasHandlerDefinition(ts, item.handler)) {
      problems.push(`${item.type}="${item.handler}" 在对应 TS 中找不到处理函数`)
    }
  }
  findLoopsWithoutKey(wxml).forEach(problem => problems.push(problem))
  return problems
}

module.exports = {
  extractEventHandlers,
  hasHandlerDefinition,
  findLoopsWithoutKey,
  checkWxmlRefs
}
