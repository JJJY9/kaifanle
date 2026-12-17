/**
 * 自定义组件事件绑定与页面 query 参数的静态一致性校验纯函数
 * （供 scripts/check-project.js 与单测共用）：
 * - 自定义组件标签上绑定的 bind:xxx / catch:xxx / capture-bind:xxx /
 *   capture-catch:xxx / mut-bind:xxx 事件，必须是该组件 TS 里 triggerEvent('xxx')
 *   触发过的事件名，否则页面永远收不到回调（常见于组件改事件名后忘记同步页面）。
 * - 跳转 url 字面量里传递给页面的 query 参数（`/pages/x/y?foo=...&bar=...`），
 *   必须是目标页面 onLoad(options) 里实际读取过的字段，否则参数会被静默忽略。
 * 只校验能静态解析的字面量；变量、动态路由与 `${}` 拼接出的参数名跳过。
 */

const QUERY_RE = /\/pages\/([A-Za-z0-9_-]+\/[A-Za-z0-9_-]+)\?([^'"`\s>)]*)/g
const PARAM_NAME_RE = /^[A-Za-z_$][A-Za-z0-9_$]*$/

function stripComments(source) {
  return String(source || '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/^[ \t]*\/\/.*$/gm, '')
}

// 组件 TS 里 triggerEvent 触发过的事件名（去重保序）。
function extractTriggeredEvents(source) {
  const text = stripComments(source)
  const re = /triggerEvent\(\s*['"]([A-Za-z0-9_-]+)['"]/g
  const events = []
  let match
  while ((match = re.exec(text))) {
    if (events.indexOf(match[1]) === -1) {
      events.push(match[1])
    }
  }
  return events
}

function toSet(value) {
  if (!value) {
    return new Set()
  }
  if (value instanceof Set) {
    return value
  }
  if (Array.isArray(value)) {
    return new Set(value.map(String))
  }
  if (typeof value === 'object') {
    return new Set(Object.keys(value))
  }
  return new Set()
}

// 扫出 WXML 中指定组件标签上的冒号形式事件绑定（bindtap 这类不带冒号的
// 多半是原生事件，不当作自定义事件校验）。
function extractComponentBindings(text, tag) {
  const safeTag = String(tag).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const tagRe = new RegExp(
    `<${safeTag}(?=[\\s/>])((?:[^>"']|"[^"]*"|'[^']*')*?)/?>`,
    'g'
  )
  const bindRe =
    /\b(?:bind|catch|capture-bind|capture-catch|mut-bind):([A-Za-z0-9_-]+)\s*=/g
  const bindings = []
  let tagMatch
  while ((tagMatch = tagRe.exec(text))) {
    const attrs = tagMatch[1] || ''
    let bindMatch
    while ((bindMatch = bindRe.exec(attrs))) {
      bindings.push(bindMatch[1])
    }
  }
  return bindings
}

// components: { 标签名: 组件 triggerEvent 事件名数组/Set }
// 未出现在 components 里的标签跳过（由 checkCustomTags / 组件文件存在性检查负责）。
function checkComponentEvents(wxmlSource, components) {
  const text = stripComments(wxmlSource)
  const problems = []
  const map = components || {}
  for (const tag of Object.keys(map)) {
    const events = toSet(map[tag])
    const lowered = new Set(Array.from(events).map(name => name.toLowerCase()))
    for (const event of extractComponentBindings(text, tag)) {
      if (!lowered.has(event.toLowerCase())) {
        const list = Array.from(events).join('/') || '无'
        problems.push(
          `<${tag}> 绑定了未触发的事件 bind:${event}（组件 triggerEvent: ${list}）`
        )
      }
    }
  }
  return problems
}

// 从源码里找出所有带着 query 的页面跳转字面量。
// files: [{ rel, source }] -> [{ route, params, from }]
function findPageQueries(files) {
  const queries = []
  for (const file of files || []) {
    const text = stripComments(file.source)
    QUERY_RE.lastIndex = 0
    let match
    while ((match = QUERY_RE.exec(text))) {
      const route = '/pages/' + match[1]
      const params = []
      for (const part of match[2].split('&')) {
        const name = part.split('=')[0]
        if (PARAM_NAME_RE.test(name) && params.indexOf(name) === -1) {
          params.push(name)
        }
      }
      if (params.length) {
        queries.push({ route, params, from: file.rel || '' })
      }
    }
  }
  return queries
}

function skipQuoted(text, start, quote) {
  let i = start + 1
  while (i < text.length) {
    if (text[i] === '\\') {
      i += 2
      continue
    }
    if (text[i] === quote) {
      return i + 1
    }
    i++
  }
  return i
}

// 取 onLoad(...) { ... } 的函数体（配对最外层大括号，跳过字符串）。
function findOnLoadBody(text) {
  const headRe = /\bonLoad\s*\(/
  const head = headRe.exec(text)
  if (!head) {
    return ''
  }
  let i = head.index + head[0].length
  let depth = 1
  while (i < text.length && depth > 0) {
    const ch = text[i]
    if (ch === "'" || ch === '"' || ch === '`') {
      i = skipQuoted(text, i, ch)
      continue
    }
    if (ch === '(') {
      depth++
    } else if (ch === ')') {
      depth--
    }
    i++
  }
  while (i < text.length && text[i] !== '{') {
    i++
  }
  if (i >= text.length) {
    return ''
  }
  const start = i
  let brace = 0
  while (i < text.length) {
    const ch = text[i]
    if (ch === "'" || ch === '"' || ch === '`') {
      i = skipQuoted(text, i, ch)
      continue
    }
    if (ch === '{') {
      brace++
    } else if (ch === '}') {
      brace--
      if (brace === 0) {
        return text.slice(start + 1, i)
      }
    }
    i++
  }
  return text.slice(start + 1)
}

// 页面 onLoad(options) 读取过的参数名（options.xxx / options['xxx'] / 解构）。
function extractPageReadParams(pageSource) {
  const body = findOnLoadBody(stripComments(pageSource))
  const params = []
  const add = name => {
    if (name && params.indexOf(name) === -1) {
      params.push(name)
    }
  }
  let match
  const dotRe = /\boptions\s*\.\s*([A-Za-z_$][A-Za-z0-9_$]*)/g
  while ((match = dotRe.exec(body))) {
    add(match[1])
  }
  const idxRe = /\boptions\s*\[\s*['"]([A-Za-z_$][A-Za-z0-9_$]*)['"]\s*\]/g
  while ((match = idxRe.exec(body))) {
    add(match[1])
  }
  const destrRe = /\{([^{}]*)\}\s*=\s*options\b/g
  while ((match = destrRe.exec(body))) {
    for (const part of match[1].split(',')) {
      const key = part.split(':')[0].split('=')[0].trim()
      if (PARAM_NAME_RE.test(key)) {
        add(key)
      }
    }
  }
  return params
}

// queries: findPageQueries 的返回值；readers: { route: 参数名数组/Set }。
// readers 里没有该路由（页面不存在或非 app.json 注册页）时跳过。
function checkPageParams(queries, readers) {
  const problems = []
  const map = readers || {}
  for (const query of queries || []) {
    const read = map[query.route]
    if (!read) {
      continue
    }
    const set = toSet(read)
    for (const param of query.params) {
      if (!set.has(param)) {
        problems.push(
          `${query.from || '?'}: 跳转 ${query.route} 传了参数 ${param}，但页面 onLoad 未读取 options.${param}`
        )
      }
    }
  }
  return problems
}

module.exports = {
  extractTriggeredEvents,
  extractComponentBindings,
  checkComponentEvents,
  findPageQueries,
  findOnLoadBody,
  extractPageReadParams,
  checkPageParams
}
