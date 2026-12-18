/**
 * Promise `.then()` 链拒绝处理一致性静态校验纯函数
 * （供 scripts/check-project.js 与单测共用）：
 * 不带拒绝处理器的 `.then(onFulfilled)` 链在 Promise 被拒绝时不会调用回调，
 * 拒绝直接冒泡成「未处理的 Promise 拒绝」（unhandledrejection）：小程序不报错、
 * 页面无任何提示，只有日志里一条警告。典型场景：onShow 里
 * `store.syncFromCloud(true).then(...)` 云同步在 strict 模式失败会上抛，
 * 整条链无人兜底。编译与 tsc 都不会发现。
 *
 * 判定口径（宁漏不误报）：
 * - 一条链 = 某个表达式后接 `.then(...)` / `.catch(...)` / `.finally(...)`
 *   链接（可跨行，也兼容 `?.` 可选链）；
 * - 链上任一链接是 `.catch(...)`，或某个 `.then(...)` 带两个及以上顶层参数
 *   （.then(onFulfilled, onRejected)），视为已处理拒绝；
 * - `.finally(...)` 不吞拒绝，单独出现不能算已处理；
 * - 链整体被 `await` / `return` 或赋值给变量（拒绝责任交给调用方 / 后续代码）
 *   时跳过；
 * - 注释、字符串、模板字符串、正则里的同形文本经 maskSource 掩码，不会误报；
 * - 回调函数体内嵌套的其他 `.then()` 链按各自独立的链单独判定。
 */

const { maskSource, lineAt } = require('./ui-dialog-limits')

const LINK_METHODS = new Set(['then', 'catch', 'finally'])

function skipWs(text, i) {
  while (i < text.length && /\s/.test(text[i])) i++
  return i
}

function findMatchingParen(masked, openIndex) {
  let depth = 0
  for (let i = openIndex; i < masked.length; i++) {
    const ch = masked[i]
    if (ch === '(') {
      depth++
    } else if (ch === ')') {
      depth--
      if (depth === 0) {
        return i
      }
    }
  }
  return -1
}

// 统计括号内顶层实参个数（depth 0 的逗号分隔）。
// 注意 maskSource 会把字符串字面量掩码成空白，纯字符串实参可能被少量低估，
// 只影响「双参 then」的识别边界，仓库里没有这种写法。
function countTopLevelArgs(masked, open, close) {
  if (close < 0) {
    return 0
  }
  let depth = 0
  let commas = 0
  let hasContent = false
  for (let i = open + 1; i < close; i++) {
    const ch = masked[i]
    if (ch === '(' || ch === '[' || ch === '{') {
      depth++
      hasContent = true
      continue
    }
    if (ch === ')' || ch === ']' || ch === '}') {
      depth--
      hasContent = true
      continue
    }
    if (depth === 0 && ch === ',') {
      commas++
      hasContent = true
      continue
    }
    if (!/\s/.test(ch)) {
      hasContent = true
    }
  }
  return hasContent ? commas + 1 : 0
}

// 抽取全部 Promise 链：每条链记录起始点、各链接方法与实参个数、是否已处理拒绝。
function extractChains(raw) {
  const masked = maskSource(String(raw || ''))
  const chains = []
  const claimed = new Set()
  const linkRe = /\.\s*(then|catch|finally)\s*\(/g
  let m
  while ((m = linkRe.exec(masked))) {
    const dotIndex = m.index
    if (claimed.has(dotIndex)) {
      continue
    }
    const before = masked[dotIndex - 1]
    if (before === '.') {
      // `...` 展开等非成员访问场景
      continue
    }
    const links = []
    let cur = {
      dotIndex,
      method: m[1],
      openParen: linkRe.lastIndex - 1
    }
    while (cur) {
      const close = findMatchingParen(masked, cur.openParen)
      if (close < 0) {
        break
      }
      links.push({
        dotIndex: cur.dotIndex,
        method: cur.method,
        argCount: countTopLevelArgs(masked, cur.openParen, close)
      })
      if (cur.dotIndex !== dotIndex) {
        claimed.add(cur.dotIndex)
      }
      let j = skipWs(masked, close + 1)
      let next = null
      if (masked[j] === '?') {
        j = skipWs(masked, j + 1)
      }
      if (masked[j] === '.') {
        const k = skipWs(masked, j + 1)
        const idMatch = /^[A-Za-z_$][\w$]*/.exec(masked.slice(k, k + 40))
        if (idMatch && LINK_METHODS.has(idMatch[0])) {
          const p = skipWs(masked, k + idMatch[0].length)
          if (masked[p] === '(') {
            next = { dotIndex: j, method: idMatch[0], openParen: p }
          }
        }
      }
      // 不推进 linkRe.lastIndex：回调参数体里的嵌套链排在续接链接之前，
      // 必须留给外层正则继续扫到；续接链接靠 claimed 集合跳过。
      cur = next
    }
    if (!links.length) {
      continue
    }
    const handled = links.some(
      link =>
        link.method === 'catch' || (link.method === 'then' && link.argCount >= 2)
    )
    chains.push({ start: dotIndex, links, handled })
  }
  return { masked, chains }
}

// 链是否把拒绝责任交了出去：同一语句片段里出现在 await / return / 赋值右侧。
function isTransferred(masked, dotIndex) {
  let i = dotIndex - 1
  const floor = Math.max(0, dotIndex - 2000)
  while (i >= floor) {
    const ch = masked[i]
    if (ch === ';' || ch === '{' || ch === '}') {
      break
    }
    i--
  }
  const segment = masked.slice(i + 1, dotIndex)
  if (/\bawait\b/.test(segment)) {
    return true
  }
  if (/\breturn\b/.test(segment)) {
    return true
  }
  // 单个 `=` 赋值（排除 == / === / => / != / <= / >= / 复合赋值）
  if (/(^|[^=!<>+\-*/%&|^?])=(?![=>])/.test(segment)) {
    return true
  }
  return false
}

// 统计含 `.then(` 链接的链数量（供 check-project 判断是否真的扫到了代码）。
function countThenChains(source) {
  const { chains } = extractChains(source)
  return chains.filter(chain => chain.links.some(link => link.method === 'then'))
    .length
}

// 校验 Promise 链拒绝处理，返回问题描述数组（按行号排序）。
function checkThenChains(source) {
  const raw = String(source || '')
  const { masked, chains } = extractChains(raw)
  const problems = []
  for (const chain of chains) {
    if (chain.handled) {
      continue
    }
    if (isTransferred(masked, chain.start)) {
      continue
    }
    const line = lineAt(raw, chain.start)
    const head = chain.links[0].method
    problems.push(
      `第 ${line} 行 Promise 链（.${head}() 开头）没有 .catch() 或双参 .then(onFulfilled, onRejected)，Promise 被拒绝时会变成未处理的 Promise 拒绝；请补 .catch()`
    )
  }
  problems.sort((a, b) => {
    const la = parseInt((a.match(/第 (\d+) 行/) || [])[1] || '0', 10)
    const lb = parseInt((b.match(/第 (\d+) 行/) || [])[1] || '0', 10)
    return la - lb
  })
  return problems
}

module.exports = {
  checkThenChains,
  countThenChains
}
