/**
 * 页面跳转 query 参数编解码一致性静态校验纯函数
 * （供 scripts/check-project.js 与单测共用）：
 * 小程序页面 url 的 query 是拼在字符串里的，不会自动转义：
 * - 动态值（含 `&`、`#`、`?`、空格、中文等，如菜品名、分类标签、搜索词）没包
 *   `encodeURIComponent` 时，`&` 之后会被拆成别的参数、`#` 之后整段被截掉、
 *   参数值错位，页面读到残缺数据且编译/运行都不报错；
 * - 反过来，传参方编码了、目标页 `onLoad(options)` 拿到的是 %XX 编码串，没做
 *   `decodeURIComponent` 就直接拿去比对/展示，筛选永远命不中或界面显示乱码。
 *
 * 判定口径（宁漏不误报）：
 * - 只解析页面路由字面量 `/pages/xxx/yyy?...`（单/双引号与模板字符串；含
 *   `'/pages/x/y?a=' + expr` 的单段拼接；动态路由 `/pages/${x}/y` 与注释跳过）；
 * - 参数值为纯字面量（如 `meal=lunch`）→ 静态安全，跳过；
 * - 动态值按参数名区分：
 *   - 参数名在 SAFE_QUERY_PARAMS 白名单里（内部文档 id、日期、餐次、筛选键等
 *     只含安全字符的枚举/标识）→ 允许直接拼接；
 *   - 其余参数名（自由文本）动态值必须整体包在 `encodeURIComponent(...)` 里；
 * - 被 `encodeURIComponent` 包裹的动态参数，目标页 `onLoad` 里必须对该参数做
 *   `decodeURIComponent`：直接解码 `options.xxx`、先赋给变量再解码、或从
 *   `options` 解构后解码都算；目标页未收录时跳过（页面注册由其它检查负责）。
 */

const { findOnLoadBody } = require('./component-refs')

// 只含安全字符、无需编码的 query 参数名（内部 id / 日期 / 餐次 / 筛选枚举 / 来源标记）。
const SAFE_QUERY_PARAMS = ['id', 'meal', 'date', 'filter', 'copyFrom']

const ROUTE_START_RE = /\/pages\/[A-Za-z0-9_-]+\/[A-Za-z0-9_-]+\?/g
const PARAM_NAME_RE = /^[A-Za-z_$][A-Za-z0-9_$]*$/
const IDENT_RE = /^[A-Za-z_$][A-Za-z0-9_$]*$/

function stripComments(source) {
  return String(source || '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/^[ \t]*\/\/.*$/gm, '')
}

function escapeRegExp(text) {
  return String(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function isEncodedExpr(expr) {
  return /^encodeURIComponent\s*\(/.test(String(expr || '').trim())
}

// 从路由字面量起点往前找开引号，再往后扫到闭引号（模板字符串跟踪 ${...} 嵌套），
// 返回字面量内容（不含引号）与闭引号之后 `+ expr` 的拼接表达式（若有）。
function readEnclosingLiteral(text, routeStart) {
  let q = routeStart - 1
  while (q >= 0 && text[q] !== "'" && text[q] !== '"' && text[q] !== '`') {
    q--
  }
  if (q < 0) {
    return null
  }
  const quote = text[q]
  const isTemplate = quote === '`'
  let i = routeStart
  let depth = 0
  while (i < text.length) {
    const ch = text[i]
    if (isTemplate && depth === 0 && ch === '$' && text[i + 1] === '{') {
      depth = 1
      i += 2
      continue
    }
    if (depth > 0) {
      if (ch === '{') {
        depth++
      } else if (ch === '}') {
        depth--
      }
      i++
      continue
    }
    if (ch === quote && (q === i - 1 || i > routeStart)) {
      break
    }
    if (ch === '\\') {
      i += 2
      continue
    }
    i++
  }
  if (i >= text.length) {
    return null
  }
  const content = text.slice(routeStart, i)
  let tail = ''
  if (!isTemplate) {
    const rest = text.slice(i + 1)
    const plus = /^\s*\+\s*/.exec(rest)
    if (plus) {
      let j = i + 1 + plus[0].length
      const start = j
      let paren = 0
      while (j < text.length) {
        const c = text[j]
        if (c === '(' || c === '[' || c === '{') {
          paren++
        } else if (c === ')' || c === ']' || c === '}') {
          if (paren === 0) {
            break
          }
          paren--
        } else if (
          paren === 0 &&
          (c === ',' || c === ';' || c === '\n' || c === '+' || c === '\r')
        ) {
          break
        }
        j++
      }
      tail = text.slice(start, j).trim()
    }
  }
  return { content, tail, isTemplate, closeIndex: i }
}

// 把 query 串按顶层 & 切段（${...} 插值内部的 & 不算分隔符）。
function splitQuerySegments(queryRaw, isTemplate) {
  const segments = []
  let cur = ''
  let depth = 0
  for (let i = 0; i < queryRaw.length; i++) {
    const ch = queryRaw[i]
    if (isTemplate && depth === 0 && ch === '$' && queryRaw[i + 1] === '{') {
      depth = 1
      cur += '${'
      i++
      continue
    }
    if (depth > 0) {
      if (ch === '{') {
        depth++
      } else if (ch === '}') {
        depth--
      }
      cur += ch
      continue
    }
    if (ch === '&') {
      segments.push(cur)
      cur = ''
      continue
    }
    cur += ch
  }
  segments.push(cur)
  return segments
}

function parseValue(rawValue, tail, isLast, isTemplate) {
  const exprs = []
  let literal = ''
  let i = 0
  while (i < rawValue.length) {
    if (isTemplate && rawValue[i] === '$' && rawValue[i + 1] === '{') {
      let depth = 1
      let j = i + 2
      let expr = ''
      while (j < rawValue.length) {
        const c = rawValue[j]
        if (c === '{') {
          depth++
        } else if (c === '}') {
          depth--
          if (depth === 0) {
            break
          }
        }
        expr += c
        j++
      }
      if (expr.trim()) {
        exprs.push(expr.trim())
      }
      i = j + 1
      continue
    }
    literal += rawValue[i]
    i++
  }
  if (tail && (isLast || !literal)) {
    exprs.push(tail)
  }
  const dynamic = exprs.length > 0
  const encoded = dynamic && exprs.every(isEncodedExpr)
  return { dynamic, encoded, exprs }
}

// 从单份源码里抽出所有页面路由字面量的 query 参数值解析结果：
// [{ route, param, dynamic, encoded, exprs }]
function extractRouteQueryValues(source) {
  const text = stripComments(source)
  const entries = []
  ROUTE_START_RE.lastIndex = 0
  let match
  while ((match = ROUTE_START_RE.exec(text))) {
    const literal = readEnclosingLiteral(text, match.index)
    if (!literal) {
      continue
    }
    ROUTE_START_RE.lastIndex = literal.closeIndex + 1
    const content = literal.content
    const qIndex = content.indexOf('?')
    if (qIndex === -1) {
      continue
    }
    const route = content.slice(0, qIndex)
    const queryRaw = content.slice(qIndex + 1)
    const segments = splitQuerySegments(queryRaw, literal.isTemplate)
    const hasTail = Boolean(literal.tail)
    segments.forEach((segment, index) => {
      const eq = segment.indexOf('=')
      if (eq === -1) {
        return
      }
      const param = segment.slice(0, eq).trim()
      if (!PARAM_NAME_RE.test(param)) {
        return
      }
      const isLast = index === segments.length - 1
      const parsed = parseValue(
        segment.slice(eq + 1),
        isLast && hasTail ? literal.tail : '',
        isLast,
        literal.isTemplate
      )
      entries.push({
        route,
        param,
        dynamic: parsed.dynamic,
        encoded: parsed.encoded,
        exprs: parsed.exprs
      })
    })
  }
  return entries
}

// 页面 onLoad(options) 里是否对该参数做了 decodeURIComponent：
// 直接解 options.xxx、先赋给变量再解、或从 options 解构出别名后解都算。
function paramDecodedInOnLoad(pageSource, param) {
  if (!param || !PARAM_NAME_RE.test(param)) {
    return false
  }
  const body = findOnLoadBody(stripComments(pageSource))
  if (!body) {
    return false
  }
  const optAccess = new RegExp(
    'options\\s*(?:\\.\\s*' +
      escapeRegExp(param) +
      '\\b|\\[\\s*[\'"]' +
      escapeRegExp(param) +
      '[\'"]\\s*\\])'
  )
  const names = []
  let match
  const declRe = /\b(?:const|let|var)\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*=\s*([^\n;]+)/g
  while ((match = declRe.exec(body))) {
    if (optAccess.test(match[2]) && names.indexOf(match[1]) === -1) {
      names.push(match[1])
    }
  }
  const destrRe = /\{([^{}]*)\}\s*=\s*options\b/g
  while ((match = destrRe.exec(body))) {
    for (const part of match[1].split(',')) {
      const pieces = part.split(':')
      const key = pieces[0].split('=')[0].trim()
      if (key !== param) {
        continue
      }
      const alias = (pieces[1] || '').split('=')[0].trim()
      const name = IDENT_RE.test(alias) ? alias : param
      if (names.indexOf(name) === -1) {
        names.push(name)
      }
    }
  }
  const callRe = /\bdecodeURIComponent\s*\(/g
  while ((match = callRe.exec(body))) {
    const start = match.index + match[0].length
    let depth = 1
    let i = start
    while (i < body.length && depth > 0) {
      const c = body[i]
      if (c === '(') {
        depth++
      } else if (c === ')') {
        depth--
      }
      i++
    }
    const arg = body.slice(start, i - 1)
    if (optAccess.test(arg)) {
      return true
    }
    for (const name of names) {
      const nameRe = new RegExp(
        '(^|[^A-Za-z0-9_$])' + escapeRegExp(name) + '($|[^A-Za-z0-9_$])'
      )
      if (nameRe.test(arg)) {
        return true
      }
    }
  }
  return false
}

// files: [{ rel, source }]；pageSources: { '/pages/x/y': 目标页 TS 源码 }。
function checkQueryEncoding(files, pageSources) {
  const problems = []
  const sources = pageSources || {}
  for (const file of files || []) {
    const rel = (file && file.rel) || '?'
    for (const entry of extractRouteQueryValues(file && file.source)) {
      if (
        entry.dynamic &&
        !entry.encoded &&
        SAFE_QUERY_PARAMS.indexOf(entry.param) === -1
      ) {
        problems.push(
          `${rel}: 跳转 ${entry.route} 的 query 参数 ${entry.param} 是动态值但未用 encodeURIComponent 包裹（含 & # ? 空格等会截断或错位）`
        )
      }
      if (entry.encoded) {
        const pageSource = sources[entry.route]
        if (
          typeof pageSource === 'string' &&
          !paramDecodedInOnLoad(pageSource, entry.param)
        ) {
          problems.push(
            `${rel}: 跳转 ${entry.route} 的 query 参数 ${entry.param} 已 encodeURIComponent，但目标页 onLoad 未对 options.${entry.param} 做 decodeURIComponent`
          )
        }
      }
    }
  }
  return problems
}

function countDynamicQueryValues(files) {
  let count = 0
  for (const file of files || []) {
    for (const entry of extractRouteQueryValues(file && file.source)) {
      if (entry.dynamic) {
        count++
      }
    }
  }
  return count
}

module.exports = {
  SAFE_QUERY_PARAMS,
  extractRouteQueryValues,
  paramDecodedInOnLoad,
  checkQueryEncoding,
  countDynamicQueryValues
}
