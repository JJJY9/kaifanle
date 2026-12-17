/**
 * 客户端 callApi payload 与服务端处理函数读取的静态一致性校验纯函数
 * （供 scripts/check-project.js 与单测共用）：
 * - 服务端：解析云函数 route() 每个 case 调用的处理函数，追踪处理函数对 payload
 *   参数的字段读取（payload.x / payload?.x / payload['x'] / const { a, b } = payload），
 *   并把「整个 payload 作为参数透传给同文件顶层函数」的调用递归追踪下去；
 *   一旦出现无法静态确定读取集合的用法（Object.assign({}, payload)、{ ...payload }、
 *   payload[动态键]、整体赋给其它变量、传给未知回调等），该 action 记为 open 跳过校验。
 * - 客户端：解析 api.ts 里每个 callApi('action', payload) 调用点的 payload 字面量
 *   顶层键（展开/计算属性记为 null 跳过）；标识符 payload 按其所在函数的参数类型注解
 *   （内联对象类型或 types.ts 里的 interface / type 别名）取键，解析不了记 null。
 * - 双向校验（仅对服务端读取集合确定的 action）：
 *   ① 服务端读取 payload.X，但所有静态客户端调用点从未传过 X → 报错
 *      （处理函数读错字段名或客户端漏传，运行时静默得到 undefined）；
 *   ② 客户端静态调用点传了服务端处理函数从不读取的字段 → 报错
 *      （客户端拼错字段名时服务端静默忽略；故意忽略的字段放进 ALLOW_EXTRA_CLIENT_KEYS）。
 */

const ALLOW_EXTRA_CLIENT_KEYS = [
  // 客户端带上展示用金额，服务端 createOrder 一律按菜品重新计价、故意不读 amount
  'createOrder.amount'
]

const IDENT_RE = /^[A-Za-z_$][\w$]*$/

function isIdentStart(ch) {
  return !!ch && /[A-Za-z_$]/.test(ch)
}

function isIdentChar(ch) {
  return !!ch && /[\w$]/.test(ch)
}

function skipSpacesIn(text, i) {
  let j = i
  while (j < text.length && /\s/.test(text[j])) {
    j++
  }
  return j
}

function prevNonSpaceIn(text, i) {
  let j = i
  while (j >= 0 && /\s/.test(text[j])) {
    j--
  }
  return j
}

function lineOf(text, index) {
  let line = 1
  for (let i = 0; i < index && i < text.length; i++) {
    if (text[i] === '\n') {
      line++
    }
  }
  return line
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

// 把注释、字符串/模板文本、正则字面量替换为等长空白（保留引号、反引号、换行），
// 模板字符串 ${...} 里的表达式保持为代码。长度与原文一致，可按位置回原文取字面量。
function scanCode(source) {
  const text = String(source || '')
  let out = ''
  let i = 0
  const frames = []
  const inTemplate = () =>
    frames.length > 0 && frames[frames.length - 1].type === 'template'
  const regexAllowed = () => {
    const tail = out.replace(/\s+$/, '')
    if (!tail) {
      return true
    }
    const word = /([A-Za-z_$][\w$]*)$/.exec(tail)
    if (word) {
      return (
        [
          'return',
          'typeof',
          'case',
          'in',
          'of',
          'throw',
          'new',
          'delete',
          'void',
          'instanceof',
          'else',
          'do',
          'yield',
          'await'
        ].indexOf(word[1]) > -1
      )
    }
    const last = tail[tail.length - 1]
    return '([{,;=:!&|?+-*%^~<>'.indexOf(last) > -1
  }
  while (i < text.length) {
    const ch = text[i]
    const next = text[i + 1]
    if (inTemplate()) {
      if (ch === '\\') {
        out += '  '
        i += 2
        continue
      }
      if (ch === '`') {
        out += ch
        frames.pop()
        i++
        continue
      }
      if (ch === '$' && next === '{') {
        out += '${'
        frames.push({ type: 'interp', depth: 0 })
        i += 2
        continue
      }
      out += ch === '\n' ? '\n' : ' '
      i++
      continue
    }
    if (ch === "'" || ch === '"') {
      out += ch
      i++
      while (i < text.length && text[i] !== ch) {
        if (text[i] === '\\' && i + 1 < text.length) {
          out += text[i + 1] === '\n' ? ' \n' : '  '
          i += 2
          continue
        }
        out += text[i] === '\n' ? '\n' : ' '
        i++
      }
      if (i < text.length) {
        out += text[i]
        i++
      }
      continue
    }
    if (ch === '`') {
      out += ch
      i++
      frames.push({ type: 'template' })
      continue
    }
    if (ch === '/' && next === '/') {
      while (i < text.length && text[i] !== '\n') {
        out += ' '
        i++
      }
      continue
    }
    if (ch === '/' && next === '*') {
      out += '  '
      i += 2
      while (i < text.length && !(text[i] === '*' && text[i + 1] === '/')) {
        out += text[i] === '\n' ? '\n' : ' '
        i++
      }
      if (i < text.length) {
        out += '  '
        i += 2
      }
      continue
    }
    if (ch === '/' && regexAllowed()) {
      let j = i + 1
      let inClass = false
      let closed = false
      while (j < text.length) {
        const c = text[j]
        if (c === '\\') {
          j += 2
          continue
        }
        if (c === '\n') {
          break
        }
        if (c === '[') {
          inClass = true
          j++
          continue
        }
        if (c === ']') {
          inClass = false
          j++
          continue
        }
        if (c === '/' && !inClass) {
          j++
          closed = true
          break
        }
        j++
      }
      if (closed) {
        while (j < text.length && /[a-z]/i.test(text[j])) {
          j++
        }
        for (let k = i; k < j; k++) {
          out += ' '
        }
        i = j
        continue
      }
    }
    if (frames.length && (ch === '{' || ch === '}')) {
      const top = frames[frames.length - 1]
      if (top.type === 'interp') {
        if (ch === '{') {
          top.depth++
        } else if (top.depth === 0) {
          frames.pop()
        } else {
          top.depth--
        }
      }
    }
    out += ch
    i++
  }
  return out
}

// 在 code（与 raw 等长、字符串已抹空的扫描结果）里按顶层分隔符切分 [start, end)。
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

function trimSpan(code, start, end) {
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

// ---------------- 类型解析（api.ts 调用点 payload 的字段集合） ----------------

function skipTypeExpression(code, i, limit) {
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
        const prevIdx = prevNonSpaceIn(code, i - 1)
        const prev = prevIdx >= 0 ? code[prevIdx] : ''
        let j = i + 1
        while (j < limit && /\s/.test(code[j])) {
          j++
        }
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

// 解析类型字面量 { a: T; b?: U }（openIdx 指向代码里的 '{'）的顶层字段名；
// 索引签名 / 映射类型 / 无法确定的结构返回 null。
function parseTypeLiteralKeys(code, raw, openIdx, closeIdx) {
  const keys = []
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
    if (/^readonly\s+[A-Za-z_$'"]/.test(code.slice(i, i + 20))) {
      const m = /^readonly\s+/.exec(code.slice(i, i + 20))
      i += m[0].length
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
    } else if (isIdentStart(code[i])) {
      const m = /^[A-Za-z_$][\w$]*/.exec(code.slice(i, closeIdx))
      name = m[0]
      i += name.length
    } else {
      return null
    }
    i = skipSpacesIn(code, i)
    if (code[i] === '?') {
      i = skipSpacesIn(code, i + 1)
    }
    if (code[i] === ':') {
      i = skipTypeExpression(code, i + 1, closeIdx)
    } else if (code[i] === '(') {
      const cp = findMatching(code, i, '(', ')')
      if (cp < 0 || cp > closeIdx) {
        return null
      }
      i = skipSpacesIn(code, cp + 1)
      if (code[i] === ':') {
        i = skipTypeExpression(code, i + 1, closeIdx)
      }
    } else {
      return null
    }
    if (!IDENT_RE.test(name)) {
      // 字符串字面量键也允许，但空串不行
      if (!name) {
        return null
      }
    }
    keys.push(name)
  }
  return keys
}

function parseTypeDefs(typesSource) {
  const raw = String(typesSource || '')
  const code = scanCode(raw)
  const defs = {}
  const re = /^[ \t]*export\s+(interface|type)\s+([A-Za-z_$][\w$]*)/gm
  let m
  while ((m = re.exec(code))) {
    const kind = m[1]
    const name = m[2]
    let i = skipSpacesIn(code, m.index + m[0].length)
    let generic = false
    if (code[i] === '<') {
      generic = true
      let depth = 0
      let j = i
      while (j < code.length) {
        const c = code[j]
        if (c === '=' && code[j + 1] === '>') {
          j += 2
          continue
        }
        if (c === '<') {
          depth++
        } else if (c === '>') {
          depth--
          if (depth === 0) {
            j++
            break
          }
        }
        j++
      }
      i = skipSpacesIn(code, j)
    }
    if (kind === 'interface') {
      const parents = []
      if (/^extends\b/.test(code.slice(i, i + 8))) {
        const brace = code.indexOf('{', i)
        if (brace < 0) {
          continue
        }
        raw
          .slice(i + 7, brace)
          .split(',')
          .forEach((part) => {
            const nm = part.trim().split('<')[0].trim()
            if (nm) {
              parents.push(nm)
            }
          })
        i = brace
      }
      if (code[i] !== '{') {
        continue
      }
      const close = findMatching(code, i, '{', '}')
      if (close < 0) {
        continue
      }
      defs[name] = { kind: 'interface', generic, parents, open: i, close }
      re.lastIndex = close
    } else {
      if (code[i] !== '=') {
        continue
      }
      i = skipSpacesIn(code, i + 1)
      let j = i
      let end = code.length
      while (j < code.length) {
        const nl = code.indexOf('\n', j)
        if (nl < 0) {
          end = code.length
          break
        }
        if (
          /^[ \t]*(?:export\b|import\b|interface\s|type\s|declare\s|const\s|function\s)/.test(
            code.slice(nl + 1, nl + 20)
          )
        ) {
          end = nl
          break
        }
        j = nl + 1
      }
      defs[name] = { kind: 'type', generic, exprStart: i, exprEnd: end }
      re.lastIndex = Math.max(end - 1, m.index + m[0].length)
    }
  }
  return { code, raw, defs }
}

function uniqConcat(a, b) {
  const out = a.slice()
  ;(b || []).forEach((x) => {
    if (out.indexOf(x) === -1) {
      out.push(x)
    }
  })
  return out
}

function resolveNamedType(name, ctx, seen) {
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
    let keys = parseTypeLiteralKeys(ctx.code, ctx.raw, def.open, def.close)
    if (!keys) {
      return null
    }
    for (const parent of def.parents) {
      const parentKeys = resolveNamedType(parent, ctx, nextSeen)
      if (!parentKeys) {
        return null
      }
      keys = uniqConcat(keys, parentKeys)
    }
    return keys
  }
  if (def.kind === 'type') {
    const expr = ctx.raw.slice(def.exprStart, def.exprEnd)
    return keysFromTypeText(expr, ctx, nextSeen)
  }
  return null
}

function keysFromTypeText(text, ctx, seen) {
  const t = String(text || '')
  const code = scanCode(t)
  let start = 0
  while (start < code.length && /\s/.test(code[start])) {
    start++
  }
  if (start >= code.length) {
    return null
  }
  const parts = splitTopLevel(code, start, code.length, ['&', '|'])
  if (parts.length > 1) {
    let keys = []
    for (const part of parts) {
      const partKeys = keysFromTypeText(t.slice(part.start, part.end), ctx, seen)
      if (!partKeys) {
        return null
      }
      keys = uniqConcat(keys, partKeys)
    }
    return keys
  }
  if (code[start] === '{') {
    const close = findMatching(code, start, '{', '}')
    if (close < 0 || code.slice(close + 1).trim() !== '') {
      return null
    }
    return parseTypeLiteralKeys(code, t, start, close)
  }
  const idm = /^([A-Za-z_$][\w$]*)$/.exec(code.slice(start).trim())
  if (idm) {
    return resolveNamedType(idm[1], ctx, seen)
  }
  return null
}

// ---------------- 客户端 callApi 调用点解析 ----------------

function parseTsParams(codeParams, rawParams) {
  const segs = splitTopLevel(codeParams, 0, codeParams.length)
  return segs.map((sp) => {
    const maskedSeg = codeParams.slice(sp.start, sp.end)
    const rawSeg = rawParams.slice(sp.start, sp.end)
    const nm = /^\s*([A-Za-z_$][\w$]*)/.exec(maskedSeg)
    if (!nm) {
      return { name: '', typeText: null }
    }
    const name = nm[1]
    const rest = rawSeg.slice(nm[0].length)
    const maskedRest = maskedSeg.slice(nm[0].length)
    let k = skipSpacesIn(maskedRest, 0)
    if (maskedRest[k] === '?') {
      k = skipSpacesIn(maskedRest, k + 1)
    }
    let typeText = null
    if (maskedRest[k] === ':') {
      let j = k + 1
      let depth = 0
      let end = maskedRest.length
      while (j < maskedRest.length) {
        const c = maskedRest[j]
        if (c === '=' && maskedRest[j + 1] === '>') {
          j += 2
          continue
        }
        if (c === '(' || c === '[' || c === '{' || c === '<') {
          depth++
        } else if (c === ')' || c === ']' || c === '}' || c === '>') {
          depth--
        } else if (c === '=' && depth === 0) {
          end = j
          break
        }
        j++
      }
      typeText = rest.slice(k + 1, end).trim()
    }
    return { name, typeText }
  })
}

function findBodyBraceAfterType(code, i) {
  let depth = 0
  let j = i
  while (j < code.length) {
    const ch = code[j]
    if (ch === '=' && code[j + 1] === '>') {
      j += 2
      continue
    }
    if (ch === '<' || ch === '(' || ch === '[') {
      depth++
      j++
      continue
    }
    if (ch === '>' || ch === ')' || ch === ']') {
      depth--
      j++
      continue
    }
    if (ch === '{') {
      if (depth > 0) {
        j++
        continue
      }
      const close = findMatching(code, j, '{', '}')
      if (close < 0) {
        return j
      }
      const after = skipSpacesIn(code, close + 1)
      if (code[after] === '{') {
        // 返回类型本身就是对象类型字面量，后面才是函数体
        return after
      }
      return j
    }
    j++
  }
  return -1
}

function extractClientFunctions(code, raw) {
  const fns = []
  const re =
    /^[ \t]*(?:export\s+)?(?:async\s+)?function\s+([A-Za-z_$][\w$]*)\s*(?:<[^>()]*>)?\s*\(/gm
  let m
  while ((m = re.exec(code))) {
    const openParen = m.index + m[0].length - 1
    const closeParen = findMatching(code, openParen, '(', ')')
    if (closeParen < 0) {
      continue
    }
    let i = skipSpacesIn(code, closeParen + 1)
    if (code[i] === ':') {
      i = findBodyBraceAfterType(code, i + 1)
    }
    if (i < 0 || code[i] !== '{') {
      re.lastIndex = closeParen
      continue
    }
    const closeBrace = findMatching(code, i, '{', '}')
    if (closeBrace < 0) {
      continue
    }
    const params = parseTsParams(
      code.slice(openParen + 1, closeParen),
      raw.slice(openParen + 1, closeParen)
    )
    fns.push({
      name: m[1],
      start: m.index,
      bodyStart: i + 1,
      bodyEnd: closeBrace,
      end: closeBrace,
      params
    })
    re.lastIndex = closeBrace
  }
  return fns
}

// 解析对象字面量表达式（openIdx 指向 '{'）的顶层键；展开/计算属性/无法解析返回 null。
function parseObjectLiteralExpr(code, raw, openIdx) {
  const closeIdx = findMatching(code, openIdx, '{', '}')
  if (closeIdx < 0) {
    return null
  }
  const keys = []
  let i = openIdx + 1
  while (i < closeIdx) {
    while (i < closeIdx && /[\s,]/.test(code[i])) {
      i++
    }
    if (i >= closeIdx) {
      break
    }
    if (code.slice(i, i + 3) === '...') {
      return null
    }
    if (code[i] === '[') {
      return null
    }
    let key
    let identifier = false
    if (code[i] === "'" || code[i] === '"') {
      const q = code[i]
      const endQ = code.indexOf(q, i + 1)
      if (endQ < 0 || endQ >= closeIdx) {
        return null
      }
      key = raw.slice(i + 1, endQ)
      i = endQ + 1
    } else if (isIdentStart(code[i])) {
      const m = /^[A-Za-z_$][\w$]*/.exec(code.slice(i, closeIdx))
      key = m[0]
      identifier = true
      i += key.length
    } else {
      return null
    }
    i = skipSpacesIn(code, i)
    const next = code[i]
    if (next === ':') {
      // 跳过属性值到下一个顶层逗号
      let depth = 0
      let j = i + 1
      while (j < closeIdx) {
        const c = code[j]
        if (c === '(' || c === '[' || c === '{') {
          depth++
        } else if (c === ')' || c === ']' || c === '}') {
          depth--
        } else if (c === ',' && depth === 0) {
          break
        }
        j++
      }
      keys.push(key)
      i = j
    } else if (identifier && (next === ',' || i >= closeIdx)) {
      keys.push(key)
      i = next === ',' ? i + 1 : i
    } else if (next === '(') {
      const cp = findMatching(code, i, '(', ')')
      if (cp < 0 || cp > closeIdx) {
        return null
      }
      const j = skipSpacesIn(code, cp + 1)
      if (code[j] !== '{') {
        return null
      }
      const cb = findMatching(code, j, '{', '}')
      if (cb < 0 || cb > closeIdx) {
        return null
      }
      keys.push(key)
      i = cb + 1
    } else {
      // get/set 访问器、计算属性等
      return null
    }
  }
  return keys
}

function extractClientPayloads(apiSource, typesSource) {
  const raw = String(apiSource || '')
  const code = scanCode(raw)
  const fns = extractClientFunctions(code, raw)
  const typeCtx = parseTypeDefs(typesSource)
  const calls = []
  const re = /\bcallApi\s*</g
  let m
  while ((m = re.exec(code))) {
    if (/\bfunction\s+$/.test(code.slice(Math.max(0, m.index - 24), m.index))) {
      continue
    }
    const lt = m.index + m[0].length - 1
    let j = lt + 1
    let depth = 1
    while (j < code.length && depth > 0) {
      const ch = code[j]
      if (ch === '=' && code[j + 1] === '>') {
        j += 2
        continue
      }
      if (ch === '<') {
        depth++
      } else if (ch === '>') {
        depth--
      }
      j++
    }
    if (depth !== 0) {
      continue
    }
    j = skipSpacesIn(code, j)
    if (code[j] !== '(') {
      continue
    }
    const closeParen = findMatching(code, j, '(', ')')
    if (closeParen < 0) {
      continue
    }
    const args = splitTopLevel(code, j + 1, closeParen)
    if (!args.length) {
      continue
    }
    const a0 = skipSpacesIn(code, args[0].start)
    const q = code[a0]
    if (q !== "'" && q !== '"') {
      continue
    }
    const endQ = code.indexOf(q, a0 + 1)
    if (endQ < 0 || endQ > args[0].end) {
      continue
    }
    if (code.slice(endQ + 1, args[0].end).trim() !== '') {
      continue
    }
    const action = raw.slice(a0 + 1, endQ)
    const line = lineOf(raw, m.index)
    let keys = []
    if (args.length >= 2) {
      const seg = trimSpan(code, args[1].start, args[1].end)
      if (seg.start < seg.end) {
        const first = code[seg.start]
        if (first === '{') {
          keys = parseObjectLiteralExpr(code, raw, seg.start)
        } else {
          const idm = /^([A-Za-z_$][\w$]*)$/.exec(
            code.slice(seg.start, seg.end).trim()
          )
          keys = null
          if (idm) {
            const fn = fns.find(
              (f) => f.start <= m.index && m.index < f.end
            )
            if (fn) {
              const param = fn.params.find((p) => p.name === idm[1])
              if (param && param.typeText) {
                keys = keysFromTypeText(param.typeText, typeCtx, new Set())
              }
            }
          }
        }
      }
    }
    calls.push({ action, line, keys })
  }
  const byAction = {}
  calls.forEach((c) => {
    if (!byAction[c.action]) {
      byAction[c.action] = []
    }
    byAction[c.action].push({ line: c.line, keys: c.keys })
  })
  return byAction
}

// ---------------- 服务端 route + 处理函数 payload 读取解析 ----------------

function buildFunctionTable(code, raw) {
  const table = {}
  const re = /^[ \t]*(?:async\s+)?function\s+([A-Za-z_$][\w$]*)\s*\(/gm
  let m
  while ((m = re.exec(code))) {
    const openParen = code.indexOf('(', m.index)
    const closeParen = findMatching(code, openParen, '(', ')')
    if (closeParen < 0) {
      continue
    }
    const params = splitTopLevel(code, openParen + 1, closeParen).map(
      (sp) => {
        const seg = raw.slice(sp.start, sp.end).trim()
        const pm = /^(?:\.\.\.)?([A-Za-z_$][\w$]*)/.exec(seg)
        return pm ? pm[1] : ''
      }
    )
    let i = skipSpacesIn(code, closeParen + 1)
    if (code[i] !== '{') {
      re.lastIndex = closeParen
      continue
    }
    const closeBrace = findMatching(code, i, '{', '}')
    if (closeBrace < 0) {
      continue
    }
    table[m[1]] = {
      name: m[1],
      params,
      bodyStart: i + 1,
      bodyEnd: closeBrace
    }
    re.lastIndex = closeBrace
  }
  return table
}

function findClosingQuote(code, quotePos) {
  const q = code[quotePos]
  return code.indexOf(q, quotePos + 1)
}

// 从 rel 位置向后找它所在的调用的 '('，返回 { callee, argIndex, argExact }。
function findEnclosingCall(bodyCode, rel, paramName) {
  let depth = 0
  let openParen = -1
  for (let k = rel - 1; k >= 0; k--) {
    const c = bodyCode[k]
    if (c === ')' || c === ']' || c === '}') {
      depth++
    } else if (c === '(' || c === '[' || c === '{') {
      if (depth === 0) {
        if (c === '(') {
          openParen = k
        }
        break
      }
      depth--
    }
  }
  if (openParen < 0) {
    return null
  }
  const closeParen = findMatching(bodyCode, openParen, '(', ')')
  if (closeParen < 0) {
    return null
  }
  const pre = bodyCode.slice(0, openParen)
  const cm =
    /([A-Za-z_$][\w$]*(?:\s*\.\s*[A-Za-z_$][\w$]*)*)\s*$/.exec(pre)
  if (!cm) {
    return null
  }
  const callee = cm[1].replace(/\s+/g, '')
  const args = splitTopLevel(bodyCode, openParen + 1, closeParen)
  let argIndex = -1
  let argExact = false
  for (let a = 0; a < args.length; a++) {
    const seg = bodyCode.slice(args[a].start, args[a].end).trim()
    if (seg === paramName) {
      argIndex = a
      argExact = true
      break
    }
  }
  if (argIndex < 0) {
    for (let a = 0; a < args.length; a++) {
      if (rel >= args[a].start && rel < args[a].end) {
        argIndex = a
        break
      }
    }
  }
  return { callee, argIndex, argExact }
}

const GUARD_CALLEES = ['Boolean', 'Array.isArray', 'if', 'while']

function analyzeParamUsage(code, raw, fnTable, fn, paramName, visited) {
  const keys = new Set()
  const reasons = []
  const base = fn.bodyStart
  const body = code.slice(base, fn.bodyEnd)
  const esc = paramName.replace(/\$/g, '\\$')
  const wordRe = new RegExp('\\b' + esc + '\\b', 'g')
  const consumed = new Set()

  // 解构声明：const/let/var { a, b } = paramName
  const dRe = /\b(?:const|let|var)\s*\{/g
  let dm
  while ((dm = dRe.exec(body))) {
    const open = dm.index + dm[0].length - 1
    const close = findMatching(body, open, '{', '}')
    if (close < 0) {
      continue
    }
    let j = skipSpacesIn(body, close + 1)
    if (body[j] !== '=') {
      continue
    }
    j = skipSpacesIn(body, j + 1)
    const am = new RegExp('^' + esc + '\\b').exec(body.slice(j))
    if (!am) {
      continue
    }
    const nextCh = body[j + paramName.length]
    if (nextCh === '.' || nextCh === '[') {
      continue
    }
    consumed.add(base + j)
    const rawPattern = raw.slice(base + open + 1, base + close)
    const maskedPattern = body.slice(open + 1, close)
    splitTopLevel(maskedPattern, 0, maskedPattern.length).forEach((seg) => {
      const maskedSeg = maskedPattern.slice(seg.start, seg.end).trim()
      const rawSeg = rawPattern.slice(seg.start, seg.end).trim()
      if (!rawSeg) {
        return
      }
      if (rawSeg.indexOf('...') === 0) {
        reasons.push('解构 rest 参数')
        return
      }
      if (maskedSeg[0] === '[') {
        reasons.push('解构计算属性')
        return
      }
      if (maskedSeg.indexOf('{') > -1 || maskedSeg.indexOf('[') > -1) {
        reasons.push('嵌套解构')
        return
      }
      const km =
        /^(?:'([^']*)'|"([^"]*)"|([A-Za-z_$][\w$]*))\s*(?::|=(?!=)|$)/.exec(
          rawSeg
        )
      if (km) {
        const key = km[1] || km[2] || km[3]
        if (IDENT_RE.test(key)) {
          keys.add(key)
        } else {
          reasons.push('解构键无法解析')
        }
      } else {
        reasons.push('解构模式无法解析')
      }
    })
  }

  let m
  while ((m = wordRe.exec(body))) {
    const rel = m.index
    const abs = base + rel
    if (consumed.has(abs)) {
      continue
    }
    // 前面是 '.' 说明是 obj.payload 这种成员名而不是参数本身（展开 ...payload 除外）
    const pj = prevNonSpaceIn(body, rel - 1)
    if (
      pj >= 0 &&
      body[pj] === '.' &&
      !/\.\.\.\s*$/.test(body.slice(Math.max(0, rel - 4), rel))
    ) {
      continue
    }
    const afterIdx = rel + paramName.length
    let j = skipSpacesIn(body, afterIdx)
    let ch = body[j]
    if (ch === '?' && body[j + 1] === '.') {
      j = j + 1
      ch = '.'
    }
    if (ch === '.') {
      const idm = /^[A-Za-z_$][\w$]*/.exec(body.slice(j + 1))
      if (idm) {
        keys.add(idm[0])
      } else {
        reasons.push('成员访问无法解析')
      }
      continue
    }
    if (ch === '[') {
      const p = skipSpacesIn(body, j + 1)
      const q = body[p]
      if (q === "'" || q === '"') {
        const endQ = findClosingQuote(body, p)
        if (endQ > 0) {
          const lit = raw.slice(base + p + 1, base + endQ)
          const rb = skipSpacesIn(body, endQ + 1)
          if (body[rb] === ']' && IDENT_RE.test(lit)) {
            keys.add(lit)
            continue
          }
        }
      }
      reasons.push('动态下标访问')
      continue
    }
    // 独立的参数出现：逐个判断是否为无害的守卫/判空写法
    const prevIdx = prevNonSpaceIn(body, rel - 1)
    const prevCh = prevIdx >= 0 ? body[prevIdx] : ''
    const before = body.slice(Math.max(0, rel - 40), rel)
    const rest = body.slice(afterIdx)
    if (/\btypeof\s+$/.test(before)) {
      continue
    }
    if (prevCh === '!') {
      continue
    }
    if (
      /^\s*(?:===|!==|==|!=)\s*(?:undefined|null)\b/.test(rest) ||
      /\b(?:undefined|null)\s*(?:===|!==|==|!=)\s*$/.test(before)
    ) {
      continue
    }
    if (prevCh === '(' || prevCh === ',') {
      const callInfo = findEnclosingCall(body, rel, paramName)
      if (callInfo) {
        if (callInfo.argExact) {
          if (GUARD_CALLEES.indexOf(callInfo.callee) > -1) {
            continue
          }
          if (IDENT_RE.test(callInfo.callee) && fnTable[callInfo.callee]) {
            const child = analyzeFunctionParam(
              code,
              raw,
              fnTable,
              callInfo.callee,
              callInfo.argIndex,
              visited
            )
            if (child.open) {
              reasons.push(
                `透传给 ${callInfo.callee}：${child.reasons[0] || '读取集合不确定'}`
              )
            } else {
              child.keys.forEach((k) => keys.add(k))
            }
            continue
          }
          reasons.push(`作为参数传给 ${callInfo.callee || '未知函数'}`)
          continue
        }
        // 参数位置上是表达式：`payload && ...` / `payload ? ...` 里 payload 只当条件，
        // 不把整个对象交出去；其余（如 normalize(payload || {})，payload 本身会落到
        // 被调函数手里）视为交给未知调用
        if (/^\s*(?:&&|\?)/.test(rest)) {
          continue
        }
        reasons.push(`作为参数传给 ${callInfo.callee || '未知函数'}`)
        continue
      }
    }
    if (/^\s*(?:&&|\|\||\?)/.test(rest)) {
      continue
    }
    if (prevCh === '.' && /\.\.\.\s*$/.test(before)) {
      reasons.push('展开 ...payload')
      continue
    }
    if (prevCh === '=' && !/>\s*$/.test(before)) {
      reasons.push('整体赋给其它变量')
      continue
    }
    reasons.push(
      `无法静态判定的用法（前文 "${before.slice(-10).trim()}"）`
    )
  }

  if (reasons.length) {
    return { keys: Array.from(keys), open: true, reasons }
  }
  return { keys: Array.from(keys), open: false, reasons: [] }
}

function analyzeFunctionParam(code, raw, fnTable, name, paramIndex, visited) {
  const fn = fnTable[name]
  if (!fn) {
    return { keys: [], open: true, reasons: [`未找到函数 ${name}`] }
  }
  const paramName = fn.params[paramIndex]
  if (!paramName) {
    return {
      keys: [],
      open: true,
      reasons: [`函数 ${name} 没有第 ${paramIndex + 1} 个参数`]
    }
  }
  const visitKey = name + '#' + paramIndex
  if (visited.has(visitKey)) {
    return { keys: [], open: false, reasons: [] }
  }
  const nextVisited = new Set(visited)
  nextVisited.add(visitKey)
  return analyzeParamUsage(code, raw, fnTable, fn, paramName, nextVisited)
}

function newRouteEntry(action) {
  return {
    action,
    handler: null,
    paramIndex: -1,
    directKeys: [],
    opaque: false,
    reason: ''
  }
}

function extractRoutePayloads(indexSource) {
  const raw = String(indexSource || '')
  const code = scanCode(raw)
  const fnTable = buildFunctionTable(code, raw)
  const result = {}
  const route = fnTable['route']
  if (!route) {
    return result
  }
  const payloadName = route.params[1] || 'payload'
  const bodyStart = route.bodyStart
  const body = code.slice(bodyStart, route.bodyEnd)
  const caseRe = /\bcase\s+(['"])\s*\1\s*:/g
  let cm
  while ((cm = caseRe.exec(body))) {
    const qOff = cm.index + cm[0].indexOf(cm[1])
    const endQ = findClosingQuote(body, qOff)
    if (endQ < 0) {
      continue
    }
    const action = raw.slice(bodyStart + qOff + 1, bodyStart + endQ)
    const entry = newRouteEntry(action)
    result[action] = entry
    const afterCase = endQ + 1
    const retRe = /\breturn\s+/g
    retRe.lastIndex = afterCase
    const rm = retRe.exec(body)
    if (!rm) {
      entry.opaque = true
      entry.reason = 'case 内没有 return 调用'
      continue
    }
    const exprStart = rm.index + rm[0].length
    const callHead = /^([A-Za-z_$][\w$]*)\s*\(/.exec(body.slice(exprStart))
    if (!callHead) {
      entry.opaque = true
      entry.reason = 'return 表达式不是直接调用处理函数'
      continue
    }
    entry.handler = callHead[1]
    const openParen = exprStart + callHead[0].length - 1
    const closeParen = findMatching(body, openParen, '(', ')')
    if (closeParen < 0) {
      entry.opaque = true
      entry.reason = '调用参数无法匹配括号'
      continue
    }
    const args = splitTopLevel(body, openParen + 1, closeParen)
    args.forEach((sp, idx) => {
      const seg = body.slice(sp.start, sp.end).trim()
      if (!seg) {
        return
      }
      if (seg === payloadName) {
        entry.paramIndex = idx
        return
      }
      const dotRe = new RegExp(
        '^' + payloadName.replace(/\$/g, '\\$') + '\\s*\\??\\.\\s*([A-Za-z_$][\\w$]*)$'
      )
      const dotm = dotRe.exec(seg)
      if (dotm) {
        if (entry.directKeys.indexOf(dotm[1]) === -1) {
          entry.directKeys.push(dotm[1])
        }
        return
      }
      if (
        seg.indexOf(payloadName + '[') === 0 &&
        seg[seg.length - 1] === ']'
      ) {
        const relBracket = body.slice(sp.start, sp.end).indexOf('[')
        const qPos = skipSpacesIn(body, sp.start + relBracket + 1)
        const q = body[qPos]
        if (q === "'" || q === '"') {
          const e = body.indexOf(q, qPos + 1)
          if (e > 0) {
            const litValue = raw.slice(
              bodyStart + qPos + 1,
              bodyStart + e
            )
            const rb = skipSpacesIn(body, e + 1)
            if (body[rb] === ']' && IDENT_RE.test(litValue)) {
              if (entry.directKeys.indexOf(litValue) === -1) {
                entry.directKeys.push(litValue)
              }
              return
            }
          }
        }
      }
      if (new RegExp('\\b' + payloadName + '\\b').test(seg)) {
        entry.opaque = true
        entry.reason = `参数表达式无法静态解析：${seg.slice(0, 40)}`
      }
    })
  }
  return result
}

// ---------------- 汇总分析 ----------------

function analyzeCloudPayloads(options) {
  const apiSource = String((options && options.apiSource) || '')
  const indexSource = String((options && options.indexSource) || '')
  const typesSource = String((options && options.typesSource) || '')
  const allowExtra =
    (options && options.allowExtra) || ALLOW_EXTRA_CLIENT_KEYS
  const allow = new Set(allowExtra)
  const raw = indexSource
  const code = scanCode(raw)
  const fnTable = buildFunctionTable(code, raw)
  const routes = extractRoutePayloads(indexSource)
  const clientPayloads = extractClientPayloads(apiSource, typesSource)
  const problems = []
  const checked = []
  const skipped = []
  const details = []

  Object.keys(routes).forEach((action) => {
    const rp = routes[action]
    const calls = clientPayloads[action] || []
    if (!calls.length) {
      // 死路由由 cloud-refs 校验，这里不重复报
      return
    }
    const serverKeys = new Set(rp.directKeys)
    let serverOpen = rp.opaque
    let openReason = rp.reason
    if (!serverOpen && rp.handler && rp.paramIndex >= 0) {
      const usage = analyzeFunctionParam(
        code,
        raw,
        fnTable,
        rp.handler,
        rp.paramIndex,
        new Set()
      )
      if (usage.open) {
        serverOpen = true
        openReason = usage.reasons[0] || '读取集合不确定'
      } else {
        usage.keys.forEach((k) => serverKeys.add(k))
      }
    }
    if (serverOpen) {
      skipped.push({ action, reason: openReason })
      return
    }
    checked.push(action)

    const hasDynamicCall = calls.some((c) => c.keys === null)
    const clientKeys = new Set()
    calls.forEach((c) => {
      ;(c.keys || []).forEach((k) => clientKeys.add(k))
    })
    details.push({
      action,
      handler: rp.handler,
      serverKeys: Array.from(serverKeys).sort(),
      clientKeys: Array.from(clientKeys).sort(),
      hasDynamicCall
    })

    if (!hasDynamicCall) {
      Array.from(serverKeys)
        .sort()
        .forEach((key) => {
          if (!clientKeys.has(key)) {
            problems.push(
              `action ${action}：服务端处理函数（${rp.handler || 'route'}）读取 payload.${key}，但客户端所有静态调用点从未传过该字段`
            )
          }
        })
    }

    const seenExtra = new Set()
    calls.forEach((c) => {
      ;(c.keys || []).forEach((key) => {
        if (serverKeys.has(key) || allow.has(action + '.' + key)) {
          return
        }
        if (seenExtra.has(action + '.' + key)) {
          return
        }
        seenExtra.add(action + '.' + key)
        problems.push(
          `action ${action}（api.ts:${c.line}）：客户端传了服务端处理函数（${rp.handler || 'route'}）从不读取的字段 "${key}"（字段名拼错，或故意忽略请加入 ALLOW_EXTRA_CLIENT_KEYS）`
        )
      })
    })
  })

  return { problems, checked, skipped, details, routes, clientPayloads }
}

function checkPayloadConsistency(options) {
  return analyzeCloudPayloads(options).problems
}

module.exports = {
  ALLOW_EXTRA_CLIENT_KEYS,
  scanCode,
  parseTypeDefs,
  keysFromTypeText,
  extractClientPayloads,
  extractRoutePayloads,
  analyzeFunctionParam,
  analyzeCloudPayloads,
  checkPayloadConsistency
}
