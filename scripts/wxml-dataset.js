/**
 * WXML data-* 属性与 TS dataset 读取一致性的静态校验纯函数
 * （供 scripts/check-project.js 与单测共用）：
 * - 事件处理函数读取的每个 dataset.xxx 必须能由绑定该处理函数的某个元素的
 *   data-* 属性提供（data-dish-id → dishId），否则拼错属性名或字段名时读到
 *   undefined，交互静默失效；
 * - 元素上的每个 data-* 属性都应在当前页面/组件的 TS 中被读取过，否则是
 *   复制粘贴残留的死属性。
 * 支持 dataset.foo / dataset?.foo / dataset['foo']、解构
 * `const { id } = e.currentTarget.dataset` 与
 * `const dataset = (...currentTarget.dataset) || {}` 别名变量；
 * 动态绑定（{{ }}）与动态属性名无法静态判定，跳过。
 */

const EVENT_ATTR_RE = /^(?:bind|catch|capture-bind|capture-catch|mut-bind)(?::|-)?[a-zA-Z]+$/

function stripComments(source) {
  return String(source || '').replace(/<!--[\s\S]*?-->/g, '')
}

function escapeRegExp(text) {
  return String(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

// data-dish-id → dishId（小程序 dataset 的连字符转驼峰规则）
function camelCase(name) {
  return String(name).replace(/-([a-z0-9])/g, (_, ch) => ch.toUpperCase())
}

function toKebab(key) {
  return String(key).replace(/([A-Z])/g, ch => '-' + ch.toLowerCase())
}

function parseAttrs(attrText) {
  const map = {}
  const re = /(?:^|\s)([A-Za-z0-9_:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g
  let match
  while ((match = re.exec(attrText))) {
    map[match[1]] = match[2] !== undefined ? match[2] : match[3] || ''
  }
  return map
}

// 抽取 WXML 中带事件绑定或 data-* 属性的元素：
// [{ tag, handlers: [处理函数名], dataKeys: [驼峰字段], dataAttrs: ['data-xxx'] }]
// 动态绑定（bindtap="{{fn}}"）跳过；data-* 的取值是否动态不影响字段名。
function extractDatasetBindings(wxml) {
  const text = stripComments(wxml)
  const tagRe = /<([a-zA-Z][a-zA-Z0-9-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/g
  const result = []
  let match
  while ((match = tagRe.exec(text))) {
    const attrs = parseAttrs(match[2] || '')
    const handlers = []
    const dataKeys = []
    const dataAttrs = []
    for (const name of Object.keys(attrs)) {
      if (EVENT_ATTR_RE.test(name)) {
        const value = String(attrs[name]).trim()
        if (value && value.indexOf('{{') === -1) {
          handlers.push(value)
        }
      } else if (/^data-[a-z0-9]/i.test(name)) {
        const raw = name.slice(5)
        if (raw) {
          dataAttrs.push(name)
          dataKeys.push(camelCase(raw))
        }
      }
    }
    if (handlers.length || dataKeys.length) {
      result.push({ tag: match[1], handlers, dataKeys, dataAttrs })
    }
  }
  return result
}

function skipComment(source, index) {
  if (source[index] !== '/') {
    return -1
  }
  if (source[index + 1] === '/') {
    let k = index + 2
    while (k < source.length && source[k] !== '\n') {
      k++
    }
    return k
  }
  if (source[index + 1] === '*') {
    let k = index + 2
    while (k < source.length && !(source[k] === '*' && source[k + 1] === '/')) {
      k++
    }
    return k + 2
  }
  return -1
}

function skipLiteral(source, index) {
  const quote = source[index]
  let k = index + 1
  while (k < source.length) {
    const ch = source[k]
    if (ch === '\\') {
      k += 2
      continue
    }
    if (ch === quote) {
      return k + 1
    }
    if (quote !== '`' && ch === '\n') {
      return k
    }
    k++
  }
  return k
}

function stepOverNoise(source, index) {
  const ch = source[index]
  if (ch === '"' || ch === "'" || ch === '`') {
    return skipLiteral(source, index)
  }
  if (ch === '/') {
    const next = skipComment(source, index)
    if (next > -1) {
      return next
    }
  }
  return -1
}

// index 指向 '('，返回配对的 ')' 下标；未找到返回 -1。
function matchParen(source, openIndex) {
  let depth = 0
  let k = openIndex
  while (k < source.length) {
    const skipped = stepOverNoise(source, k)
    if (skipped > -1) {
      k = skipped
      continue
    }
    const ch = source[k]
    if (ch === '(') {
      depth++
    } else if (ch === ')') {
      depth--
      if (depth === 0) {
        return k
      }
    }
    k++
  }
  return -1
}

// index 指向 '{'，返回配对的 '}' 下标；未找到返回 -1。
function matchBrace(source, openIndex) {
  let depth = 0
  let k = openIndex
  while (k < source.length) {
    const skipped = stepOverNoise(source, k)
    if (skipped > -1) {
      k = skipped
      continue
    }
    const ch = source[k]
    if (ch === '{') {
      depth++
    } else if (ch === '}') {
      depth--
      if (depth === 0) {
        return k
      }
    }
    k++
  }
  return -1
}

// 参数列表 ')' 之后：跳过可选返回类型 / 箭头，取出方法体 { ... } 原文。
function parseBodyAfterParams(source, closeParenIndex) {
  let j = closeParenIndex + 1
  while (j < source.length && /\s/.test(source[j])) {
    j++
  }
  if (source[j] === ':') {
    let depth = 0
    j++
    while (j < source.length) {
      const skipped = stepOverNoise(source, j)
      if (skipped > -1) {
        j = skipped
        continue
      }
      const ch = source[j]
      if (ch === '<' || ch === '(' || ch === '[') {
        depth++
      } else if (ch === '>' || ch === ')' || ch === ']') {
        if (depth > 0) {
          depth--
        }
      } else if (depth === 0 && ch === '=' && source[j + 1] === '>') {
        j += 2
        break
      } else if (depth === 0 && ch === '{') {
        break
      }
      j++
    }
    while (j < source.length && /\s/.test(source[j])) {
      j++
    }
  }
  if (source[j] === '=' && source[j + 1] === '>') {
    j += 2
    while (j < source.length && /\s/.test(source[j])) {
      j++
    }
  }
  if (source[j] !== '{') {
    return null
  }
  const end = matchBrace(source, j)
  if (end < 0) {
    return null
  }
  return source.slice(j, end + 1)
}

function readWord(source, index, word) {
  return (
    source.startsWith(word, index) &&
    !/[A-Za-z0-9_$]/.test(source[index + word.length] || '')
  )
}

// 在 TS 源码里找处理函数 `handler` 的方法体：
// 支持方法简写 `onTap(e) {}` / `async onTap(e) {}`、
// 属性写法 `onTap: function (e) {}` / `onTap: (e) => {}` / `onTap: async e => {}`。
// this.onTap( 调用因前面是点号不会误判。找不到返回 null。
function findHandlerBody(ts, handler) {
  const source = String(ts || '')
  const escaped = escapeRegExp(handler)
  const re = new RegExp(`(?:^|[^A-Za-z0-9_$.])${escaped}(?![A-Za-z0-9_$])`, 'g')
  let match
  while ((match = re.exec(source))) {
    let j = match.index + match[0].length
    while (j < source.length && /\s/.test(source[j])) {
      j++
    }
    if (source[j] === '(') {
      const close = matchParen(source, j)
      if (close > -1) {
        const body = parseBodyAfterParams(source, close)
        if (body) {
          return body
        }
      }
      continue
    }
    if (source[j] !== ':') {
      continue
    }
    j++
    while (j < source.length && /\s/.test(source[j])) {
      j++
    }
    if (readWord(source, j, 'async')) {
      j += 5
      while (j < source.length && /\s/.test(source[j])) {
        j++
      }
    }
    if (readWord(source, j, 'function')) {
      j += 8
      while (j < source.length && /\s/.test(source[j])) {
        j++
      }
      if (source[j] === '*') {
        j++
        while (j < source.length && /\s/.test(source[j])) {
          j++
        }
      }
    }
    if (source[j] === '(') {
      const close = matchParen(source, j)
      if (close > -1) {
        const body = parseBodyAfterParams(source, close)
        if (body) {
          return body
        }
      }
      continue
    }
    const arrow = /^[A-Za-z0-9_$]+\s*=>/.exec(source.slice(j, j + 80))
    if (arrow) {
      let k = j + arrow[0].length
      while (k < source.length && /\s/.test(source[k])) {
        k++
      }
      if (source[k] === '{') {
        const end = matchBrace(source, k)
        if (end > -1) {
          return source.slice(k, end + 1)
        }
      }
    }
  }
  return null
}

// 抽取源码中读取过的 dataset 字段名（返回 Set）：
// dataset.foo / dataset?.foo / dataset['foo'] / 解构 / 别名变量。
function extractDatasetReads(source) {
  const text = String(source || '')
  const keys = new Set()
  const add = key => {
    if (key) {
      keys.add(key)
    }
  }
  let match
  const dotRe = /\bdataset\s*(?:\?\.|\.)\s*([A-Za-z0-9_$]+)/g
  while ((match = dotRe.exec(text))) {
    add(match[1])
  }
  const bracketRe = /\bdataset\s*(?:\?\.|\.)?\[\s*['"]([A-Za-z0-9_$]+)['"]\s*\]/g
  while ((match = bracketRe.exec(text))) {
    add(match[1])
  }
  const destructureRe = /\{([^{}]*)\}\s*=\s*[\s\S]{0,120}?\.dataset\b/g
  while ((match = destructureRe.exec(text))) {
    for (const part of match[1].split(',')) {
      const name = part.split(':')[0].trim()
      if (/^[A-Za-z0-9_$]+$/.test(name)) {
        add(name)
      }
    }
  }
  const aliasRe = /(?:const|let|var)\s+([A-Za-z0-9_$]+)\s*=\s*\(?[\s\S]{0,160}?\.dataset\b[\s\S]{0,120}?\|\|/g
  while ((match = aliasRe.exec(text))) {
    const alias = escapeRegExp(match[1])
    const aliasDot = new RegExp(`\\b${alias}\\s*(?:\\?\\.|\\.)\\s*([A-Za-z0-9_$]+)`, 'g')
    let inner
    while ((inner = aliasDot.exec(text))) {
      add(inner[1])
    }
    const aliasBracket = new RegExp(`\\b${alias}\\s*(?:\\?\\.)?\\[\\s*['"]([A-Za-z0-9_$]+)['"]\\s*\\]`, 'g')
    while ((inner = aliasBracket.exec(text))) {
      add(inner[1])
    }
  }
  return keys
}

// wxml 与同目录 ts 一起校验，返回问题描述数组（空数组表示通过）。
function checkWxmlDataset(wxml, ts) {
  const problems = []
  const elements = extractDatasetBindings(wxml)
  const tsText = String(ts || '')

  // 每个处理函数可用的 dataset 字段：绑定到同一处理函数的所有元素取并集
  const handlerKeys = {}
  for (const el of elements) {
    for (const handler of el.handlers) {
      if (!handlerKeys[handler]) {
        handlerKeys[handler] = new Set()
      }
      el.dataKeys.forEach(key => handlerKeys[handler].add(key))
    }
  }
  const reported = {}
  for (const handler of Object.keys(handlerKeys)) {
    const body = findHandlerBody(tsText, handler)
    if (!body) {
      // 处理函数缺失由 wxml-refs（第 5.5 节）负责报告
      continue
    }
    for (const key of extractDatasetReads(body)) {
      if (handlerKeys[handler].has(key)) {
        continue
      }
      const sig = handler + '.' + key
      if (reported[sig]) {
        continue
      }
      reported[sig] = true
      problems.push(
        `事件处理函数 ${handler} 读取的 dataset.${key} 在绑定它的元素上没有对应的 data-${toKebab(key)} 属性`
      )
    }
  }

  // 反向：每个 data-* 属性都必须在当前页面/组件的 TS 中被读取过
  const allReads = extractDatasetReads(tsText)
  const seen = {}
  for (const el of elements) {
    el.dataKeys.forEach((key, index) => {
      if (seen[key]) {
        return
      }
      seen[key] = true
      if (!allReads.has(key)) {
        problems.push(
          `<${el.tag}> 的 ${el.dataAttrs[index]} 属性（dataset.${key}）在对应 TS 中从未被读取`
        )
      }
    })
  }
  return problems
}

module.exports = {
  extractDatasetBindings,
  findHandlerBody,
  extractDatasetReads,
  checkWxmlDataset
}
