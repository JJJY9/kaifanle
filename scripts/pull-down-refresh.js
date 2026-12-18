/**
 * 下拉刷新失败路径停止转圈静态一致性校验纯函数（供 scripts/check-project.js 与单测共用）：
 * onPullDownRefresh 里常见写法 `this.load().then(() => wx.stopPullDownRefresh())`，
 * load() 一旦抛错 / 拒绝，.then 回调根本不会执行：下拉转圈一直不收起，
 * 还会产生未处理的 Promise 拒绝，编译与运行时都不报任何错。
 * 第 8.31 节（lifecycle-cleanup）只校验方法体里「有没有」stopPullDownRefresh，
 * 这里校验「失败路径上是否仍会执行到」。
 *
 * 判定口径（宁漏不误报，只报能确定的问题）：
 * - 只看 onPullDownRefresh 方法体（wxmlDataset.findHandlerBody）；
 * - 注释 / 字符串 / 模板经 maskSource 掩码，不参与匹配；
 * - stop 在 .finally(...) 回调里 → 一定执行，放行；
 * - stop 在 .then(onFulfilled) 回调里：
 *     · 同一链上此前已有 .catch(cb) 且 cb 里没有 throw 继续上抛 → 放行；
 *     · 或 .then(onFulfilled, onRejected) 的 onRejected 里也调用了 stop → 放行；
 *     · 或链上紧跟着 .catch(cb) / .finally(cb) 且 cb 里调用了 stop → 放行；
 *     · 否则报错（失败时转圈不收起）；
 * - stop 在 .then 的 onRejected（第二参）里：成功路径不停止 → 报错；
 * - stop 在 .catch(cb) 回调里：方法体里别处还有 stop 调用（成功路径会停）→ 放行，
 *   只写 .catch 这一处 → 报错（成功时转圈不收起）；
 * - stop 在嵌套回调（success / fail / complete、setTimeout、普通函数/箭头函数）里：
 *   不判定，跳过；
 * - stop 在方法体顶层（含 if / try 等控制块）：
 *     · 在 finally 块里，或所在 try 的 finally 块里也调用了 stop → 放行；
 *     · 在 try 块里且之前有 await：该 try 的 catch 不重新 throw 且 try 语句之后
 *       还有 stop 调用（成功 / 失败两路都停）→ 放行；否则报错；
 *     · 在 catch 块里：方法体里另有一处 stop（try 内或 try 之后）→ 放行，否则报错；
 *     · 直接在方法体顶层且其前有顶层 await → 报错（await 拒绝后执行不到）；
 *     · 其余同步调用 → 放行。
 */

const tsDataRefs = require('./ts-data-refs')
const wxmlDataset = require('./wxml-dataset')
const { lineAt } = require('./ui-dialog-limits')

function maskSource(source) {
  return tsDataRefs.maskStrings(tsDataRefs.stripComments(source))
}

const STOP_RE = /wx\s*\.\s*stopPullDownRefresh\s*\(/g

function hasStopInRange(body, start, end) {
  const slice = body.slice(Math.max(0, start), Math.min(body.length, end))
  return /wx\s*\.\s*stopPullDownRefresh\s*\(/.test(slice)
}

function skipWs(text, i) {
  while (i < text.length && /\s/.test(text[i])) i++
  return i
}

function skipWsBack(text, i) {
  while (i >= 0 && /\s/.test(text[i])) i--
  return i
}

function crossedNewline(text, from, to) {
  const start = Math.min(from, to) + 1
  const end = Math.max(from, to)
  return text.slice(start, end).indexOf('\n') > -1
}

// 括号配对表：open → close（brackets.open）与 close → open（brackets.close）。
function buildBracketMap(masked) {
  const pair = { '(': ')', '[': ']', '{': '}' }
  const closers = { ')': '(', ']': '[', '}': '{' }
  const forward = {}
  const backward = {}
  const stack = []
  for (let i = 0; i < masked.length; i++) {
    const ch = masked[i]
    if (pair[ch]) {
      stack.push(i)
    } else if (closers[ch]) {
      const top = stack[stack.length - 1]
      if (top !== undefined && masked[top] === closers[ch]) {
        stack.pop()
        forward[top] = i
        backward[i] = top
      }
    }
  }
  return { open: forward, close: backward }
}

// 切分函数调用的顶层参数区间（start 含、end 不含；空参数返回 []）。
function splitArgs(masked, open, close) {
  const args = []
  let depth = 0
  let start = open + 1
  for (let i = open + 1; i < close; i++) {
    const ch = masked[i]
    if (ch === '(' || ch === '[' || ch === '{') {
      depth++
    } else if (ch === ')' || ch === ']' || ch === '}') {
      depth--
    } else if (ch === ',' && depth === 0) {
      args.push({ start, end: i })
      start = i + 1
    }
  }
  const last = masked.slice(start, close)
  if (last.trim() || args.length) {
    args.push({ start, end: close })
  }
  return args
}

// 方法体内的 .then( / .catch( / .finally( 调用及其参数区间。
function findPromiseTokens(body, brackets) {
  const tokens = []
  const re = /\.\s*(then|catch|finally)\s*\(/g
  let match
  while ((match = re.exec(body))) {
    const open = match.index + match[0].length - 1
    const close = brackets.open[open]
    if (close === undefined) {
      continue
    }
    tokens.push({
      kind: match[1],
      dotIndex: match.index,
      open,
      close,
      args: splitArgs(body, open, close)
    })
  }
  return tokens
}

function argIndexOf(idx, token) {
  for (let i = 0; i < token.args.length; i++) {
    if (idx >= token.args[i].start && idx < token.args[i].end) {
      return i
    }
  }
  return -1
}

function rethrows(body, arg) {
  return /\bthrow\b/.test(body.slice(arg.start, arg.end))
}

// 从 .then( / .catch( 的点号处沿链向前找最近的 .catch(cb)。
// 跨行只在链式成员访问（当前 token 以 . 开头）时允许，避免把上一条语句的 catch 误认成链上的。
function findPrecedingCatch(body, brackets, dotIndex) {
  let i = dotIndex - 1
  let allowNewline = true
  while (i >= 0) {
    const before = i
    i = skipWsBack(body, i)
    if (i !== before && !allowNewline && crossedNewline(body, before, i)) {
      break
    }
    if (i < 0) {
      break
    }
    const ch = body[i]
    if (ch === ')') {
      const open = brackets.close[i]
      if (open === undefined) {
        break
      }
      let k = skipWsBack(body, open - 1)
      const end = k + 1
      while (k >= 0 && /[\w$]/.test(body[k])) k--
      const name = body.slice(k + 1, end)
      const beforeName = skipWsBack(body, k)
      if (beforeName >= 0 && body[beforeName] === '.') {
        if (name === 'catch') {
          return {
            dotIndex: beforeName,
            open,
            close: i,
            args: splitArgs(body, open, i)
          }
        }
        // 紧挨着的前一个链节点是 .then / .finally / 普通调用：其回调抛错同样
        // 会让当前 .then 不执行，前面的 .catch 兜不住后面的链节点。
        return null
      }
      break
    }
    if (ch === ']') {
      const open = brackets.close[i]
      if (open === undefined) {
        break
      }
      i = open - 1
      allowNewline = true
      continue
    }
    if (/[\w$]/.test(ch)) {
      while (i >= 0 && /[\w$]/.test(body[i])) i--
      allowNewline = false
      continue
    }
    if (ch === '.' || ch === '?') {
      i--
      allowNewline = true
      continue
    }
    break
  }
  return null
}

// .then(...) 后面紧跟的 .catch(...) / .finally(...)（允许跨行 / 可选链）。
function findFollowingTerminal(body, brackets, position) {
  let i = skipWs(body, position + 1)
  if (body[i] === '?' && body[i + 1] === '.') {
    i++
  }
  if (body[i] !== '.') {
    return null
  }
  i = skipWs(body, i + 1)
  const wordStart = i
  while (i < body.length && /[\w$]/.test(body[i])) i++
  const name = body.slice(wordStart, i)
  if (name !== 'catch' && name !== 'finally') {
    return null
  }
  i = skipWs(body, i)
  if (body[i] !== '(') {
    return null
  }
  const close = brackets.open[i]
  if (close === undefined) {
    return null
  }
  return { kind: name, open: i, close, args: splitArgs(body, i, close) }
}

// 判定 `{` 属于哪种块：finally / try / catch / function / control / block。
function classifyBrace(body, b, brackets) {
  let i = skipWsBack(body, b - 1)
  if (i < 0) {
    return 'block'
  }
  const ch = body[i]
  if (ch === '>') {
    if (body[i - 1] === '=') {
      return 'function'
    }
    return 'block'
  }
  if (ch === ')') {
    const open = brackets.close[i]
    if (open === undefined) {
      return 'block'
    }
    let k = skipWsBack(body, open - 1)
    const end = k + 1
    while (k >= 0 && /[\w$]/.test(body[k])) k--
    const name = body.slice(k + 1, end)
    if (name === 'catch') {
      return 'catch'
    }
    if (name === 'if' || name === 'for' || name === 'while' || name === 'switch' || name === 'with') {
      return 'control'
    }
    if (name === 'function') {
      return 'function'
    }
    if (name === '') {
      return 'block'
    }
    // 方法简写 success() {} / foo() {} 等
    return 'function'
  }
  if (/[\w$]/.test(ch)) {
    const end = i + 1
    while (i >= 0 && /[\w$]/.test(body[i])) i--
    const word = body.slice(i + 1, end)
    if (word === 'try') {
      return 'try'
    }
    if (word === 'finally') {
      return 'finally'
    }
    if (word === 'catch') {
      return 'catch'
    }
    if (word === 'else' || word === 'do') {
      return 'control'
    }
    if (word === 'function') {
      return 'function'
    }
    return 'block'
  }
  return 'block'
}

// stopIdx 所在的花括号祖先栈（不含方法体最外层 `{`）。
function braceAncestors(body, stopIdx) {
  const stack = []
  for (let i = 0; i < stopIdx; i++) {
    if (body[i] === '{') {
      stack.push(i)
    } else if (body[i] === '}') {
      stack.pop()
    }
  }
  return stack.slice(1)
}

function parseTryTail(body, brackets, tryClose) {
  let i = skipWs(body, tryClose + 1)
  let catchBlock = null
  let finallyBlock = null
  if (body.startsWith('catch', i) && !/[\w$]/.test(body[i + 5] || '')) {
    i = skipWs(body, i + 5)
    if (body[i] === '(') {
      const close = brackets.open[i]
      if (close !== undefined) {
        i = skipWs(body, close + 1)
      }
    }
    if (body[i] === '{') {
      const close = brackets.open[i]
      if (close !== undefined) {
        catchBlock = { open: i, close }
        i = skipWs(body, close + 1)
      }
    }
  }
  if (body.startsWith('finally', i) && !/[\w$]/.test(body[i + 7] || '')) {
    i = skipWs(body, i + 7)
    if (body[i] === '{') {
      const close = brackets.open[i]
      if (close !== undefined) {
        finallyBlock = { open: i, close }
        i = skipWs(body, close + 1)
      }
    }
  }
  return { catchBlock, finallyBlock, end: i }
}

// 方法体里不在嵌套函数内部的 await 位置。
function topLevelAwaits(body, brackets, stopIdx) {
  const out = []
  const stack = []
  for (let i = 0; i < stopIdx; i++) {
    const ch = body[i]
    if (ch === '{') {
      stack.push(classifyBrace(body, i, brackets))
      continue
    }
    if (ch === '}') {
      stack.pop()
      continue
    }
    if (
      ch === 'a' &&
      body.startsWith('await', i) &&
      !/[\w$]/.test(body[i - 1] || '') &&
      !/[\w$]/.test(body[i + 5] || '')
    ) {
      if (stack.indexOf('function') === -1) {
        out.push(i)
      }
    }
  }
  return out
}

function problemAt(masked, bodyStart, body, idx, message) {
  const line = lineAt(masked, bodyStart + idx)
  return `onPullDownRefresh 第 ${line} 行${message}`
}

function checkRefreshStop(source) {
  const masked = maskSource(source)
  const body = wxmlDataset.findHandlerBody(masked, 'onPullDownRefresh')
  if (!body) {
    return []
  }
  const bodyStart = Math.max(0, masked.indexOf(body))
  const brackets = buildBracketMap(body)
  const stops = []
  let match
  STOP_RE.lastIndex = 0
  while ((match = STOP_RE.exec(body))) {
    stops.push(match.index)
  }
  if (!stops.length) {
    // 完全没有 stop 由 8.31（lifecycle-cleanup）负责报告
    return []
  }
  const tokens = findPromiseTokens(body, brackets)
  const problems = []

  for (const idx of stops) {
    // 最内层包裹它的 promise 回调 token
    let token = null
    for (const candidate of tokens) {
      if (candidate.open < idx && idx < candidate.close) {
        if (!token || candidate.close - candidate.open < token.close - token.open) {
          token = candidate
        }
      }
    }
    if (token) {
      const argIndex = argIndexOf(idx, token)
      if (token.kind === 'finally') {
        continue
      }
      if (token.kind === 'then') {
        const arg0 = token.args[0]
        const arg1 = token.args[1]
        const arg0Stops = arg0 ? hasStopInRange(body, arg0.start, arg0.end) : false
        const arg1Stops = arg1 ? hasStopInRange(body, arg1.start, arg1.end) : false
        if (argIndex === 0) {
          if (arg1Stops) {
            continue
          }
          const prevCatch = findPrecedingCatch(body, brackets, token.dotIndex)
          if (
            prevCatch &&
            prevCatch.args[0] &&
            !rethrows(body, prevCatch.args[0])
          ) {
            continue
          }
          const next = findFollowingTerminal(body, brackets, token.close)
          if (next && next.args[0] && hasStopInRange(body, next.args[0].start, next.args[0].end)) {
            continue
          }
          problems.push(
            problemAt(
              masked,
              bodyStart,
              body,
              idx,
              '在 .then 回调里调用 wx.stopPullDownRefresh，但之前没有 .catch 兜底，加载失败时转圈不会收起'
            )
          )
          continue
        }
        if (argIndex === 1) {
          if (arg0Stops) {
            continue
          }
          problems.push(
            problemAt(
              masked,
              bodyStart,
              body,
              idx,
              '只在 .then 的失败分支调用 wx.stopPullDownRefresh，加载成功时转圈不会收起'
            )
          )
          continue
        }
        continue
      }
      if (token.kind === 'catch') {
        if (stops.length >= 2) {
          // 成功路径另有一处 stop（如 .then(stop).catch(stop)）
          continue
        }
        problems.push(
          problemAt(
            masked,
            bodyStart,
            body,
            idx,
            '只在 .catch 回调里调用 wx.stopPullDownRefresh，加载成功时转圈不会收起'
          )
        )
        continue
      }
      continue
    }

    // 不在 promise 回调里的 stop
    const ancestors = braceAncestors(body, idx)
    const kinds = ancestors.map(b => classifyBrace(body, b, brackets))
    if (kinds.indexOf('function') > -1) {
      // success / fail / complete / setTimeout 等嵌套回调，不判定
      continue
    }
    if (kinds.indexOf('finally') > -1) {
      continue
    }
    // 最内层 try 祖先
    let tryIndex = -1
    for (let k = kinds.length - 1; k >= 0; k--) {
      if (kinds[k] === 'try') {
        tryIndex = k
        break
      }
    }
    if (tryIndex > -1) {
      const tryOpen = ancestors[tryIndex]
      const tryClose = brackets.open[tryOpen]
      if (tryClose === undefined) {
        continue
      }
      const tail = parseTryTail(body, brackets, tryClose)
      if (
        tail.finallyBlock &&
        hasStopInRange(body, tail.finallyBlock.open + 1, tail.finallyBlock.close)
      ) {
        continue
      }
      const inCatch = kinds.lastIndexOf('catch') > tryIndex
      if (inCatch) {
        const tryStops = hasStopInRange(body, tryOpen + 1, tryClose)
        const afterStops = hasStopInRange(body, tail.end, body.length)
        if (tryStops || afterStops) {
          continue
        }
        problems.push(
          problemAt(
            masked,
            bodyStart,
            body,
            idx,
            '只在 catch 分支调用 wx.stopPullDownRefresh，加载成功时转圈不会收起'
          )
        )
        continue
      }
      // stop 在 try 块里
      const awaits = topLevelAwaits(body, brackets, idx)
      const awaitInTry = awaits.some(pos => pos > tryOpen && pos < idx)
      if (!awaitInTry) {
        continue
      }
      if (tail.catchBlock) {
        const catchText = body.slice(tail.catchBlock.open + 1, tail.catchBlock.close)
        const catchRethrows = /\bthrow\b/.test(catchText)
        const afterStops = hasStopInRange(body, tail.end, body.length)
        if (!catchRethrows && afterStops) {
          continue
        }
      }
      problems.push(
        problemAt(
          masked,
          bodyStart,
          body,
          idx,
          '在 try 里 await 之后调用 wx.stopPullDownRefresh，缺少 finally / catch 兜底，await 抛错时转圈不会收起'
        )
      )
      continue
    }
    // 直接位于方法体顶层（或 if / 普通块）的 stop
    if (kinds.lastIndexOf('catch') > -1) {
      if (stops.length >= 2) {
        continue
      }
      problems.push(
        problemAt(
          masked,
          bodyStart,
          body,
          idx,
          '只在 catch 分支调用 wx.stopPullDownRefresh，加载成功时转圈不会收起'
        )
      )
      continue
    }
    if (kinds.indexOf('try') > -1) {
      // 理论上已被上面 tryIndex 分支处理
      continue
    }
    const awaits = topLevelAwaits(body, brackets, idx)
    if (awaits.length) {
      problems.push(
        problemAt(
          masked,
          bodyStart,
          body,
          idx,
          '在 await 之后调用 wx.stopPullDownRefresh，await 抛错时执行不到，转圈不会收起'
        )
      )
    }
  }
  return problems
}

function countPullDownRefreshHandlers(source) {
  const masked = maskSource(source)
  return wxmlDataset.findHandlerBody(masked, 'onPullDownRefresh') ? 1 : 0
}

module.exports = {
  checkRefreshStop,
  countPullDownRefreshHandlers
}
