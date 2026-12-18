/**
 * 云函数处理函数返回字段与客户端 callApi<T> 期望字段反向一致性校验纯函数
 * （供 scripts/check-project.js 与单测共用）：
 * cloud-payload.js（8.23 节）只校验请求方向「客户端传的 payload 字段 ↔ 服务端处理
 * 函数读取的字段」；本节校验响应方向「服务端处理函数 return 的对象字段 ↔ 客户端
 * callApi<T> 泛型里声明的字段」。云函数是纯 JS，没有类型检查：处理函数改名/删掉一个
 * 返回字段，或客户端 types.ts / 内联泛型里字段名拼错，运行时客户端读到的都是静默
 * undefined（金额、数量变成 NaN/空白，页面不报错）。
 *
 * - 服务端：解析 index.js 顶层处理函数自身的 return 语句（if/try/for 块里的 return
 *   照常算；嵌套箭头函数/回调/方法体内的 return 不算），只接受对象字面量；
 *   return null / return undefined 视作合法空值不参与字段集合；出现其它形态
 *   （return 变量、函数调用如 withId(...)、数组、展开/计算属性键）即视为 open 跳过该
 *   action；没有任何对象字面量 return 的（返回数组/原始值）也跳过。
 * - 客户端：解析 api.ts 里每个 callApi<T>('action', ...) 调用点，T 支持内联对象类型
 *   字面量、types.ts 里的 interface（含 extends）/ type 别名、交叉类型与 `| null`；
 *   数组类型（T[] / Array<T>）、泛型、Partial/Record 等解析不了的记为跳过。
 * - 校验：客户端期望类型里的必填字段必须在服务端 return 的对象字面量字段集合里出现
 *   过（可选字段 `x?:` 缺失不算错）；服务端返回了客户端类型里完全没声明的字段由
 *   ALLOW_EXTRA_SERVER_KEYS 白名单豁免（或视为类型过期一并报错，默认报错）。
 */

const cloudPayload = require('./cloud-payload')

const ALLOW_EXTRA_SERVER_KEYS = []

const NULLISH = ['null', 'undefined', 'void']

function lineOf(text, index) {
  let line = 1
  for (let i = 0; i < index && i < text.length; i++) {
    if (text[i] === '\n') {
      line++
    }
  }
  return line
}

function skipSpaces(code, i) {
  let j = i
  while (j < code.length && /\s/.test(code[j])) {
    j++
  }
  return j
}

function prevNonSpace(code, i) {
  let j = i
  while (j >= 0 && /\s/.test(code[j])) {
    j--
  }
  return j
}

function findMatching(code, openIdx, openCh, closeCh) {
  let depth = 0
  for (let i = openIdx; i < code.length; i++) {
    const ch = code[i]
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

// 在 code（与 raw 等长、字符串/注释已抹空）里按顶层分隔符切分 [start, end)。
function splitTopLevel(code, start, end, separators) {
  const seps = separators || [',']
  const spans = []
  let depth = 0
  let segStart = start
  for (let i = start; i < end; i++) {
    const ch = code[i]
    if (ch === '=' && code[i + 1] === '>') {
      i++
      continue
    }
    if (ch === '(' || ch === '[' || ch === '{' || ch === '<') {
      depth++
    } else if (ch === ')' || ch === ']' || ch === '}' || ch === '>') {
      depth--
    } else if (depth === 0 && seps.indexOf(ch) > -1) {
      spans.push({ start: segStart, end: i })
      segStart = i + 1
    }
  }
  spans.push({ start: segStart, end })
  return spans
}

function trimRange(code, start, end) {
  let s = start
  let e = end
  while (s < e && /\s/.test(code[s])) {
    s++
  }
  while (e > s && /\s/.test(code[e - 1])) {
    e--
  }
  return { start: s, end: e }
}

// ---------------- 客户端 callApi<T> 调用点 ----------------

// 从 '<' 起找配对的 '>'（跳过 => 与嵌套泛型）。
function findMatchingAngle(code, openIdx) {
  let depth = 0
  for (let i = openIdx; i < code.length; i++) {
    const ch = code[i]
    if (ch === '=' && code[i + 1] === '>') {
      i++
      continue
    }
    if (ch === '<') {
      depth++
    } else if (ch === '>') {
      depth--
      if (depth === 0) {
        return i
      }
    }
  }
  return -1
}

function extractClientResponseCalls(apiSource) {
  const raw = String(apiSource || '')
  const code = cloudPayload.scanCode(raw)
  const calls = []
  const re = /(?<![.\w$])callApi\s*</g
  code.replace(re, (m, offset) => {
    const before = code.slice(0, offset)
    if (/function\s+$/.test(before)) {
      return m
    }
    const angleOpen = offset + m.length - 1
    const angleClose = findMatchingAngle(code, angleOpen)
    if (angleClose < 0) {
      return m
    }
    const typeText = raw.slice(angleOpen + 1, angleClose).trim()
    const afterAngle = skipSpaces(code, angleClose + 1)
    if (code[afterAngle] !== '(') {
      return m
    }
    const argStart = skipSpaces(code, afterAngle + 1)
    const q = raw[argStart]
    if (q !== "'" && q !== '"') {
      return m
    }
    const endQ = raw.indexOf(q, argStart + 1)
    if (endQ < 0) {
      return m
    }
    const action = raw.slice(argStart + 1, endQ)
    if (!/^[A-Za-z_$][\w$]*$/.test(action)) {
      return m
    }
    calls.push({
      action,
      typeText,
      line: lineOf(raw, offset)
    })
    return m
  })
  return calls
}

// ---------------- 期望类型字段解析（含可选性） ----------------

function parseObjectTypeFields(code, raw, openIdx, closeIdx) {
  const fields = []
  let i = openIdx + 1
  while (i < closeIdx) {
    while (i < closeIdx && /[\s;,]/.test(code[i])) {
      i++
    }
    if (i >= closeIdx) {
      break
    }
    if (code[i] === '[') {
      return null
    }
    if (code.slice(i, i + 3) === '...') {
      return null
    }
    const ro = /^readonly\s+/.exec(code.slice(i, i + 20))
    if (ro) {
      i += ro[0].length
    }
    let name
    if (code[i] === "'" || code[i] === '"') {
      const q = code[i]
      const endQ = code.indexOf(q, i + 1)
      if (endQ < 0 || endQ >= closeIdx) {
        return null
      }
      name = raw.slice(i + 1, endQ)
      i = endQ + 1
    } else if (/[A-Za-z_$]/.test(code[i])) {
      const m = /^[A-Za-z_$][\w$]*/.exec(code.slice(i, closeIdx))
      name = m[0]
      i += name.length
    } else {
      return null
    }
    i = skipSpaces(code, i)
    let optional = false
    if (code[i] === '?') {
      optional = true
      i = skipSpaces(code, i + 1)
    }
    if (code[i] === ':') {
      i = skipTypeExpr(code, i + 1, closeIdx)
    } else if (code[i] === '(') {
      const cp = findMatching(code, i, '(', ')')
      if (cp < 0 || cp > closeIdx) {
        return null
      }
      i = skipSpaces(code, cp + 1)
      if (code[i] === ':') {
        i = skipTypeExpr(code, i + 1, closeIdx)
      }
    } else {
      return null
    }
    fields.push({ name, optional })
  }
  return fields
}

// 跳过类型注解表达式，返回下一个顶层分隔符（; , 或换行且下一行不是续行 | & 等）位置。
function skipTypeExpr(code, i, limit) {
  let depth = 0
  while (i < limit) {
    const ch = code[i]
    if (ch === '=' && code[i + 1] === '>') {
      i += 2
      continue
    }
    if (ch === '(' || ch === '[' || ch === '{' || ch === '<') {
      depth++
      i++
      continue
    }
    if (ch === ')' || ch === ']' || ch === '}' || ch === '>') {
      if (depth === 0) {
        return i
      }
      depth--
      i++
      continue
    }
    if (depth === 0) {
      if (ch === ';' || ch === ',') {
        return i
      }
      if (ch === '\n') {
        const prevIdx = prevNonSpace(code, i - 1)
        const prev = prevIdx >= 0 ? code[prevIdx] : ''
        const j = skipSpaces(code, i + 1)
        if (j >= limit) {
          return j
        }
        const nxt = code[j]
        if ('|&.?:)]}>,='.indexOf(nxt) > -1) {
          i = j
          continue
        }
        if (prev && '|&.<,(:[?'.indexOf(prev) > -1) {
          i = j
          continue
        }
        return i
      }
    }
    i++
  }
  return i
}

function mergeFields(a, b) {
  const map = new Map()
  a.forEach((f) => map.set(f.name, { name: f.name, optional: f.optional }))
  b.forEach((f) => {
    if (map.has(f.name)) {
      const prev = map.get(f.name)
      map.set(f.name, {
        name: f.name,
        optional: prev.optional && f.optional
      })
    } else {
      map.set(f.name, { name: f.name, optional: f.optional })
    }
  })
  return Array.from(map.values())
}

function resolveNamedFields(name, ctx, seen) {
  if (seen.has(name)) {
    return null
  }
  const def = ctx.defs[name]
  if (!def || def.generic) {
    return null
  }
  const nextSeen = new Set(seen)
  nextSeen.add(name)
  if (def.kind === 'interface') {
    let fields = parseObjectTypeFields(ctx.code, ctx.raw, def.open, def.close)
    if (!fields) {
      return null
    }
    for (const parent of def.parents) {
      const parentFields = resolveNamedFields(parent, ctx, nextSeen)
      if (!parentFields) {
        return null
      }
      fields = mergeFields(fields, parentFields)
    }
    return fields
  }
  if (def.kind === 'type') {
    return fieldsFromTypeText(
      ctx.raw.slice(def.exprStart, def.exprEnd),
      ctx,
      nextSeen
    )
  }
  return null
}

function isNullishPart(part) {
  const trimmed = String(part || '').trim()
  return NULLISH.indexOf(trimmed) > -1
}

// 解析类型文本为 [{ name, optional }]；数组/泛型/字面量类型等无法静态确定的结构返回 null。
function fieldsFromTypeText(text, ctx, seen) {
  const t = String(text || '')
  const code = cloudPayload.scanCode(t)
  const outer = trimRange(code, 0, code.length)
  if (outer.start >= outer.end) {
    return null
  }
  const unionSpans = splitTopLevel(code, outer.start, outer.end, ['|'])
  if (unionSpans.length > 1) {
    const nonNull = unionSpans.filter(
      (sp) => !isNullishPart(t.slice(sp.start, sp.end))
    )
    if (nonNull.length !== 1) {
      return null
    }
    return fieldsFromTypeText(
      t.slice(nonNull[0].start, nonNull[0].end),
      ctx,
      seen
    )
  }
  const interSpans = splitTopLevel(code, outer.start, outer.end, ['&'])
  if (interSpans.length > 1) {
    let fields = []
    for (const sp of interSpans) {
      const sub = fieldsFromTypeText(
        t.slice(sp.start, sp.end),
        ctx,
        seen
      )
      if (!sub) {
        return null
      }
      fields = mergeFields(fields, sub)
    }
    return fields
  }
  const s = outer.start
  const e = outer.end
  if (code[s] === '{') {
    const close = findMatching(code, s, '{', '}')
    if (close !== e - 1) {
      return null
    }
    return parseObjectTypeFields(code, t, s, close)
  }
  const slice = code.slice(s, e)
  const idm = /^[A-Za-z_$][\w$]*$/.exec(slice)
  if (idm) {
    return resolveNamedFields(idm[0], ctx, seen)
  }
  return null
}

// ---------------- 服务端处理函数 return 形态 ----------------

function classifyBrace(code, braceIdx, stack) {
  const prev = prevNonSpace(code, braceIdx - 1)
  if (prev < 0) {
    return 'block'
  }
  const p = code[prev]
  if (p === '>' && code[prev - 1] === '=') {
    return 'fn'
  }
  if (p === '$') {
    return 'tpl'
  }
  if (p === ')') {
    // 找配对的 '('，看它前面的关键字
    let depth = 0
    let k = prev
    for (; k >= 0; k--) {
      if (code[k] === ')') {
        depth++
      } else if (code[k] === '(') {
        depth--
        if (depth === 0) {
          break
        }
      }
    }
    const kwEnd = prevNonSpace(code, k - 1)
    const kw = /([A-Za-z_$][\w$]*)$/.exec(code.slice(0, kwEnd + 1))
    if (
      kw &&
      ['if', 'for', 'while', 'switch', 'catch', 'with'].indexOf(kw[1]) > -1
    ) {
      return 'block'
    }
    return 'fn'
  }
  const word = /([A-Za-z_$][\w$]*)$/.exec(code.slice(0, prev + 1))
  if (word) {
    if (['else', 'try', 'finally', 'do'].indexOf(word[1]) > -1) {
      return 'block'
    }
    if (word[1] === 'function') {
      return 'fn'
    }
    if (word[1] === 'return') {
      return 'object'
    }
    // 标识符后直接跟 '{'：上一段更可能是对象字面量（如 `return foo\n{` 罕见）或块标签，
    // 一律按未知处理为 fn，避免把嵌套代码里的 return 误计入处理函数。
    return 'fn'
  }
  if ('=([,:?&|!+-*%^~<>;'.indexOf(p) > -1) {
    return 'object'
  }
  return 'block'
}

// 对象字面量成员切分：JS 表达式里的 '<' '>' 是比较运算符而非泛型括号，只按
// () [] {} 计深度（字符串 / 注释已被 scanCode 抹平，模板 ${} 的 '{' 与 '}' 仍配对）。
function splitObjectMembers(code, start, end) {
  const spans = []
  let depth = 0
  let segStart = start
  for (let i = start; i < end; i++) {
    const ch = code[i]
    if (ch === '(' || ch === '[' || ch === '{') {
      depth++
    } else if (ch === ')' || ch === ']' || ch === '}') {
      depth--
    } else if (depth === 0 && ch === ',') {
      spans.push({ start: segStart, end: i })
      segStart = i + 1
    }
  }
  spans.push({ start: segStart, end })
  return spans
}

// 解析对象字面量顶层键（openIdx 指向 '{'）；展开 / 计算属性 / 非标识符键返回 null。
function parseReturnObjectKeys(code, raw, openIdx) {
  const closeIdx = findMatching(code, openIdx, '{', '}')
  if (closeIdx < 0) {
    return null
  }
  const keys = []
  const spans = splitObjectMembers(code, openIdx + 1, closeIdx)
  for (const sp of spans) {
    const rng = trimRange(code, sp.start, sp.end)
    if (rng.start >= rng.end) {
      continue
    }
    const masked = code.slice(rng.start, rng.end)
    const original = raw.slice(rng.start, rng.end)
    if (masked.indexOf('...') === 0) {
      return null
    }
    if (masked[0] === '[') {
      return null
    }
    const q = original[0]
    if (q === "'" || q === '"') {
      const endQ = original.indexOf(q, 1)
      if (endQ < 0) {
        return null
      }
      keys.push(original.slice(1, endQ))
      continue
    }
    const idm = /^([A-Za-z_$][\w$]*)/.exec(masked)
    if (!idm) {
      return null
    }
    const rest = masked.slice(idm[1].length).trim()
    if (rest === '') {
      keys.push(idm[1])
      continue
    }
    if (rest[0] === ':') {
      keys.push(idm[1])
      continue
    }
    if (rest[0] === '(') {
      keys.push(idm[1])
      continue
    }
    return null
  }
  return keys
}

function extractHandlerReturnShapes(indexSource) {
  const raw = String(indexSource || '')
  const code = cloudPayload.scanCode(raw)
  const shapes = {}
  const re = /^(?:async\s+)?function\s+([A-Za-z_$][\w$]*)\s*\(/gm
  let m
  while ((m = re.exec(code))) {
    const name = m[1]
    const openParen = m.index + m[0].length - 1
    const closeParen = findMatching(code, openParen, '(', ')')
    if (closeParen < 0) {
      continue
    }
    let i = skipSpaces(code, closeParen + 1)
    if (code[i] === ':') {
      // 跳过返回类型注解，直到函数体 '{'
      let depth = 0
      i++
      while (i < code.length) {
        const ch = code[i]
        if (ch === '(' || ch === '<' || ch === '[') {
          depth++
        } else if (ch === ')' || ch === '>' || ch === ']') {
          depth--
        } else if (ch === '{' && depth === 0) {
          break
        }
        i++
      }
    }
    if (code[i] !== '{') {
      continue
    }
    const bodyClose = findMatching(code, i, '{', '}')
    if (bodyClose < 0) {
      continue
    }
    shapes[name] = collectHandlerReturns(code, raw, i + 1, bodyClose)
    re.lastIndex = bodyClose
  }
  return shapes
}

function collectHandlerReturns(code, raw, bodyStart, bodyEnd) {
  const keys = new Set()
  let hasObject = false
  let open = false
  let reason = ''
  const stack = []
  let i = bodyStart
  while (i < bodyEnd) {
    const ch = code[i]
    if (ch === '{') {
      stack.push(classifyBrace(code, i, stack))
      i++
      continue
    }
    if (ch === '(') {
      stack.push('paren')
      i++
      continue
    }
    if (ch === '[') {
      stack.push('bracket')
      i++
      continue
    }
    if (ch === '}' || ch === ')' || ch === ']') {
      stack.pop()
      i++
      continue
    }
    if (
      ch === 'r' &&
      code.slice(i, i + 6) === 'return' &&
      !/[\w$.]/.test(code[i - 1] || '') &&
      !/[\w$]/.test(code[i + 6] || '')
    ) {
      const handlerLevel = stack.every(
        (f) => f === 'block' || f === 'paren' || f === 'bracket' || f === 'tpl'
      )
      i += 6
      if (!handlerLevel) {
        continue
      }
      const exprStart = skipSpaces(code, i)
      const nextCh = code[exprStart]
      if (nextCh === ';' || exprStart >= bodyEnd) {
        continue
      }
      if (code[exprStart] === '{') {
        const objKeys = parseReturnObjectKeys(code, raw, exprStart)
        if (!objKeys) {
          open = true
          reason = 'return 对象字面量含展开 / 计算属性等动态键'
        } else {
          hasObject = true
          objKeys.forEach((k) => keys.add(k))
        }
        continue
      }
      const nullish = /^(null|undefined)\b/.exec(code.slice(exprStart, bodyEnd))
      if (nullish && nullish[1]) {
        continue
      }
      if (nextCh === '(') {
        const inner = skipSpaces(code, exprStart + 1)
        if (code[inner] === '{') {
          const objKeys = parseReturnObjectKeys(code, raw, inner)
          if (!objKeys) {
            open = true
            reason = 'return 括号对象字面量含动态键'
          } else {
            hasObject = true
            objKeys.forEach((k) => keys.add(k))
          }
          continue
        }
      }
      open = true
      reason =
        'return 表达式无法静态解析：' +
        raw
          .slice(exprStart, exprStart + 120)
          .replace(/\s+/g, ' ')
          .slice(0, 40)
      continue
    }
    i++
  }
  if (open) {
    return { open: true, reason, keys: null }
  }
  if (!hasObject) {
    return { open: true, reason: '处理函数没有对象字面量 return', keys: null }
  }
  return { open: false, reason: '', keys: Array.from(keys) }
}

// ---------------- 汇总分析 ----------------

function analyzeCloudResponses(options) {
  const apiSource = String((options && options.apiSource) || '')
  const indexSource = String((options && options.indexSource) || '')
  const typesSource = String((options && options.typesSource) || '')
  const allowExtra = (options && options.allowExtraServerKeys) || ALLOW_EXTRA_SERVER_KEYS
  const allow = new Set(allowExtra)
  const routes = cloudPayload.extractRoutePayloads(indexSource)
  const handlers = extractHandlerReturnShapes(indexSource)
  const calls = extractClientResponseCalls(apiSource)
  const ctx = cloudPayload.parseTypeDefs(typesSource)

  const callsByAction = {}
  calls.forEach((c) => {
    if (!callsByAction[c.action]) {
      callsByAction[c.action] = []
    }
    callsByAction[c.action].push(c)
  })

  const problems = []
  const checked = []
  const skipped = []
  const details = []

  Object.keys(callsByAction).forEach((action) => {
    const actionCalls = callsByAction[action]
    const route = routes[action]
    if (!route) {
      skipped.push({ action, reason: '未找到 route case（由 cloud-refs 校验）' })
      return
    }
    if (route.opaque || !route.handler) {
      skipped.push({
        action,
        reason: route.reason || 'route case 无法静态解析处理函数'
      })
      return
    }
    const shape = handlers[route.handler]
    if (!shape) {
      skipped.push({ action, reason: `未找到处理函数 ${route.handler}` })
      return
    }
    if (shape.open) {
      skipped.push({ action, reason: `${route.handler}：${shape.reason}` })
      return
    }
    const serverKeys = new Set(shape.keys)
    let actionChecked = false
    actionCalls.forEach((call) => {
      const expected = fieldsFromTypeText(call.typeText, ctx, new Set())
      if (!expected) {
        skipped.push({
          action,
          reason: `api.ts:${call.line} 的返回类型无法静态解析`
        })
        return
      }
      actionChecked = true
      const expectedMap = new Map()
      expected.forEach((f) => expectedMap.set(f.name, f))
      expected.forEach((f) => {
        if (f.optional) {
          return
        }
        if (!serverKeys.has(f.name)) {
          problems.push(
            `action ${action}（api.ts:${call.line}）：客户端 callApi 期望返回字段 "${f.name}"（必填），但云函数处理函数 ${route.handler} 的对象字面量 return 里从未返回过该字段`
          )
        }
      })
      shape.keys.forEach((k) => {
        if (expectedMap.has(k) || allow.has(action + '.' + k)) {
          return
        }
        problems.push(
          `action ${action}（api.ts:${call.line}）：云函数处理函数 ${route.handler} 返回了客户端返回类型里未声明的字段 "${k}"（类型过期请补到 types.ts / 内联泛型，故意多返回请加入 ALLOW_EXTRA_SERVER_KEYS）`
        )
      })
      details.push({
        action,
        handler: route.handler,
        line: call.line,
        serverKeys: shape.keys.slice().sort(),
        expectedKeys: expected.map((f) => f.name).sort()
      })
    })
    if (actionChecked && checked.indexOf(action) === -1) {
      checked.push(action)
    }
  })

  return { problems, checked, skipped, details }
}

function checkResponseConsistency(options) {
  return analyzeCloudResponses(options).problems
}

function countCheckedResponses(options) {
  return analyzeCloudResponses(options).checked.length
}

module.exports = {
  ALLOW_EXTRA_SERVER_KEYS,
  extractClientResponseCalls,
  fieldsFromTypeText,
  parseReturnObjectKeys,
  extractHandlerReturnShapes,
  analyzeCloudResponses,
  checkResponseConsistency,
  countCheckedResponses
}
