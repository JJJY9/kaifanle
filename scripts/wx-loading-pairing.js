/**
 * wx.showLoading / wx.hideLoading 配对一致性静态校验纯函数
 * （供 scripts/check-project.js 与单测共用）：
 * wx.showLoading 弹出的原生 loading 层（多数调用还带 mask: true）
 * 一旦没有配对的 wx.hideLoading，会一直留在屏幕上挡住全部点击，
 * 用户只能杀进程重进，编译与运行时都不会报任何错。常见写法错误：
 * - 只 show 忘了 hide；
 * - show 后 await 抛错时 hide 永远执行不到（hide 只在 try 尾部、
 *   catch 里既没有 hide 也不吞错继续往下走、也没有 finally）。
 *
 * 判定口径（宁漏不误报）：
 * - 规则 A：每个 wx.showLoading 之后，在同一个函数字面范围内必须存在
 *   wx.hideLoading（嵌套回调里的 hide 也算，兼容 .then(() => hide()) 写法），
 *   否则报错；
 * - 规则 B：wx.showLoading 到其后第一个 wx.hideLoading 之间的 `await`
 *   （同一函数作用域，嵌套回调里的 await 不算）必须被某个 try 保护——
 *   该 try 的 finally 或 catch 里有同作用域的 hideLoading，或 catch 不
 *   吞错退出（无顶层 return/throw/continue/break）且 try 之后还有 hideLoading；
 *   否则 await 抛错时 loading 卡住，报错；
 * - 注释、字符串、模板字符串里的同形文本已被 maskSource 掩码，不会误报；
 * - 非 wx.loading 对象上的同名方法（如 service.showLoading()）不校验。
 */

const { maskSource, lineAt } = require('./ui-dialog-limits')

function skipWs(text, i) {
  while (i < text.length && /\s/.test(text[i])) i++
  return i
}

function findMatchingBracket(masked, openIndex) {
  const open = masked[openIndex]
  const close = open === '(' ? ')' : open === '{' ? '}' : ']'
  let depth = 0
  for (let i = openIndex; i < masked.length; i++) {
    const ch = masked[i]
    if (ch === open) {
      depth++
    } else if (ch === close) {
      depth--
      if (depth === 0) {
        return i
      }
    }
  }
  return -1
}

// `function` 关键字声明的函数体 `{` 位置（含 function* / async function / 具名）。
function findFunctionBracePositions(masked) {
  const set = new Set()
  const re = /\bfunction\b/g
  let m
  while ((m = re.exec(masked))) {
    const before = masked[m.index - 1]
    if (before && /[\w$.]/.test(before)) {
      continue
    }
    let i = skipWs(masked, m.index + 'function'.length)
    if (masked[i] === '*') {
      i = skipWs(masked, i + 1)
    }
    while (i < masked.length && /[\w$]/.test(masked[i])) i++
    i = skipWs(masked, i)
    if (masked[i] !== '(') {
      continue
    }
    const close = findMatchingBracket(masked, i)
    if (close < 0) {
      continue
    }
    const brace = skipWs(masked, close + 1)
    if (masked[brace] === '{') {
      set.add(brace)
    }
  }
  return set
}

// 箭头函数带块体：`{` 往前跳过空白是 `=>`。
function isArrowBrace(masked, braceIndex) {
  let i = braceIndex - 1
  while (i >= 0 && /\s/.test(masked[i])) i--
  return masked[i] === '>' && masked[i - 1] === '='
}

// 花括号嵌套结构：记录每个块的闭合位置、是否函数体与所属最近函数作用域。
function analyzeStructure(masked) {
  const fnKeywordBraces = findFunctionBracePositions(masked)
  const nodes = new Map()
  const stack = []
  for (let i = 0; i < masked.length; i++) {
    const ch = masked[i]
    if (ch === '{') {
      const isFunction = fnKeywordBraces.has(i) || isArrowBrace(masked, i)
      const parent = stack.length ? stack[stack.length - 1] : null
      const node = {
        id: i,
        close: -1,
        isFunction,
        fnScope: isFunction ? i : parent ? parent.fnScope : -1,
        parentNode: parent
      }
      nodes.set(i, node)
      stack.push(node)
    } else if (ch === '}') {
      const node = stack.pop()
      if (node) {
        node.close = i
      }
    }
  }
  return nodes
}

// 某源码位置所处的最近花括号块（无则 null）。
function nodeAt(nodes, pos) {
  let best = null
  for (const node of nodes.values()) {
    if (node.id < pos && (node.close === -1 || pos < node.close)) {
      if (!best || node.id > best.id) {
        best = node
      }
    }
  }
  return best
}

function fnScopeAt(nodes, pos) {
  const node = nodeAt(nodes, pos)
  return node ? node.fnScope : -1
}

// 函数作用域对应源码区间；-1（模块顶层）视为整份文件。
function fnSpan(nodes, fnScope, len) {
  if (fnScope === -1) {
    return { start: 0, end: len }
  }
  const node = nodes.get(fnScope)
  if (!node || node.close < 0) {
    return null
  }
  return { start: node.id, end: node.close }
}

function extractLoadingCalls(raw, masked, nodes) {
  const calls = []
  const re = /\bwx\s*\.\s*(showLoading|hideLoading)\s*\(/g
  let m
  while ((m = re.exec(masked))) {
    const before = masked[m.index - 1]
    if (before && /[\w$.]/.test(before)) {
      continue
    }
    calls.push({
      kind: m[1],
      index: m.index,
      line: lineAt(raw, m.index),
      fnScope: fnScopeAt(nodes, m.index)
    })
  }
  return calls
}

function extractAwaits(masked, nodes) {
  const awaits = []
  const re = /\bawait\b/g
  let m
  while ((m = re.exec(masked))) {
    const before = masked[m.index - 1]
    if (before && /[\w$.]/.test(before)) {
      continue
    }
    awaits.push({ index: m.index, fnScope: fnScopeAt(nodes, m.index) })
  }
  return awaits
}

// 找出全部 try 语句及其 catch / finally 区间。
function findTryStatements(masked, nodes) {
  const result = []
  const re = /\btry\b/g
  let m
  while ((m = re.exec(masked))) {
    const before = masked[m.index - 1]
    if (before && /[\w$.]/.test(before)) {
      continue
    }
    const tryOpen = skipWs(masked, m.index + 3)
    if (masked[tryOpen] !== '{') {
      continue
    }
    const tryClose = findMatchingBracket(masked, tryOpen)
    if (tryClose < 0) {
      continue
    }
    let i = skipWs(masked, tryClose + 1)
    let catchOpen = -1
    let catchClose = -1
    let finallyOpen = -1
    let finallyClose = -1
    if (/^catch\b/.test(masked.slice(i, i + 6))) {
      let j = skipWs(masked, i + 5)
      if (masked[j] === '(') {
        const closeParen = findMatchingBracket(masked, j)
        if (closeParen < 0) {
          continue
        }
        j = skipWs(masked, closeParen + 1)
      }
      if (masked[j] !== '{') {
        continue
      }
      catchOpen = j
      catchClose = findMatchingBracket(masked, j)
      if (catchClose < 0) {
        continue
      }
      i = skipWs(masked, catchClose + 1)
    }
    if (/^finally\b/.test(masked.slice(i, i + 8))) {
      const fOpen = skipWs(masked, i + 7)
      if (masked[fOpen] !== '{') {
        continue
      }
      finallyOpen = fOpen
      finallyClose = findMatchingBracket(masked, fOpen)
      if (finallyClose < 0) {
        continue
      }
    }
    if (catchOpen < 0 && finallyOpen < 0) {
      continue
    }
    result.push({
      tryOpen,
      tryClose,
      catchOpen,
      catchClose,
      finallyOpen,
      finallyClose,
      end: finallyClose >= 0 ? finallyClose : catchClose >= 0 ? catchClose : tryClose,
      fnScope: fnScopeAt(nodes, m.index)
    })
  }
  return result
}

function hasHideInRange(calls, start, end, fnScope) {
  return calls.some(
    c =>
      c.kind === 'hideLoading' &&
      c.index > start &&
      c.index < end &&
      c.fnScope === fnScope
  )
}

// catch 块是否会从同函数作用域直接退出（return/throw/break/continue），
// 嵌套回调里的这些关键字不算。
function catchExits(masked, nodes, block, fnScope) {
  const re = /\b(return|throw|break|continue)\b/g
  re.lastIndex = block.catchOpen + 1
  let m
  while ((m = re.exec(masked))) {
    if (m.index >= block.catchClose) {
      break
    }
    if (fnScopeAt(nodes, m.index) === fnScope) {
      return true
    }
  }
  return false
}

function isAwaitProtected(ctx, show, awaitCall) {
  const { masked, nodes, calls, tries } = ctx
  for (const T of tries) {
    if (T.fnScope !== show.fnScope) {
      continue
    }
    if (!(T.tryOpen < awaitCall.index && awaitCall.index < T.tryClose)) {
      continue
    }
    if (
      T.finallyOpen >= 0 &&
      hasHideInRange(calls, T.finallyOpen, T.finallyClose, show.fnScope)
    ) {
      return true
    }
    if (T.catchOpen >= 0) {
      if (hasHideInRange(calls, T.catchOpen, T.catchClose, show.fnScope)) {
        return true
      }
      if (!catchExits(masked, nodes, T, show.fnScope)) {
        const hideAfter = calls.find(
          c =>
            c.kind === 'hideLoading' &&
            c.index > T.end &&
            c.index > show.index &&
            c.fnScope === show.fnScope
        )
        if (hideAfter) {
          return true
        }
      }
    }
  }
  return false
}

function countShowLoadingCalls(source) {
  const masked = maskSource(String(source || ''))
  const nodes = analyzeStructure(masked)
  return extractLoadingCalls(String(source || ''), masked, nodes).filter(
    c => c.kind === 'showLoading'
  ).length
}

// 校验 showLoading / hideLoading 配对，返回问题描述数组（按行号排序）。
function checkLoadingPairing(source) {
  const raw = String(source || '')
  const masked = maskSource(raw)
  const nodes = analyzeStructure(masked)
  const calls = extractLoadingCalls(raw, masked, nodes)
  const shows = calls.filter(c => c.kind === 'showLoading')
  if (!shows.length) {
    return []
  }
  const awaits = extractAwaits(masked, nodes)
  const tries = findTryStatements(masked, nodes)
  const ctx = { masked, nodes, calls, tries }
  const problems = []

  for (const show of shows) {
    const span = fnSpan(nodes, show.fnScope, masked.length)
    if (!span) {
      continue
    }
    const hideAfter = calls.find(
      c =>
        c.kind === 'hideLoading' &&
        c.index > show.index &&
        c.index < span.end &&
        (show.fnScope === -1 || c.index > span.start)
    )
    if (!hideAfter) {
      problems.push(
        `第 ${show.line} 行 wx.showLoading 之后同一函数内没有 wx.hideLoading，loading 会一直留在屏幕上挡住操作`
      )
      continue
    }
    for (const awaitCall of awaits) {
      if (awaitCall.fnScope !== show.fnScope) {
        continue
      }
      if (awaitCall.index <= show.index || awaitCall.index >= hideAfter.index) {
        continue
      }
      if (!isAwaitProtected(ctx, show, awaitCall)) {
        const awaitLine = lineAt(raw, awaitCall.index)
        problems.push(
          `第 ${show.line} 行 wx.showLoading 后第 ${awaitLine} 行的 await 抛错时 wx.hideLoading 不会执行（该 await 不在带 hideLoading 的 catch/finally 的 try 里），loading 会卡住；请把 hideLoading 放进 finally 或 catch`
        )
      }
    }
  }

  problems.sort((a, b) => {
    const la = parseInt((a.match(/第 (\d+) 行/) || [])[1] || '0', 10)
    const lb = parseInt((b.match(/第 (\d+) 行/) || [])[1] || '0', 10)
    return la - lb
  })
  return problems
}

module.exports = {
  checkLoadingPairing,
  countShowLoadingCalls
}
