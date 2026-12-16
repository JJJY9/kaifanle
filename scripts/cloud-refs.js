/**
 * 云函数路由完整性的静态校验纯函数（供 scripts/check-project.js 与单测共用）：
 * - 客户端 services/api.ts 里 callApi(action, ...) 的 action 必须是字符串字面量，
 *   且在云函数 api 的 route() switch 里有对应 case（否则运行时报「未知操作」）；
 * - 每个 case 必须 return 调用一个在 index.js 顶层定义过的处理函数
 *   （拼错函数名只会在用户点到该功能时才崩，tsc 管不到云函数的纯 JS）；
 * - 不允许重复 case（后一个永远走不到）；
 * - 服务端每个 case 都应被客户端调用过（死路由或名字拼错）。
 */

const ANGLE_SCAN_LIMIT = 2000

function isIdentChar(ch) {
  return /[A-Za-z0-9_$]/.test(ch)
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

// 从 index 开始跳过空白，返回新下标。
function skipSpace(text, index) {
  let i = index
  while (i < text.length && /\s/.test(text[i])) {
    i++
  }
  return i
}

// 跳过字符串/模板串字面量（index 指向开引号），返回闭合引号之后的下标。
function skipString(text, index) {
  const quote = text[index]
  let i = index + 1
  while (i < text.length) {
    const ch = text[i]
    if (ch === '\\') {
      i += 2
      continue
    }
    if (ch === quote) {
      return i + 1
    }
    i++
  }
  return i
}

// 跳过泛型实参 <...>（index 指向 '<'），返回闭合 '>' 之后的下标；不配平返回 -1。
// `=>` 里的 '>' 不算闭合，字符串内的尖括号跳过。
function skipTypeArgs(text, index) {
  let depth = 0
  let i = index
  const limit = Math.min(text.length, index + ANGLE_SCAN_LIMIT)
  while (i < limit) {
    const ch = text[i]
    if (ch === "'" || ch === '"' || ch === '`') {
      i = skipString(text, i)
      continue
    }
    if (ch === '<') {
      depth++
    } else if (ch === '>') {
      // 箭头函数类型 `() => void` 的 '>' 前是 '='，不是泛型闭合
      const prev = text[i - 1]
      if (prev !== '=') {
        depth--
        if (depth === 0) {
          return i + 1
        }
      }
    }
    i++
  }
  return -1
}

// 提取客户端 services/api.ts 中所有 callApi(action, ...) 调用。
// 返回 { actions: 去重后的动作名数组, dynamic: [{ line, snippet }] }。
// 跳过注释与字符串里的 callApi，跳过函数定义本体 `function callApi<T>(...)`。
function extractClientActions(apiSource) {
  const text = String(apiSource || '')
  const actions = []
  const seen = {}
  const dynamic = []
  let i = 0
  while (i < text.length) {
    const ch = text[i]
    if (ch === '/' && text[i + 1] === '/') {
      while (i < text.length && text[i] !== '\n') {
        i++
      }
      continue
    }
    if (ch === '/' && text[i + 1] === '*') {
      i += 2
      while (i < text.length && !(text[i] === '*' && text[i + 1] === '/')) {
        i++
      }
      i += 2
      continue
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      i = skipString(text, i)
      continue
    }
    if (
      ch === 'c' &&
      text.startsWith('callApi', i) &&
      !isIdentChar(text[i - 1] || '') &&
      !isIdentChar(text[i + 7] || '')
    ) {
      // 函数定义本体不算调用
      let back = i - 1
      while (back >= 0 && /\s/.test(text[back])) {
        back--
      }
      const before = text.slice(Math.max(0, back - 8), back + 1)
      if (/function$/.test(before)) {
        i += 7
        continue
      }
      let j = skipSpace(text, i + 7)
      if (text[j] === '<') {
        j = skipTypeArgs(text, j)
        if (j < 0) {
          dynamic.push({ line: lineOf(text, i), snippet: text.slice(i, i + 40).replace(/\s+/g, ' ') })
          i += 7
          continue
        }
        j = skipSpace(text, j)
      }
      if (text[j] !== '(') {
        i += 7
        continue
      }
      j = skipSpace(text, j + 1)
      const argQuote = text[j]
      if (argQuote === "'" || argQuote === '"' || argQuote === '`') {
        const end = skipString(text, j)
        const raw = text.slice(j + 1, end - 1)
        const isTemplateWithExpr = argQuote === '`' && /\$\{/.test(raw)
        if (!isTemplateWithExpr && raw.trim() && raw === raw.trim() && !raw.includes('\\')) {
          if (!seen[raw]) {
            seen[raw] = true
            actions.push(raw)
          }
        } else {
          dynamic.push({ line: lineOf(text, i), snippet: text.slice(j, end).replace(/\s+/g, ' ') })
        }
        i = end
        continue
      }
      // 参数是变量/表达式/模板串插值：静态检查无法校验
      dynamic.push({
        line: lineOf(text, i),
        snippet: text.slice(i, Math.min(text.length, i + 60)).replace(/\s+/g, ' ')
      })
      i += 7
      continue
    }
    i++
  }
  return { actions, dynamic }
}

// 找到 `function route(...) { ... }` 函数体范围；找不到返回 null。
function findRouteBody(text) {
  const headerRe = /\b(?:async\s+)?function\s+route\s*\(/
  const header = headerRe.exec(text)
  if (!header) {
    return null
  }
  let i = header.index + header[0].length
  // 跳过参数列表
  let paren = 1
  while (i < text.length && paren > 0) {
    const ch = text[i]
    if (ch === "'" || ch === '"' || ch === '`') {
      i = skipString(text, i)
      continue
    }
    if (ch === '(') paren++
    else if (ch === ')') paren--
    i++
  }
  i = skipSpace(text, i)
  // 跳过返回类型注解到 '{'
  while (i < text.length && text[i] !== '{') {
    if (text[i] === ';') {
      return null
    }
    i++
  }
  if (i >= text.length) {
    return null
  }
  const start = i
  let depth = 0
  while (i < text.length) {
    const ch = text[i]
    if (ch === "'" || ch === '"' || ch === '`') {
      i = skipString(text, i)
      continue
    }
    if (ch === '/' && text[i + 1] === '/') {
      while (i < text.length && text[i] !== '\n') i++
      continue
    }
    if (ch === '/' && text[i + 1] === '*') {
      i += 2
      while (i < text.length && !(text[i] === '*' && text[i + 1] === '/')) i++
      i += 2
      continue
    }
    if (ch === '{') depth++
    else if (ch === '}') {
      depth--
      if (depth === 0) {
        return { start: start + 1, end: i }
      }
    }
    i++
  }
  return null
}

// 提取云函数 route() switch 里的 case：
// 返回 [{ action, line, handler }]；handler 是该 case 里第一个 return 调用的函数名，
// 没有 return 调用则为 null（多行合并成一个 chunk 后取第一个）。
function extractServerRoutes(serverSource) {
  const text = String(serverSource || '')
  const body = findRouteBody(text)
  const routes = []
  if (!body) {
    return routes
  }
  const inner = text.slice(body.start, body.end)
  const caseRe = /\bcase\s+(['"])([^'"]+)\1\s*:/g
  const marks = []
  let match
  while ((match = caseRe.exec(inner))) {
    marks.push({ action: match[2], from: match.index, contentFrom: match.index + match[0].length })
  }
  const defaultMatch = /\bdefault\s*:/.exec(inner)
  for (let idx = 0; idx < marks.length; idx++) {
    const mark = marks[idx]
    const nextFrom =
      idx + 1 < marks.length
        ? marks[idx + 1].from
        : defaultMatch && defaultMatch.index > mark.from
          ? defaultMatch.index
          : inner.length
    const chunk = inner.slice(mark.contentFrom, nextFrom)
    const retRe = /\breturn\s+(?:await\s+)?([A-Za-z_$][A-Za-z0-9_$]*)\s*\(/
    const ret = retRe.exec(chunk)
    routes.push({
      action: mark.action,
      line: lineOf(text, body.start + mark.from),
      handler: ret ? ret[1] : null
    })
  }
  return routes
}

// 提取 index.js 顶层定义（函数声明与 const/let/var 赋值）。
function extractDefinedFunctions(serverSource) {
  const text = String(serverSource || '')
  const defined = {}
  const fnRe = /^(?:async\s+)?function\s+([A-Za-z_$][A-Za-z0-9_$]*)/gm
  const varRe = /^(?:const|let|var)\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*=/gm
  let match
  while ((match = fnRe.exec(text))) {
    defined[match[1]] = true
  }
  while ((match = varRe.exec(text))) {
    defined[match[1]] = true
  }
  return defined
}

// 汇总检查：返回问题字符串数组（空数组表示通过）。
// allowUnusedActions: 允许只由 Timer/外部触发、客户端不直接调用的动作名。
function checkCloudRoutes(options) {
  const opts = options || {}
  const problems = []
  const client = extractClientActions(opts.apiSource)
  const routes = extractServerRoutes(opts.serverSource)
  const defined = extractDefinedFunctions(opts.serverSource)
  const allowedUnused = {}
  for (const name of opts.allowUnusedActions || []) {
    allowedUnused[name] = true
  }

  for (const dyn of client.dynamic) {
    problems.push(
      `api.ts 第 ${dyn.line} 行: callApi 的 action 必须是字符串字面量（${dyn.snippet}）`
    )
  }

  const routeByAction = {}
  for (const route of routes) {
    if (routeByAction[route.action]) {
      problems.push(`index.js 第 ${route.line} 行: route 重复定义了动作 ${route.action}`)
      continue
    }
    routeByAction[route.action] = route
    if (!route.handler) {
      problems.push(
        `index.js 第 ${route.line} 行: 动作 ${route.action} 的 case 没有 return 调用处理函数`
      )
    } else if (!defined[route.handler]) {
      problems.push(
        `index.js 第 ${route.line} 行: 动作 ${route.action} 的处理函数 ${route.handler} 未定义`
      )
    }
  }

  const clientSet = {}
  for (const action of client.actions) {
    clientSet[action] = true
    if (!routeByAction[action]) {
      problems.push(`客户端调用了未定义的服务端动作: ${action}`)
    }
  }

  for (const route of routes) {
    if (!clientSet[route.action] && !allowedUnused[route.action]) {
      problems.push(`服务端动作 ${route.action} 未被客户端调用（死路由或名字拼错）`)
    }
  }
  return problems
}

module.exports = {
  extractClientActions,
  extractServerRoutes,
  extractDefinedFunctions,
  checkCloudRoutes
}
