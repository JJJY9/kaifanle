/**
 * 页面选择器查询与 WXML 节点静态一致性校验纯函数
 * （供 scripts/check-project.js 与单测共用）：
 * - 正向：页面/组件 TS 里 createSelectorQuery 链上的 .select('...') / .selectAll('...')
 *   与 selectComponent('...') / selectAllComponents('...') 的字面量选择器，其中的
 *   #id 必须在同目录 WXML 里有对应的静态 id 属性、.class 必须出现在某个 class 属性里
 *   （含 {{ }} 表达式里的字符串分支），带标签名的部分要求命中的节点标签一致；
 *   选中的节点是 <canvas> 时必须带 type="2d"——否则 fields({ node: true }) 拿不到
 *   节点，海报生成只提示「画布还没准备好」，运行时不会报错；
 * - 反向：WXML 里带静态 id 的 <canvas type="2d"> 必须被同目录 TS 的某个选择器选中
 *   （改 id 漏改查询、或删了查询留下死画布）；2d canvas 没有静态 id 也报错；
 * - 跳过注释与字符串里的假调用（模板文本里的 `.select('#x')` 不算），动态选择器 /
 *   `{{ }}` 选择器无法静态校验时跳过；含伪类/属性选择器/combinator 的复杂片段按能
 *   静态确认的部分校验（带 `:` 或 `[` 的片段跳过）。
 */

const wxmlAttrs = require('./wxml-attrs')

function lineAt(text, index) {
  let line = 1
  for (let i = 0; i < index && i < text.length; i++) {
    if (text[i] === '\n') {
      line++
    }
  }
  return line
}

// 选择器查询方法名
const SELECTOR_METHODS = new Set([
  'selectAllComponents',
  'selectComponent',
  'selectAll',
  'select'
])

// 不能直接沿用 ts-data-refs 的掩码：它不识别正则字面量，源码里出现 /"/g 这类
// 含引号的正则会让整份文件的字符串掩码错位（kitchen/index.ts 第 2874 行即如此）。
// 这里自带一个轻量词法扫描：正确跳过行/块注释、单双引号字符串、模板字符串
// （含 ${} 嵌套）、正则字面量，只在真正的代码位置识别 `.select*('...')` 调用。
const REGEX_PRECEDING_CHARS = new Set([
  '(', ',', '=', ':', '[', '!', '&', '|', '?', '{', '}', ';',
  '+', '-', '*', '%', '^', '~', '<', '>', '\n'
])
const REGEX_PRECEDING_WORDS = new Set([
  'return', 'typeof', 'case', 'in', 'of', 'new', 'delete', 'void',
  'throw', 'else', 'do', 'yield', 'await'
])

// 从注释已剥离的源码 text 与等长掩码 masked 中提取选择器字面量调用。
// 返回 [{ kind, selector, line }]；非字符串字面量（变量、拼接、模板插值）跳过。
function extractSelectorCalls(source) {
  const text = String(source || '')
  const n = text.length
  const calls = []
  let hasQuery = false
  let prevChar = ''
  let prevWord = ''

  const skipString = (start, quote) => {
    let i = start + 1
    while (i < n && text[i] !== quote) {
      i += text[i] === '\\' ? 2 : 1
    }
    return Math.min(n, i + 1)
  }

  // 跳过模板字符串（start 指向开头的反引号），${} 里的表达式按代码递归跳过。
  const skipCodeUntilBrace = start => {
    let i = start
    let depth = 1
    let localPrevChar = ''
    let localPrevWord = ''
    while (i < n && depth > 0) {
      const ch = text[i]
      const next = text[i + 1]
      if (ch === '/' && next === '/') {
        while (i < n && text[i] !== '\n') i++
        continue
      }
      if (ch === '/' && next === '*') {
        i += 2
        while (i < n && !(text[i] === '*' && text[i + 1] === '/')) i++
        i = Math.min(n, i + 2)
        continue
      }
      if (ch === "'" || ch === '"') {
        i = skipString(i, ch)
        localPrevChar = ch
        localPrevWord = ''
        continue
      }
      if (ch === '`') {
        i = skipTemplate(i)
        localPrevChar = '`'
        localPrevWord = ''
        continue
      }
      if (ch === '/' && isRegexStart(localPrevChar, localPrevWord)) {
        i = skipRegex(i)
        localPrevChar = '/'
        localPrevWord = ''
        continue
      }
      if (/[A-Za-z_$]/.test(ch)) {
        const startWord = i
        while (i < n && /[\w$]/.test(text[i])) i++
        localPrevWord = text.slice(startWord, i)
        localPrevChar = 'a'
        continue
      }
      if (ch === '{') {
        depth++
      } else if (ch === '}') {
        depth--
      }
      if (!/\s/.test(ch)) {
        localPrevChar = ch
        localPrevWord = ''
      }
      i++
    }
    return i
  }

  const skipTemplate = start => {
    let i = start + 1
    while (i < n) {
      const ch = text[i]
      if (ch === '\\') {
        i += 2
        continue
      }
      if (ch === '`') {
        return i + 1
      }
      if (ch === '$' && text[i + 1] === '{') {
        i = skipCodeUntilBrace(i + 2)
        continue
      }
      i++
    }
    return n
  }

  const skipRegex = start => {
    let i = start + 1
    let inClass = false
    while (i < n) {
      const ch = text[i]
      if (ch === '\\') {
        i += 2
        continue
      }
      if (ch === '\n') {
        return i
      }
      if (ch === '[') {
        inClass = true
      } else if (ch === ']') {
        inClass = false
      } else if (ch === '/' && !inClass) {
        i++
        while (i < n && /[a-z]/i.test(text[i])) i++
        return i
      }
      i++
    }
    return n
  }

  const isRegexStart = (pc, pw) => {
    if (!pc) {
      return true
    }
    if (REGEX_PRECEDING_WORDS.has(pw)) {
      return true
    }
    return REGEX_PRECEDING_CHARS.has(pc)
  }

  let i = 0
  while (i < n) {
    const ch = text[i]
    const next = text[i + 1]
    if (ch === '/' && next === '/') {
      while (i < n && text[i] !== '\n') i++
      continue
    }
    if (ch === '/' && next === '*') {
      i += 2
      while (i < n && !(text[i] === '*' && text[i + 1] === '/')) i++
      i = Math.min(n, i + 2)
      continue
    }
    if (ch === "'" || ch === '"') {
      i = skipString(i, ch)
      prevChar = ch
      prevWord = ''
      continue
    }
    if (ch === '`') {
      i = skipTemplate(i)
      prevChar = '`'
      prevWord = ''
      continue
    }
    if (ch === '/' && isRegexStart(prevChar, prevWord)) {
      i = skipRegex(i)
      prevChar = '/'
      prevWord = ''
      continue
    }
    if (ch === '.' && text[i + 1] !== '.') {
      let j = i + 1
      while (j < n && /\s/.test(text[j])) j++
      const idStart = j
      while (j < n && /[\w$]/.test(text[j])) j++
      const name = text.slice(idStart, j)
      if (SELECTOR_METHODS.has(name)) {
        let k = j
        while (k < n && /\s/.test(text[k])) k++
        if (text[k] === '(') {
          k++
          while (k < n && /\s/.test(text[k])) k++
          const quote = text[k]
          if (quote === "'" || quote === '"' || quote === '`') {
            const endQuote = quote === '`' ? skipTemplate(k) : skipString(k, quote)
            const raw = text.slice(k + 1, Math.max(k + 1, endQuote - 1))
            // 字符串拼接的选择器（'#a' + i）无法静态确定，跳过
            let after = endQuote
            while (after < n && /\s/.test(text[after])) after++
            const concat = text[after] === '+' && text[after + 1] !== '+' && text[after + 1] !== '='
            if (
              !concat &&
              raw.trim() &&
              !raw.includes('{{') &&
              !(quote === '`' && raw.includes('${'))
            ) {
              calls.push({ kind: name, selector: raw, line: lineAt(text, i) })
            }
            i = endQuote
            prevChar = quote
            prevWord = ''
            continue
          }
        }
      }
      i = j
      prevChar = 'a'
      prevWord = name
      if (name === 'createSelectorQuery') {
        hasQuery = true
      }
      continue
    }
    if (/[A-Za-z_$]/.test(ch)) {
      const startWord = i
      while (i < n && /[\w$]/.test(text[i])) i++
      prevWord = text.slice(startWord, i)
      if (prevWord === 'createSelectorQuery') {
        hasQuery = true
      }
      prevChar = 'a'
      continue
    }
    if (!/\s/.test(ch)) {
      prevChar = ch
      prevWord = ''
    }
    i++
  }

  // select/selectAll 只认选择器查询链上的调用（文件里得有 createSelectorQuery）
  if (!hasQuery) {
    return calls.filter(c => c.kind === 'selectComponent' || c.kind === 'selectAllComponents')
  }
  return calls
}

// 解析单个选择器串（已按逗号拆分）：返回 [{ tag, id, classes, skip }]
// 只处理后代/子代 combinator 与 #id/.class/tag/`*`；含伪类、属性选择器的片段 skip。
function parseSelectorPart(raw) {
  const part = raw.trim()
  if (!part || part === '*') {
    return { tag: '', id: '', classes: [], skip: true }
  }
  if (part.includes(':') || part.includes('[')) {
    // 伪类/属性选择器片段无法整体静态确认，但其中的 #id 仍计入「被选中」
    const skipId = /#([\w-]+)/.exec(part)
    return { tag: '', id: skipId ? skipId[1] : '', classes: [], skip: true }
  }
  const idMatch = /#([\w-]+)/.exec(part)
  const classes = []
  const classRe = /\.([\w-]+)/g
  let cm
  while ((cm = classRe.exec(part))) {
    classes.push(cm[1])
  }
  const tagMatch = /^([a-zA-Z][\w-]*)/.exec(part)
  return {
    tag: tagMatch ? tagMatch[1] : '',
    id: idMatch ? idMatch[1] : '',
    classes,
    skip: false
  }
}

function parseSelector(selector) {
  const groups = String(selector || '').split(',')
  const parts = []
  for (const group of groups) {
    // combinator：空白、>、+、~、>>>（跨组件后代）
    const pieces = group.split(/\s*>>>\s*|\s*[>+~]\s*|\s+/)
    for (const piece of pieces) {
      if (!piece.trim()) {
        continue
      }
      parts.push(parseSelectorPart(piece))
    }
  }
  return parts
}

// 收集 WXML 里的节点：{ tag, line, id, classes }
function extractWxmlNodes(wxmlSource) {
  const tags = wxmlAttrs.parseWxmlTags(wxmlSource)
  const nodes = []
  for (const tag of tags) {
    let id = ''
    let type = ''
    const classSet = new Set()
    for (const attr of tag.attrs) {
      if (attr.name === 'id' && attr.hasValue && !attr.value.includes('{{')) {
        id = attr.value.trim()
      } else if (attr.name === 'type' && attr.hasValue) {
        type = attr.value.trim()
      } else if (attr.name === 'class' && attr.hasValue) {
        // 静态类名
        for (const token of attr.value.split(/\s+/)) {
          if (!token || /[{}'"?:=]/.test(token)) {
            continue
          }
          classSet.add(token)
        }
        // 表达式里的字符串分支（'a' / "b"）
        const exprRe = /\{\{([\s\S]*?)\}\}/g
        let em
        while ((em = exprRe.exec(attr.value))) {
          const strRe = /(['"])([^'"]+)\1/g
          let sm
          while ((sm = strRe.exec(em[1]))) {
            for (const token of sm[2].split(/\s+/)) {
              if (token) {
                classSet.add(token)
              }
            }
          }
        }
      }
    }
    nodes.push({ tag: tag.name, line: tag.line, id, type, classes: classSet })
  }
  return nodes
}

// 校验 TS 选择器与 WXML 节点的一致性。
// 返回问题描述数组（含行号），无问题时为空数组。
function checkSelectorRefs(tsSource, wxmlSource) {
  const nodes = extractWxmlNodes(wxmlSource)
  const calls = extractSelectorCalls(tsSource)
  const problems = []

  const idMap = new Map()
  for (const node of nodes) {
    if (node.id && !idMap.has(node.id)) {
      idMap.set(node.id, node)
    }
  }
  const allClasses = new Set()
  for (const node of nodes) {
    for (const cls of node.classes) {
      allClasses.add(cls)
    }
  }
  const hasDynamicIds = /<[^>]*\sid\s*=\s*["']\{\{/.test(wxmlAttrs.stripComments(wxmlSource))

  const selectedIds = new Set()
  for (const call of calls) {
    const parts = parseSelector(call.selector)
    for (const part of parts) {
      if (part.skip) {
        if (part.id) {
          selectedIds.add(part.id)
        }
        continue
      }
      if (part.id) {
        selectedIds.add(part.id)
        const node = idMap.get(part.id)
        if (!node) {
          if (!hasDynamicIds) {
            problems.push(
              `第 ${call.line} 行选择器 "${call.selector}" 的 #${part.id} 在 WXML 里找不到对应的静态 id 属性`
            )
          }
          continue
        }
        if (part.tag && part.tag !== node.tag) {
          problems.push(
            `第 ${call.line} 行选择器 "${call.selector}" 期望标签 <${part.tag}>，但 WXML 里 #${part.id} 是 <${node.tag}>`
          )
        }
        if (node.tag === 'canvas' && node.type !== '2d') {
          problems.push(
            `第 ${call.line} 行选择器 "${call.selector}" 选中的 <canvas id="${node.id}"> 缺少 type="2d"，fields({ node: true }) 取不到节点`
          )
        }
      } else if (part.tag && !part.classes.length) {
        if (!nodes.some(n => n.tag === part.tag)) {
          problems.push(
            `第 ${call.line} 行选择器 "${call.selector}" 的标签 <${part.tag}> 在 WXML 里不存在`
          )
        }
      }
      for (const cls of part.classes) {
        if (!allClasses.has(cls)) {
          problems.push(
            `第 ${call.line} 行选择器 "${call.selector}" 的 .${cls} 在 WXML 的 class 属性里找不到`
          )
        }
      }
    }
  }

  // 反向：带静态 id 的 2d canvas 必须被 TS 选中
  if (String(tsSource || '').trim()) {
    for (const node of nodes) {
      if (node.tag === 'canvas' && node.type === '2d') {
        if (!node.id) {
          problems.push(
            `WXML 第 ${node.line} 行 <canvas type="2d"> 缺少静态 id，无法被 createSelectorQuery 选中`
          )
        } else if (!selectedIds.has(node.id)) {
          problems.push(
            `WXML 第 ${node.line} 行 <canvas type="2d" id="${node.id}"> 未被同目录 TS 的选择器选中（死画布或查询漏改）`
          )
        }
      }
    }
  }

  return problems
}

function countCheckedSelectors(tsSource) {
  return extractSelectorCalls(tsSource).length
}

module.exports = {
  extractSelectorCalls,
  parseSelector,
  extractWxmlNodes,
  checkSelectorRefs,
  countCheckedSelectors
}
