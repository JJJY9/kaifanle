/**
 * 分享配置静态一致性校验纯函数（供 scripts/check-project.js 与单测共用）：
 * 微信分享配置写错时编译和运行时都不报错，只有用户点开分享卡才发现问题：
 * - `onShareAppMessage()` 返回对象的 `path` 必须是以 `/` 开头的完整路径，且页面已在
 *   app.json 注册（拼错路径 → 分享卡打开白屏「页面不存在」）；
 * - `path` 里 `?a=1&b=2` 与 `onShareTimeline()` 的 `query` 字符串里每个参数键都必须
 *   被目标页面 `onLoad(options)` 读取过（options.x / options['x'] / 解构；参数名拼错
 *   → 分享打开后静默丢参）；
 * - 返回对象的 `imageUrl` 若为静态本地路径（/ 开头）则文件必须存在于 miniprogram 下；
 * - 页面 WXML 里使用了 `open-type="share"` 的按钮时，页面 TS 必须定义
 *   `onShareAppMessage`（否则点击无反应）。
 * 只校验能静态确定的取值：字符串/模板字面量、同文件唯一 const、三目表达式分支；
 * 变量成员访问、函数调用结果、页名带 `${}` 插值等动态值跳过，宁漏不误报。
 * 解析复用 scripts/ui-dialog-limits.js 的词法掩码与对象字面量解析。
 */

const {
  maskSource,
  extractConstInitializers,
  lineAt,
  parseObjectProps
} = require('./ui-dialog-limits')

const SHARE_METHODS = ['onShareAppMessage', 'onShareTimeline']

// 跳过空白，返回第一个非空白字符下标（不越界）。
function skipSpaces(masked, i, end) {
  let j = i
  while (j < end && /\s/.test(masked[j])) {
    j++
  }
  return j
}

// 从 openIndex（指向 '(' 或 '{'）配对到对应右括号，返回其下标；失败返回 -1。
function matchPair(masked, openIndex, open, close) {
  let depth = 0
  for (let i = openIndex; i < masked.length; i++) {
    const c = masked[i]
    if (c === open) {
      depth++
    } else if (c === close) {
      depth--
      if (depth === 0) {
        return i
      }
    }
  }
  return -1
}

// 解析箭头函数 `=>` 之后的部分：块体 { ... } 或表达式体。
function pushArrowBody(masked, arrowEnd, bodies) {
  let k = skipSpaces(masked, arrowEnd, masked.length)
  if (masked[k] === '{') {
    const close = matchPair(masked, k, '{', '}')
    if (close > k) {
      bodies.push({ start: k + 1, end: close, expr: false })
    }
    return
  }
  let e = k
  let depth = 0
  while (e < masked.length) {
    const c = masked[e]
    if (c === '(' || c === '[' || c === '{') {
      depth++
    } else if (c === ')' || c === ']' || c === '}') {
      if (depth === 0) {
        break
      }
      depth--
    } else if (depth === 0 && (c === ';' || c === '\n')) {
      break
    }
    e++
  }
  bodies.push({ start: k, end: e, expr: true })
}

// 解析参数列表 `(...)` 之后到函数体：支持 `{ ... }` 与 `=> ...`，跳过返回类型注解。
function handleAfterParams(masked, closeParen, bodies) {
  let j = skipSpaces(masked, closeParen + 1, masked.length)
  if (masked[j] === ':') {
    // 返回类型注解（如 `onShareAppMessage(): any {`）
    while (
      j < masked.length &&
      masked[j] !== '{' &&
      masked[j] !== ';' &&
      masked[j] !== '\n' &&
      !(masked[j] === '=' && masked[j + 1] === '>')
    ) {
      j++
    }
  }
  if (masked[j] === '{') {
    const close = matchPair(masked, j, '{', '}')
    if (close > j) {
      bodies.push({ start: j + 1, end: close, expr: false })
    }
    return
  }
  if (masked[j] === '=' && masked[j + 1] === '>') {
    pushArrowBody(masked, j + 2, bodies)
  }
}

// 找出 Page 配置里名为 name 的方法定义体（方法简写 / `name: function(...)` / 箭头函数）。
function findMethodBodies(raw, masked, name) {
  const bodies = []
  let m

  // 1) 方法简写：onShareAppMessage(options?) { ... }（排除 this.onShareAppMessage(...) 等调用点）
  const shorthandRe = new RegExp('\\b' + name + '\\s*(?=\\()', 'g')
  while ((m = shorthandRe.exec(masked))) {
    const before = masked.slice(0, m.index).replace(/\s+$/, '')
    if (before.endsWith('.')) {
      continue
    }
    const open = m.index + m[0].length
    const close = matchPair(masked, open, '(', ')')
    if (close < 0) {
      continue
    }
    handleAfterParams(masked, close, bodies)
  }

  // 2) 属性函数：name: function (...) { ... } / name: async function (...) { ... }
  const fnRe = new RegExp(
    '\\b' + name + '\\s*:\\s*(?:async\\s+)?function\\b[^(]*\\(',
    'g'
  )
  while ((m = fnRe.exec(masked))) {
    const open = m.index + m[0].length - 1
    const close = matchPair(masked, open, '(', ')')
    if (close < 0) {
      continue
    }
    handleAfterParams(masked, close, bodies)
  }

  // 3) 属性箭头函数：name: (...) => ... / name: x => ...
  const arrowRe = new RegExp(
    '\\b' +
      name +
      '\\s*:\\s*(?:async\\s*)?(?:\\([^()]*\\)|[A-Za-z_$][\\w$]*)\\s*(?::[^=]*)?=>',
    'g'
  )
  while ((m = arrowRe.exec(masked))) {
    pushArrowBody(masked, m.index + m[0].length, bodies)
  }

  // 去重（同一定义体只保留一次）
  const seen = new Set()
  return bodies.filter(b => {
    const key = b.start + ':' + b.end
    if (seen.has(key)) {
      return false
    }
    seen.add(key)
    return true
  })
}

// 取 return 表达式的作用范围：深度 0 遇 `;` 或外层 `}` 结束；多行时按续行符号判断。
function findExpressionEnd(masked, start, limit) {
  let depth = 0
  let lastSig = ''
  for (let i = start; i < limit; i++) {
    const c = masked[i]
    if (c === '(' || c === '[' || c === '{') {
      depth++
      lastSig = c
      continue
    }
    if (c === ')' || c === ']' || c === '}') {
      if (depth === 0) {
        return i
      }
      depth--
      lastSig = c
      continue
    }
    if (depth === 0) {
      if (c === ';') {
        return i
      }
      if (c === '\n') {
        let j = i + 1
        while (j < limit && /\s/.test(masked[j])) {
          j++
        }
        const next = j < limit ? masked[j] : ''
        const contLast = '?:+-*/&|,=([{'.indexOf(lastSig) !== -1 && lastSig !== ''
        const contNext = next !== '' && '?:.+-*/&|,)]}'.indexOf(next) !== -1
        if (!contLast && !contNext) {
          return i
        }
      }
    }
    if (!/\s/.test(c)) {
      lastSig = c
    }
  }
  return limit
}

// 在表达式范围内收集顶层对象字面量（return { ... } / 三目分支 / 括号包裹的对象）。
function collectObjectsInExpr(raw, masked, start, end, out) {
  let i = start
  while (i < end) {
    if (masked[i] === '{') {
      let p = i - 1
      while (p >= 0 && /\s/.test(masked[p])) {
        p--
      }
      const prev = p >= 0 ? masked[p] : ''
      const isArrow = prev === '>' && p - 1 >= 0 && masked[p - 1] === '='
      const atStart = masked.slice(start, i).trim() === ''
      const objectStart =
        atStart || prev === '' || '([{=,?:'.indexOf(prev) !== -1
      if (!isArrow && objectStart) {
        const parsed = parseObjectProps(masked, raw, i)
        out.push(parsed.props)
        i = parsed.end
        continue
      }
    }
    i++
  }
}

// 收集方法体里所有 return 返回的对象字面量（以及表达式体箭头函数里的对象）。
function collectReturnedObjects(raw, masked, body) {
  const objects = []
  if (body.expr) {
    collectObjectsInExpr(raw, masked, body.start, body.end, objects)
    return objects
  }
  const sub = masked.slice(body.start, body.end)
  const re = /\breturn\b/g
  let m
  while ((m = re.exec(sub))) {
    const exprStart = body.start + m.index + m[0].length
    const exprEnd = findExpressionEnd(masked, exprStart, body.end)
    collectObjectsInExpr(raw, masked, exprStart, exprEnd, objects)
  }
  return objects
}

// 去空白、去尾部 as const/any、去外层括号。
function stripOuter(expr) {
  let s = String(expr || '').trim()
  for (;;) {
    let changed = false
    const asMatch = s.match(/\s+as\s+(?:const|any)$/)
    if (asMatch) {
      s = s.slice(0, asMatch.index).trim()
      changed = true
    }
    if (s.length >= 2 && s[0] === '(' && s[s.length - 1] === ')') {
      const masked = maskSource(s)
      let depth = 0
      let wraps = true
      for (let i = 0; i < masked.length; i++) {
        const c = masked[i]
        if (c === '(') {
          depth++
        } else if (c === ')') {
          depth--
          if (depth === 0 && i < masked.length - 1) {
            wraps = false
            break
          }
        }
      }
      if (wraps && depth === 0) {
        s = s.slice(1, -1).trim()
        changed = true
      }
    }
    if (!changed) {
      return s
    }
  }
}

// 解析单个带引号字面量（整段必须是这一个字面量），模板里的 ${...} 原样保留并标记 dynamic。
function parseQuotedLiteral(s) {
  const q = s[0]
  if (q !== "'" && q !== '"' && q !== '`') {
    return null
  }
  let i = 1
  let text = ''
  let dynamic = false
  while (i < s.length) {
    const ch = s[i]
    if (ch === '\\') {
      const nx = s[i + 1]
      if (nx === undefined) {
        return null
      }
      if (nx === 'n') {
        text += '\n'
      } else if (nx === 't') {
        text += '\t'
      } else {
        text += nx
      }
      i += 2
      continue
    }
    if (q === '`' && ch === '$' && s[i + 1] === '{') {
      dynamic = true
      let depth = 1
      let j = i + 2
      while (j < s.length && depth > 0) {
        const c = s[j]
        if (c === "'" || c === '"') {
          const innerQ = c
          j++
          while (j < s.length) {
            if (s[j] === '\\') {
              j += 2
              continue
            }
            if (s[j] === innerQ) {
              j++
              break
            }
            j++
          }
          continue
        }
        if (c === '{') {
          depth++
        } else if (c === '}') {
          depth--
        }
        if (depth > 0) {
          j++
        }
      }
      if (depth !== 0) {
        return null
      }
      text += s.slice(i, j + 1)
      i = j + 1
      continue
    }
    if (ch === q) {
      if (i !== s.length - 1) {
        return null
      }
      return { text, dynamic }
    }
    text += ch
    i++
  }
  return null
}

// 顶层三目表达式拆分（跳过 ?. / ?? / 括号里的 ?: 与字符串），失败返回 null。
function splitTernary(s) {
  const masked = maskSource(s)
  let depth = 0
  let q = -1
  for (let i = 0; i < masked.length; i++) {
    const c = masked[i]
    if (c === '(' || c === '[' || c === '{') {
      depth++
    } else if (c === ')' || c === ']' || c === '}') {
      depth--
    } else if (depth === 0 && c === '?') {
      const next = masked[i + 1]
      const prev = masked[i - 1]
      if (next !== '.' && next !== '?' && prev !== '?') {
        q = i
        break
      }
    }
  }
  if (q < 0) {
    return null
  }
  depth = 0
  let nested = 0
  for (let i = q + 1; i < masked.length; i++) {
    const c = masked[i]
    if (c === '(' || c === '[' || c === '{') {
      depth++
    } else if (c === ')' || c === ']' || c === '}') {
      depth--
    } else if (depth === 0) {
      if (c === '?') {
        const next = masked[i + 1]
        if (next !== '.' && next !== '?') {
          nested++
        }
      } else if (c === ':') {
        if (nested > 0) {
          nested--
        } else {
          return {
            a: s.slice(q + 1, i).trim(),
            b: s.slice(i + 1).trim()
          }
        }
      }
    }
  }
  return null
}

// 把属性值表达式解析为若干可能的字符串取值（字面量 / 同文件唯一 const / 三目各分支）。
function resolveStringValues(expr, consts, seen) {
  const used = seen || new Set()
  const s = stripOuter(expr)
  if (!s) {
    return []
  }
  if (s[0] === "'" || s[0] === '"' || s[0] === '`') {
    const lit = parseQuotedLiteral(s)
    return lit ? [lit] : []
  }
  if (/^[A-Za-z_$][\w$]*$/.test(s)) {
    if (!consts || !consts.has(s)) {
      return []
    }
    const inits = consts.get(s)
    if (!inits || inits.length !== 1 || used.has(s)) {
      return []
    }
    const next = new Set(used)
    next.add(s)
    return resolveStringValues(inits[0], consts, next)
  }
  const tri = splitTernary(s)
  if (tri) {
    return resolveStringValues(tri.a, consts, used).concat(
      resolveStringValues(tri.b, consts, used)
    )
  }
  return []
}

// 从 query 字符串（`a=1&b=${x}`，可带前导 ?）里取静态可确认的参数键。
function parseQueryKeys(queryText) {
  const keys = []
  const clean = String(queryText || '').replace(/^\?/, '')
  if (!clean) {
    return keys
  }
  for (const seg of clean.split('&')) {
    const piece = seg.trim()
    if (!piece) {
      continue
    }
    const eq = piece.indexOf('=')
    const key = (eq === -1 ? piece : piece.slice(0, eq)).trim()
    if (!key || key.indexOf('${') !== -1 || key.indexOf('}') !== -1) {
      continue
    }
    if (/^[A-Za-z_$][\w$]*$/.test(key)) {
      keys.push(key)
    }
  }
  return keys
}

function normalizePageKey(pagePart) {
  return String(pagePart || '')
    .replace(/^\/+/, '')
    .replace(/\/+$/, '')
}

// WXML 里的 open-type="share" 按钮位置（忽略注释）。
function findShareButtons(wxml) {
  const text = String(wxml || '')
  const cleaned = text.replace(/<!--[\s\S]*?-->/g, m =>
    m.replace(/[^\n]/g, ' ')
  )
  const hits = []
  const re = /open-type\s*=\s*(?:"share"|'share')/g
  let m
  while ((m = re.exec(cleaned))) {
    hits.push({ line: lineAt(cleaned, m.index) })
  }
  return hits
}

function countShareHandlers(source) {
  const raw = String(source || '')
  const masked = maskSource(raw)
  let count = 0
  for (const name of SHARE_METHODS) {
    count += findMethodBodies(raw, masked, name).length
  }
  return count
}

/**
 * 校验单个页面的分享配置。
 * input: { pageKey, source, wxml, pages, readers, fileExists }
 * - pageKey: 页面注册路径（不含前导 / 与扩展名，如 pages/home/index）；
 * - pages: 已注册页面集合（数组或 Set，同样不含前导 /）；
 * - readers: { '/pages/x/index': ['id', ...] } 各页面 onLoad(options) 读取过的参数名；
 * - fileExists: '/assets/x.png' → boolean，用于校验静态 imageUrl。
 * 返回问题字符串数组（TS 问题以 onShareAppMessage / onShareTimeline 开头，
 * WXML 问题以 `WXML 第 N 行` 开头）。
 */
function checkSharePage(input) {
  const opts = input || {}
  const raw = String(opts.source || '')
  const masked = maskSource(raw)
  const consts = extractConstInitializers(raw)
  const pages = new Set(
    (opts.pages instanceof Set ? Array.from(opts.pages) : opts.pages || []).map(
      p => normalizePageKey(p)
    )
  )
  const readers = opts.readers || {}
  const fileExists =
    typeof opts.fileExists === 'function' ? opts.fileExists : () => true
  const ownKey = normalizePageKey(opts.pageKey || '')
  const problems = []
  const add = msg => {
    if (problems.indexOf(msg) === -1) {
      problems.push(msg)
    }
  }

  const checkQueryKeys = (queryText, targetKey, where) => {
    for (const key of parseQueryKeys(queryText)) {
      const abs = '/' + targetKey
      if (!Object.prototype.hasOwnProperty.call(readers, abs)) {
        add(
          `${where}query 参数 "${key}" 的目标页面 ${abs} 没有 onLoad，无法读取`
        )
      } else if ((readers[abs] || []).indexOf(key) === -1) {
        add(
          `${where}query 参数 "${key}" 未被目标页面 ${abs} 的 onLoad(options) 读取`
        )
      }
    }
  }

  const checkImageUrl = (prop, where) => {
    for (const value of resolveStringValues(prop.text, consts)) {
      if (value.dynamic) {
        continue
      }
      const text = value.text.trim()
      if (!text || text[0] !== '/') {
        continue
      }
      if (!fileExists(text)) {
        add(`${where}分享封面 imageUrl 文件不存在: "${text}"`)
      }
    }
  }

  const appBodies = findMethodBodies(raw, masked, 'onShareAppMessage')
  for (const body of appBodies) {
    for (const props of collectReturnedObjects(raw, masked, body)) {
      const pathProp = props.path
      if (pathProp) {
        const where = `onShareAppMessage 第 ${pathProp.line} 行：`
        for (const value of resolveStringValues(pathProp.text, consts)) {
          const text = value.text
          const qi = text.indexOf('?')
          const pagePart = qi === -1 ? text : text.slice(0, qi)
          const queryPart = qi === -1 ? '' : text.slice(qi + 1)
          if (!pagePart || pagePart.indexOf('${') !== -1) {
            continue
          }
          if (pagePart[0] !== '/') {
            add(`${where}分享 path 必须以 / 开头: "${text}"`)
            continue
          }
          const pageKey = normalizePageKey(pagePart)
          if (!pages.has(pageKey)) {
            add(`${where}分享 path 指向未注册页面: "${pagePart}"`)
            continue
          }
          checkQueryKeys(queryPart, pageKey, where + '分享 path ')
        }
      }
      if (props.imageUrl) {
        checkImageUrl(
          props.imageUrl,
          `onShareAppMessage 第 ${props.imageUrl.line} 行：`
        )
      }
    }
  }

  const timelineBodies = findMethodBodies(raw, masked, 'onShareTimeline')
  for (const body of timelineBodies) {
    for (const props of collectReturnedObjects(raw, masked, body)) {
      const queryProp = props.query
      if (queryProp) {
        const where = `onShareTimeline 第 ${queryProp.line} 行：`
        for (const value of resolveStringValues(queryProp.text, consts)) {
          checkQueryKeys(value.text, ownKey, where)
        }
      }
      if (props.imageUrl) {
        checkImageUrl(
          props.imageUrl,
          `onShareTimeline 第 ${props.imageUrl.line} 行：`
        )
      }
    }
  }

  const buttons = findShareButtons(opts.wxml)
  if (buttons.length && appBodies.length === 0) {
    add(
      `WXML 第 ${buttons[0].line} 行：使用了 open-type="share" 按钮，但页面 TS 未定义 onShareAppMessage（点击不会触发转发）`
    )
  }

  return problems
}

module.exports = {
  SHARE_METHODS,
  findMethodBodies,
  collectReturnedObjects,
  resolveStringValues,
  parseQueryKeys,
  findShareButtons,
  countShareHandlers,
  checkSharePage
}
