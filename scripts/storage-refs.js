/**
 * 本地存储键静态一致性校验纯函数（供 scripts/check-project.js 与单测共用）：
 * - 存储调用 wx.getStorageSync / setStorageSync / removeStorageSync（以及异步版
 *   wx.getStorage / setStorage / removeStorage 对象参数里的 key）的键必须静态可确定：
 *   字符串字面量、同文件 const/let/var 字符串常量、或外层命名函数的参数（参数沿同文件
 *   调用点回溯解析，支持参数透传给另一个函数的同款参数）。动态拼接、模板插值、
 *   无法解析的标识符报错——键拼错时小程序不报任何错，只是静默读不到数据/写到别处。
 * - 键名约定：统一 kfl_ 小写+下划线前缀（历史遗留键在 LEGACY_STORAGE_KEYS 豁免）。
 * - 跨文件一致性：被读取但全项目从未写入（疑似拼错键名）、被写入但从未读取
 *   （死写入或键名拼错）、同一个键字面量被绑定到不同常量名（复制粘贴改漏）、
 *   *_KEY 常量在同文件被定义成不同值或定义后从未用于任何存储调用。
 */

const tsDataRefs = require('./ts-data-refs')
const { stripComments, maskStrings } = tsDataRefs

const SYNC_METHODS = {
  getStorageSync: 'read',
  setStorageSync: 'write',
  removeStorageSync: 'remove'
}
const ASYNC_METHODS = {
  getStorage: 'read',
  setStorage: 'write',
  removeStorage: 'remove'
}

// 历史遗留键：接入校验前已在线上使用的非 kfl_ 前缀键，改名会丢用户已保存的偏好
const LEGACY_STORAGE_KEYS = new Set(['templateCategoryFilter'])

const KEY_NAME_RE = /^kfl_[a-z0-9]+(?:_[a-z0-9]+)*$/
const KEY_CONST_NAME_RE = /_KEY$/
const IDENT_RE = /^[A-Za-z_$][\w$]*$/

function lineAt(text, pos) {
  let line = 1
  const limit = Math.min(pos, text.length)
  for (let i = 0; i < limit; i++) {
    if (text.charCodeAt(i) === 10) {
      line++
    }
  }
  return line
}

function skipSpace(text, i) {
  while (i < text.length && /\s/.test(text[i])) {
    i++
  }
  return i
}

function findMatching(text, openIdx, openCh, closeCh) {
  let depth = 0
  for (let i = openIdx; i < text.length; i++) {
    const ch = text[i]
    if (ch === openCh) {
      depth++
    } else if (ch === closeCh) {
      depth--
      if (depth === 0) {
        return i
      }
    }
  }
  return -1
}

// 从 openParen 起按嵌套深度切分顶层逗号参数段，返回 { start, end } 数组（不含括号）
function splitTopLevel(text, start, end) {
  const parts = []
  let depth = 0
  let segStart = start
  for (let i = start; i < end; i++) {
    const ch = text[i]
    if (ch === '(' || ch === '[' || ch === '{') {
      depth++
    } else if (ch === ')' || ch === ']' || ch === '}') {
      depth--
    } else if (ch === ',' && depth === 0) {
      parts.push({ start: segStart, end: i })
      segStart = i + 1
    }
  }
  parts.push({ start: segStart, end })
  return parts
}

// 解析 stripped（未掩码）中 quotePos 处的字符串/模板字面量，返回值、结束位置与是否含插值
function parseStringLiteral(stripped, quotePos) {
  const quote = stripped[quotePos]
  if (quote !== "'" && quote !== '"' && quote !== '`') {
    return null
  }
  let i = quotePos + 1
  let value = ''
  let dynamic = false
  const escapes = {
    n: '\n',
    t: '\t',
    r: '\r',
    '0': '\0',
    '\\': '\\',
    "'": "'",
    '"': '"',
    '`': '`'
  }
  while (i < stripped.length) {
    const ch = stripped[i]
    if (ch === '\\') {
      if (i + 1 >= stripped.length) {
        return null
      }
      const esc = stripped[i + 1]
      value += Object.prototype.hasOwnProperty.call(escapes, esc) ? escapes[esc] : esc
      i += 2
      continue
    }
    if (quote === '`' && ch === '$' && stripped[i + 1] === '{') {
      dynamic = true
    }
    if (ch === quote) {
      return { value, end: i + 1, dynamic }
    }
    value += ch
    i++
  }
  return null
}

// 同文件 const/let/var 标识符 = 字符串字面量（支持 `: string` 类型标注）
function extractKeyConstantsFrom(stripped, masked) {
  const result = []
  const re =
    /(^|[^\w$.])(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::\s*string\s*)?=\s*(['"`])/g
  let match
  while ((match = re.exec(masked))) {
    const quotePos = match.index + match[0].length - 1
    const lit = parseStringLiteral(stripped, quotePos)
    if (!lit || lit.dynamic) {
      continue
    }
    // 掩码后引号之间必须只剩空白（排除跨字面量的表达式）
    const inner = masked.slice(quotePos + 1, lit.end - 1)
    if (inner.trim() !== '') {
      continue
    }
    // 字面量后面紧跟二元运算符/成员访问说明不是单纯的字符串常量（如 'kfl_' + id）
    const after = skipSpace(masked, lit.end)
    if (/^[+.\-*\/%&|=<>?:[(]$/.test(masked[after] || '')) {
      continue
    }
    result.push({
      name: match[2],
      value: lit.value,
      line: lineAt(masked, match.index + match[1].length)
    })
  }
  return result
}

// 对外入口：传入原始 TS 源码，返回纯字符串常量列表 [{ name, value, line }]
function extractStorageKeyConstants(source) {
  const stripped = stripComments(source)
  return extractKeyConstantsFrom(stripped, maskStrings(stripped))
}

function parseParamNames(segment) {
  const names = []
  for (const part of splitTopLevel(segment, 0, segment.length)) {
    const text = segment.slice(part.start, part.end).trim()
    if (!text) {
      continue
    }
    const m = text.match(/^(?:\.\.\.)?([A-Za-z_$][\w$]*)/)
    names.push(m && !text.startsWith('{') && !text.startsWith('[') ? m[1] : '')
  }
  return names
}

// 从函数参数右括号之后定位函数体 `{`；跳过返回类型标注（含 `{ ... }` 对象类型字面量）
function findBodyOpen(text, from) {
  let i = skipSpace(text, from)
  if (text[i] === '{') {
    return i
  }
  if (text[i] !== ':') {
    return -1
  }
  let angle = 0
  let paren = 0
  let bracket = 0
  while (i < text.length) {
    const ch = text[i]
    if (ch === '<') {
      angle++
    } else if (ch === '>') {
      angle = Math.max(0, angle - 1)
    } else if (ch === '(') {
      paren++
    } else if (ch === ')') {
      paren--
    } else if (ch === '[') {
      bracket++
    } else if (ch === ']') {
      bracket--
    } else if (ch === '{' && angle === 0 && paren === 0 && bracket === 0) {
      const close = findMatching(text, i, '{', '}')
      if (close < 0) {
        return -1
      }
      const after = skipSpace(text, close + 1)
      if (text[after] === '{' || text[after] === '|' || text[after] === '&') {
        i = close + 1
        continue
      }
      return i
    }
    i++
  }
  return -1
}

// 同文件命名函数（function 声明与 const NAME = (...) => 箭头）及其参数与函数体范围
function extractNamedFunctions(stripped, masked) {
  const fns = []
  const declRe = /\bfunction\s+([A-Za-z_$][\w$]*)\s*(?:<[^>()\n]*>)?\s*\(/g
  let match
  while ((match = declRe.exec(masked))) {
    const openParen = match.index + match[0].length - 1
    const closeParen = findMatching(masked, openParen, '(', ')')
    if (closeParen < 0) {
      continue
    }
    const bodyOpen = findBodyOpen(masked, closeParen + 1)
    if (bodyOpen < 0) {
      continue
    }
    const bodyClose = findMatching(masked, bodyOpen, '{', '}')
    if (bodyClose < 0) {
      continue
    }
    fns.push({
      name: match[1],
      params: parseParamNames(masked.slice(openParen + 1, closeParen)),
      openParen,
      bodyStart: bodyOpen,
      bodyEnd: bodyClose,
      line: lineAt(masked, match.index)
    })
  }
  const arrowRe =
    /(^|[^\w$.])(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::[^=;\n]+)?=\s*(?:async\s*)?\(/g
  while ((match = arrowRe.exec(masked))) {
    const openParen = match.index + match[0].length - 1
    const closeParen = findMatching(masked, openParen, '(', ')')
    if (closeParen < 0) {
      continue
    }
    let after = skipSpace(masked, closeParen + 1)
    if (masked[after] === ':') {
      // 返回类型标注：找到 => 为止
      const arrowIdx = masked.indexOf('=>', after)
      if (arrowIdx < 0) {
        continue
      }
      after = skipSpace(masked, arrowIdx)
    }
    if (masked.slice(after, after + 2) !== '=>') {
      continue
    }
    const bodyFrom = skipSpace(masked, after + 2)
    let bodyStart
    let bodyEnd
    if (masked[bodyFrom] === '{') {
      bodyStart = bodyFrom
      bodyEnd = findMatching(masked, bodyStart, '{', '}')
    } else {
      bodyStart = bodyFrom
      bodyEnd = masked.indexOf(';', bodyStart)
      if (bodyEnd < 0) {
        bodyEnd = masked.length
      }
    }
    if (bodyEnd < 0) {
      continue
    }
    fns.push({
      name: match[2],
      params: parseParamNames(masked.slice(openParen + 1, closeParen)),
      openParen,
      bodyStart,
      bodyEnd,
      line: lineAt(masked, match.index + match[1].length)
    })
  }
  return fns
}

function findEnclosingFunction(fns, pos) {
  let best = null
  for (const fn of fns) {
    if (pos > fn.bodyStart && pos < fn.bodyEnd) {
      if (!best || fn.bodyStart > best.bodyStart) {
        best = fn
      }
    }
  }
  return best
}

// 扫描全部存储调用，记录方法、参数段位置（key 表达式在 [argStart, argEnd)）
function scanStorageCalls(masked) {
  const calls = []
  const re =
    /\bwx\s*\.\s*(getStorageSync|setStorageSync|removeStorageSync|getStorage|setStorage|removeStorage)\s*\(/g
  let match
  while ((match = re.exec(masked))) {
    const method = match[1]
    const isAsync = Object.prototype.hasOwnProperty.call(ASYNC_METHODS, method)
    const kind = isAsync ? ASYNC_METHODS[method] : SYNC_METHODS[method]
    const openParen = match.index + match[0].length - 1
    const closeParen = findMatching(masked, openParen, '(', ')')
    if (closeParen < 0) {
      continue
    }
    const parts = splitTopLevel(masked, openParen + 1, closeParen)
    const first = parts[0]
    if (!first) {
      continue
    }
    let argStart = first.start
    let argEnd = first.end
    if (isAsync) {
      // 对象参数：找顶层 key: 属性
      let found = false
      const objText = masked.slice(first.start, first.end)
      const objOpen = objText.indexOf('{')
      if (objOpen >= 0) {
        const absOpen = first.start + objOpen
        const objClose = findMatching(masked, absOpen, '{', '}')
        if (objClose > absOpen) {
          for (const prop of splitTopLevel(masked, absOpen + 1, objClose)) {
            const propText = masked.slice(prop.start, prop.end)
            const m = propText.match(/^\s*(?:key|'key'|"key")\s*:/)
            if (m) {
              argStart = prop.start + m[0].length
              argEnd = prop.end
              found = true
              break
            }
          }
        }
      }
      if (!found) {
        calls.push({
          method,
          kind,
          openParen,
          argStart: -1,
          argEnd: -1,
          line: lineAt(masked, match.index)
        })
        continue
      }
    }
    calls.push({
      method,
      kind,
      openParen,
      argStart,
      argEnd,
      line: lineAt(masked, match.index)
    })
  }
  return calls
}

/**
 * 分析单个文件里的本地存储键使用。
 * 返回 { constants, usages, problems }：
 * - constants: [{ name, value, line, isKeyConst, used }]
 * - usages: [{ method, kind, key, line, source }]（source: literal | const | param）
 * - problems: string[]
 */
function analyzeStorageSource(source) {
  const stripped = stripComments(source)
  const masked = maskStrings(stripped)
  const problems = []
  const usages = []
  const constants = extractKeyConstantsFrom(stripped, masked)
  const fns = extractNamedFunctions(stripped, masked)

  // 同名常量映射；KEY 结尾的常量出现多个不同值时直接报错
  const constValues = new Map()
  const keyNameConflicts = new Set()
  for (const c of constants) {
    if (!constValues.has(c.name)) {
      constValues.set(c.name, [])
    }
    const list = constValues.get(c.name)
    if (!list.some(item => item.value === c.value)) {
      list.push(c)
    }
  }
  const constMap = new Map()
  for (const [name, list] of constValues) {
    if (KEY_CONST_NAME_RE.test(name) && list.length > 1) {
      keyNameConflicts.add(name)
      problems.push(
        `键常量 ${name} 在同一文件被定义为不同的值：「${list[0].value}」与「${list[1].value}」（第 ${list[0].line}/${list[1].line} 行）`
      )
      continue
    }
    if (list.length === 1) {
      constMap.set(name, list[0].value)
    }
  }

  const usedConstNames = new Set()

  // 沿参数回溯调用点时用 state 防环：同一条解析分支里同一函数同一参数只展开一次
  function resolveParamKey(fn, paramIndex, state) {
    const stateKey = `${fn.name}#${paramIndex}#${fn.openParen}`
    if (state.has(stateKey)) {
      return []
    }
    state.add(stateKey)
    const paramName = fn.params[paramIndex] || `#${paramIndex + 1}`
    const keys = []
    const callRe = new RegExp(`\\b${fn.name}\\s*\\(`, 'g')
    let found = false
    let match
    while ((match = callRe.exec(masked))) {
      const openParen = match.index + match[0].length - 1
      if (openParen === fn.openParen) {
        continue
      }
      // 跳过函数声明本身（function NAME(）
      const before = masked.slice(Math.max(0, match.index - 16), match.index)
      if (/function\s+$/.test(before)) {
        continue
      }
      const closeParen = findMatching(masked, openParen, '(', ')')
      if (closeParen < 0) {
        continue
      }
      found = true
      const parts = splitTopLevel(masked, openParen + 1, closeParen)
      const arg = parts[paramIndex]
      const callLine = lineAt(masked, match.index)
      if (!arg) {
        problems.push(
          `第 ${callLine} 行调用 ${fn.name}(...) 缺少第 ${paramIndex + 1} 个参数（存储键），无法确定传入的键`
        )
        continue
      }
      const outcome = resolveExpression(arg.start, arg.end, state)
      if (outcome.keys.length === 0) {
        problems.push(
          `第 ${callLine} 行调用 ${fn.name}(...) 传入的存储键参数无法静态确定`
        )
      }
      for (const item of outcome.keys) {
        keys.push({ key: item.key, source: 'param' })
      }
    }
    if (!found) {
      problems.push(
        `函数 ${fn.name} 第 ${paramIndex + 1} 个参数「${paramName}」用作存储键，但同文件找不到调用点，无法确定传入的键`
      )
    }
    return keys
  }

  function resolveExpression(start, end, state) {
    const seg = masked.slice(start, end)
    const lead = seg.length - seg.trimStart().length
    const text = seg.trim()
    const absStart = start + lead
    const line = lineAt(masked, absStart)
    const empty = { keys: [], dynamic: false }
    if (!text) {
      problems.push(`第 ${line} 行存储调用的键参数为空`)
      return empty
    }
    const first = text[0]
    const display = stripped.slice(absStart, absStart + text.length).replace(/\s+/g, ' ')
    if (first === "'" || first === '"' || first === '`') {
      const lit = parseStringLiteral(stripped, absStart)
      const innerMasked = lit ? masked.slice(absStart + 1, lit.end - 1) : ''
      const isDynamic = !lit || lit.dynamic || innerMasked.includes('${')
      if (isDynamic || text.length !== (lit ? lit.end - absStart : -1)) {
        problems.push(
          `第 ${line} 行存储键不是静态字符串（${display}），动态拼接的键会读写到意外槽位或静默失效`
        )
        return empty
      }
      if (!lit.value) {
        problems.push(`第 ${line} 行存储键为空字符串`)
        return empty
      }
      return { keys: [{ key: lit.value, source: 'literal' }], dynamic: false }
    }
    if (IDENT_RE.test(text)) {
      if (constMap.has(text)) {
        usedConstNames.add(text)
        return { keys: [{ key: constMap.get(text), source: 'const' }], dynamic: false }
      }
      const fn = findEnclosingFunction(fns, absStart)
      if (fn) {
        const idx = fn.params.indexOf(text)
        if (idx >= 0) {
          return { keys: resolveParamKey(fn, idx, state), dynamic: false }
        }
      }
      problems.push(
        `第 ${line} 行存储键标识符「${text}」既不是同文件字符串常量，也不是所在函数的参数`
      )
      return empty
    }
    problems.push(
      `第 ${line} 行存储键不是静态字符串（${display}），动态拼接的键会读写到意外槽位或静默失效`
    )
    return empty
  }

  for (const call of scanStorageCalls(masked)) {
    if (call.argStart < 0) {
      problems.push(
        `第 ${call.line} 行 ${call.method} 的参数里找不到 key 字段，无法校验存储键`
      )
      continue
    }
    const outcome = resolveExpression(call.argStart, call.argEnd, new Set())
    if (outcome.keys.length === 0) {
      continue
    }
    const seenKeys = new Set()
    for (const item of outcome.keys) {
      if (seenKeys.has(item.key)) {
        continue
      }
      seenKeys.add(item.key)
      if (!LEGACY_STORAGE_KEYS.has(item.key) && !KEY_NAME_RE.test(item.key)) {
        problems.push(
          `第 ${call.line} 行存储键「${item.key}」不符合 kfl_ 前缀小写下划线命名约定（如 kfl_xxx_v1）`
        )
        continue
      }
      usages.push({
        method: call.method,
        kind: call.kind,
        key: item.key,
        line: call.line,
        source: item.source
      })
    }
  }

  for (const c of constants) {
    c.isKeyConst = KEY_CONST_NAME_RE.test(c.name) && !keyNameConflicts.has(c.name)
    c.used = usedConstNames.has(c.name)
    if (c.isKeyConst && !c.used && c.value && !LEGACY_STORAGE_KEYS.has(c.value)) {
      problems.push(
        `键常量 ${c.name}（第 ${c.line} 行 =「${c.value}」）定义后从未用于任何存储读写，是死常量或键名拼错`
      )
    }
  }

  return { constants, usages, problems }
}

/**
 * 跨文件一致性校验。entries: [{ rel, source }] 或 [{ rel, analysis }]。
 * 返回 { problems, stats: { keys, reads, writes, removes } }。
 */
function checkStorageRepoConsistency(entries) {
  const problems = []
  const keyInfo = new Map()
  const keyConstNames = new Map()
  let reads = 0
  let writes = 0
  let removes = 0

  function ensure(key) {
    if (!keyInfo.has(key)) {
      keyInfo.set(key, { reads: [], writes: [], removes: [] })
    }
    return keyInfo.get(key)
  }

  for (const entry of entries) {
    const rel = entry.rel || ''
    const analysis = entry.analysis || analyzeStorageSource(entry.source || '')
    for (const usage of analysis.usages) {
      const info = ensure(usage.key)
      const loc = { rel, line: usage.line, method: usage.method }
      if (usage.kind === 'read') {
        info.reads.push(loc)
        reads++
      } else if (usage.kind === 'write') {
        info.writes.push(loc)
        writes++
      } else {
        info.removes.push(loc)
        removes++
      }
    }
    for (const c of analysis.constants) {
      if (!c.isKeyConst || !c.used) {
        continue
      }
      if (c.value && LEGACY_STORAGE_KEYS.has(c.value)) {
        continue
      }
      if (!KEY_NAME_RE.test(c.value)) {
        continue
      }
      if (!keyConstNames.has(c.value)) {
        keyConstNames.set(c.value, new Map())
      }
      const names = keyConstNames.get(c.value)
      if (!names.has(c.name)) {
        names.set(c.name, { rel, line: c.line })
      }
    }
  }

  for (const [key, info] of keyInfo) {
    if (info.reads.length && !info.writes.length) {
      const loc = info.reads[0]
      problems.push(
        `${loc.rel}:${loc.line} 读取了存储键「${key}」，但全项目从未写入（疑似拼错键名）`
      )
    }
    if (info.writes.length && !info.reads.length) {
      const loc = info.writes[0]
      problems.push(
        `${loc.rel}:${loc.line} 写入了存储键「${key}」，但全项目从未读取（死写入或键名拼错）`
      )
    }
  }

  for (const [key, names] of keyConstNames) {
    if (names.size > 1) {
      const list = [...names.entries()]
        .map(([name, loc]) => `${name}（${loc.rel}:${loc.line}）`)
        .join('、')
      problems.push(`存储键「${key}」被不同常量名重复定义：${list}`)
    }
  }

  return {
    problems,
    stats: {
      keys: keyInfo.size,
      reads,
      writes,
      removes
    }
  }
}

module.exports = {
  LEGACY_STORAGE_KEYS,
  analyzeStorageSource,
  checkStorageRepoConsistency,
  extractStorageKeyConstants
}
