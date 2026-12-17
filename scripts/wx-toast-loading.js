/**
 * wx.showToast 与 wx.hideLoading 调用顺序静态一致性校验纯函数
 * （供 scripts/check-project.js 与单测共用）：
 * 微信小程序的 showToast 与 showLoading 共用同一个原生提示层——
 * showToast 之后调用 wx.hideLoading 会把刚弹出的提示一并关掉，用户只看见
 * 一闪而过甚至完全看不到。常见写法错误是在 try 块内 showToast、finally
 * 里 hideLoading（finally 立即执行），或同一代码块里先 toast 后 hide。
 * 编译与运行时都不会提醒，历史多轮都修过这类问题。
 *
 * 判定口径（宁漏不误报）：
 * - 规则 A：同一个花括号代码块内，wx.showToast 文本位置早于 wx.hideLoading
 *   → 报错；
 * - 规则 B：try 块体内（与 try 同一函数作用域的同步调用，排除回调/嵌套
 *   函数体里的异步 toast）有 wx.showToast，且该 try 的 finally 块里有
 *   wx.hideLoading → 报错；
 * - 注释、字符串、模板字符串里的同形文本已被 maskSource 掩码，不会误报；
 * - 对象方法简写形式的回调体不做函数边界识别（极罕见，可能误报，可加
 *   注释说明或改箭头函数）。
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

// 建立花括号嵌套结构：每个 { 的父块、是否为函数体、所属最近函数作用域。
function buildBlocks(masked) {
  const fnKeywordBraces = findFunctionBracePositions(masked)
  const nodes = new Map()
  const events = []
  const stack = []
  for (let i = 0; i < masked.length; i++) {
    const ch = masked[i]
    if (ch === '{') {
      const isFunction = fnKeywordBraces.has(i) || isArrowBrace(masked, i)
      const parent = stack.length ? stack[stack.length - 1] : null
      const node = {
        id: i,
        isFunction,
        fnScope: isFunction ? i : parent ? parent.fnScope : -1,
        parentBlock: parent ? parent.id : -1,
        parentNode: parent
      }
      nodes.set(i, node)
      stack.push(node)
      events.push({ pos: i, open: true, node })
    } else if (ch === '}') {
      const node = stack.pop()
      if (node) {
        events.push({ pos: i, open: false, node })
      }
    }
  }
  return { nodes, events }
}

// 某源码位置所处的花括号块（最近打开的未闭合块），无则 null。
function blockAt(events, pos) {
  let current = null
  for (const ev of events) {
    if (ev.pos >= pos) break
    if (ev.open) {
      current = ev.node
    } else {
      current = ev.node.parentNode
    }
  }
  return current
}

function extractCalls(raw, masked, events) {
  const calls = []
  const re = /\bwx\s*\.\s*(showToast|hideLoading)\s*\(/g
  let m
  while ((m = re.exec(masked))) {
    const node = blockAt(events, m.index)
    calls.push({
      kind: m[1],
      index: m.index,
      line: lineAt(raw, m.index),
      blockId: node ? node.id : -1,
      fnScope: node ? node.fnScope : -1
    })
  }
  return calls
}

// 找出全部带 finally 的 try 块范围。
function findTryFinallyBlocks(masked) {
  const blocks = []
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
    if (/^catch\b/.test(masked.slice(i, i + 5))) {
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
      const end = findMatchingBracket(masked, j)
      if (end < 0) {
        continue
      }
      i = skipWs(masked, end + 1)
    }
    if (!/^finally\b/.test(masked.slice(i, i + 7))) {
      continue
    }
    const finallyOpen = skipWs(masked, i + 7)
    if (masked[finallyOpen] !== '{') {
      continue
    }
    const finallyClose = findMatchingBracket(masked, finallyOpen)
    if (finallyClose < 0) {
      continue
    }
    blocks.push({ tryOpen, tryClose, finallyOpen, finallyClose })
  }
  return blocks
}

// 校验同文件里 showToast 是否会被随后的 hideLoading 立即关掉，返回问题描述数组。
function checkToastLoadingOrder(source) {
  const raw = String(source || '')
  const masked = maskSource(raw)
  const { nodes, events } = buildBlocks(masked)
  const calls = extractCalls(raw, masked, events)
  const problems = []
  const seen = new Set()

  // 规则 A：同一代码块内 showToast 早于 hideLoading
  const byBlock = new Map()
  for (const call of calls) {
    if (!byBlock.has(call.blockId)) {
      byBlock.set(call.blockId, [])
    }
    byBlock.get(call.blockId).push(call)
  }
  for (const group of byBlock.values()) {
    const hides = group.filter(c => c.kind === 'hideLoading')
    if (!hides.length) {
      continue
    }
    for (const call of group) {
      if (call.kind !== 'showToast') {
        continue
      }
      const nextHide = hides.find(h => h.index > call.index)
      if (!nextHide || seen.has(call.index)) {
        continue
      }
      seen.add(call.index)
      problems.push(
        `第 ${call.line} 行 wx.showToast 之后同一代码块里还有 wx.hideLoading（第 ${nextHide.line} 行），提示会被立即关掉；请先 hideLoading 再 showToast`
      )
    }
  }

  // 规则 B：try 体内 showToast + finally 内 hideLoading
  for (const block of findTryFinallyBlocks(masked)) {
    const tryNode = nodes.get(block.tryOpen)
    const tryFnScope = tryNode ? tryNode.fnScope : -1
    const finallyHide = calls.find(
      c =>
        c.kind === 'hideLoading' &&
        c.index > block.finallyOpen &&
        c.index < block.finallyClose &&
        c.fnScope === tryFnScope
    )
    if (!finallyHide) {
      continue
    }
    for (const call of calls) {
      if (call.kind !== 'showToast') {
        continue
      }
      if (call.index <= block.tryOpen || call.index >= block.tryClose) {
        continue
      }
      if (call.fnScope !== tryFnScope) {
        continue
      }
      if (seen.has(call.index)) {
        continue
      }
      seen.add(call.index)
      problems.push(
        `第 ${call.line} 行 wx.showToast 在 try 块里，但 finally 里有 wx.hideLoading（第 ${finallyHide.line} 行），finally 会把刚弹出的提示立刻关掉；请移到 finally 之后（先 hideLoading 再 showToast）`
      )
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
  checkToastLoadingOrder
}
