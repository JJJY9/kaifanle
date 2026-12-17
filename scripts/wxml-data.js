/**
 * WXML 模板表达式与页面/组件数据字段一致性校验的纯函数
 * （供 scripts/check-project.js 与单测共用）：
 * - 扫描 WXML 中所有 {{ }} 表达式（跳过注释、字符串字面量、属性访问后半段、
 *   对象字面量键名与关键字），提取其中引用的顶层标识符；
 * - 每个标识符必须能在同目录 TS 的数据定义里找到对应字段：
 *   data / properties 对象字面量的顶层键、setData({...}) 字面量键（含 'a.b' 形式的路径首段）、
 *   const/let/var 对象字面量键、this.data.X = 或 IDENT.X = 赋值；
 *   以及 wx:for 作用域变量（默认 item / index，或 wx:for-item / wx:for-index 自定义名）
 *   与 wxs module 名。
 * - 否则说明模板里的字段在 TS 里从未定义（常见于拼错字段名或删字段漏改模板），
 *   小程序会静默渲染为空，不报任何错。
 */

const KEYWORDS = new Set([
  'true',
  'false',
  'null',
  'undefined',
  'typeof',
  'in',
  'instanceof',
  'new',
  'void',
  'this'
])

function stripWxmlComments(source) {
  return String(source || '').replace(/<!--[\s\S]*?-->/g, '')
}

// 提取所有 {{ }} 表达式的内部文本；花括号按深度配对（表达式里可能有对象字面量），
// 单/双引号字符串内的括号不参与配对。
function extractExpressions(source) {
  const text = stripWxmlComments(source)
  const out = []
  let i = 0
  while (i < text.length - 1) {
    if (text[i] === '{' && text[i + 1] === '{') {
      let depth = 0
      let j = i + 2
      let quote = null
      while (j < text.length - 1) {
        const ch = text[j]
        if (quote) {
          if (ch === '\\') {
            j += 2
            continue
          }
          if (ch === quote) {
            quote = null
          }
        } else if (ch === "'" || ch === '"') {
          quote = ch
        } else if (ch === '{') {
          depth++
        } else if (ch === '}') {
          if (depth === 0 && text[j + 1] === '}') {
            break
          }
          depth--
        }
        j++
      }
      out.push(text.slice(i + 2, j))
      i = j + 2
    } else {
      i++
    }
  }
  return out
}

// 提取表达式里的顶层标识符（保持出现顺序、可重复）。
// 跳过：字符串字面量内容、`x.y` 里的 y（前面是点号）、对象字面量键名（`{ k:` / `, k:`）与关键字。
function extractIdentifiers(expression) {
  const cleaned = String(expression || '').replace(
    /'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"/g,
    ' '
  )
  const ids = []
  const re = /(^|[^A-Za-z0-9_$.])([A-Za-z_$][A-Za-z0-9_$]*)/g
  let match
  while ((match = re.exec(cleaned))) {
    const name = match[2]
    if (KEYWORDS.has(name)) {
      continue
    }
    let k = re.lastIndex
    while (cleaned[k] === ' ') {
      k++
    }
    if (cleaned[k] === ':') {
      // 只有位于 { 或 , 之后的 `name:` 才是对象键；三元表达式 `a ? b : c` 里的 b 仍算引用
      let p = match.index + match[1].length - 1
      while (p >= 0 && /\s/.test(cleaned[p])) {
        p--
      }
      if (p < 0 || cleaned[p] === '{' || cleaned[p] === ',') {
        continue
      }
    }
    ids.push(name)
  }
  return ids
}

// 模板作用域内可用的变量名：wx:for 默认 item / index、自定义 wx:for-item / wx:for-index、wxs module。
function collectScopeVars(source) {
  const text = stripWxmlComments(source)
  const vars = new Set(['item', 'index'])
  let match
  const forRe = /wx:for-(?:item|index)\s*=\s*["']([^"']+)["']/g
  while ((match = forRe.exec(text))) {
    vars.add(match[1].trim())
  }
  const wxsRe = /<wxs[^>]*module\s*=\s*["']([^"']+)["']/g
  while ((match = wxsRe.exec(text))) {
    vars.add(match[1].trim())
  }
  return vars
}

function stripLeadingComments(text) {
  let t = String(text || '').trim()
  for (;;) {
    if (t.indexOf('//') === 0) {
      const nl = t.indexOf('\n')
      t = nl < 0 ? '' : t.slice(nl + 1).trim()
      continue
    }
    if (t.indexOf('/*') === 0) {
      const end = t.indexOf('*/')
      t = end < 0 ? '' : t.slice(end + 2).trim()
      continue
    }
    break
  }
  return t
}

// 对象字面量单个顶层成员片段 -> 键名（'a.b' / "a" / a / 简写 a）。
function addKeyFromSegment(segment, keys) {
  const s = stripLeadingComments(segment)
  if (!s) {
    return
  }
  const km = s.match(
    /^(?:async\s+)?(?:['"]([^'"]+)['"]|([A-Za-z_$][\w$]*))\s*[:(,]/
  )
  if (km) {
    keys.add((km[1] || km[2]).split('.')[0].split('[')[0])
  } else if (/^[A-Za-z_$][\w$]*\s*$/.test(s)) {
    keys.add(s)
  }
}

// 从 openIdx 处的 '{' 开始按深度扫描对象字面量，返回各顶层成员片段与闭合位置。
// 跳过字符串与注释内的括号。
function parseObjectSegments(ts, openIdx) {
  let depth = 0
  let quote = null
  let j = openIdx
  let topStart = openIdx + 1
  const segs = []
  while (j < ts.length) {
    const ch = ts[j]
    if (quote) {
      if (ch === '\\') {
        j += 2
        continue
      }
      if (ch === quote) {
        quote = null
      }
    } else if (ch === "'" || ch === '"' || ch === '`') {
      quote = ch
    } else if (ch === '/' && ts[j + 1] === '/') {
      const nl = ts.indexOf('\n', j)
      j = nl < 0 ? ts.length : nl
      continue
    } else if (ch === '/' && ts[j + 1] === '*') {
      const end = ts.indexOf('*/', j)
      j = end < 0 ? ts.length : end + 2
      continue
    } else if (ch === '{' || ch === '(' || ch === '[') {
      depth++
    } else if (ch === '}' || ch === ')' || ch === ']') {
      depth--
      if (depth === 0) {
        segs.push(ts.slice(topStart, j))
        return [segs, j]
      }
    } else if (ch === ',' && depth === 1) {
      segs.push(ts.slice(topStart, j))
      topStart = j + 1
    }
    j++
  }
  segs.push(ts.slice(topStart))
  return [segs, ts.length]
}

// 整行注释替换为空白，避免注释掉的 `data: {...}` 被当成真实定义。
// 只处理整行注释（行首 // 或 *），不冒险解析字符串/正则里的行内 //。
function blankOutLineComments(source) {
  return String(source || '')
    .split('\n')
    .map(line => (/^\s*(?:\/\/|\*|\/\*)/.test(line) ? '' : line))
    .join('\n')
}

// 收集 TS 里静态可确认的页面/组件数据字段。
function collectTsDefined(tsSource) {
  const ts = blankOutLineComments(tsSource)
  const keys = new Set()
  let match
  for (const field of ['data', 'properties']) {
    const re = new RegExp(`\\b${field}\\s*:\\s*\\{`, 'g')
    while ((match = re.exec(ts))) {
      const openIdx = match.index + match[0].length - 1
      const [segs, end] = parseObjectSegments(ts, openIdx)
      segs.forEach(seg => addKeyFromSegment(seg, keys))
      re.lastIndex = end
    }
  }
  const setDataRe = /setData\s*\(\s*/g
  while ((match = setDataRe.exec(ts))) {
    const j = match.index + match[0].length
    if (ts[j] === '{') {
      const [segs] = parseObjectSegments(ts, j)
      segs.forEach(seg => addKeyFromSegment(seg, keys))
    }
  }
  const literalRe = /\b(?:const|let|var)\s+[A-Za-z_$][\w$]*[^=\n]*=\s*\{/g
  while ((match = literalRe.exec(ts))) {
    const openIdx = match.index + match[0].length - 1
    const [segs, end] = parseObjectSegments(ts, openIdx)
    segs.forEach(seg => addKeyFromSegment(seg, keys))
    literalRe.lastIndex = end
  }
  const assignRe = /(?:this\.data|[A-Za-z_$][\w$]*)\.([A-Za-z_$][\w$]*)\s*=(?!=)|this\.data\[['"]([^'"]+)['"]\]\s*=(?!=)/g
  while ((match = assignRe.exec(ts))) {
    keys.add(match[1] || match[2])
  }
  return keys
}

// 返回问题描述数组（空数组表示通过）。
function checkWxmlData(wxmlSource, tsSource, options) {
  const opts = options || {}
  const scope =
    opts.scope instanceof Set ? opts.scope : collectScopeVars(wxmlSource)
  const defined =
    opts.defined instanceof Set ? opts.defined : collectTsDefined(tsSource)
  const missing = []
  const seen = new Set()
  for (const expr of extractExpressions(wxmlSource)) {
    for (const id of extractIdentifiers(expr)) {
      if (scope.has(id) || defined.has(id) || seen.has(id)) {
        continue
      }
      seen.add(id)
      missing.push(`模板引用了 {{${id}}}，但 TS 数据里没有定义该字段`)
    }
  }
  return missing
}

module.exports = {
  extractExpressions,
  extractIdentifiers,
  collectScopeVars,
  collectTsDefined,
  checkWxmlData,
  blankOutLineComments,
  parseObjectSegments,
  addKeyFromSegment
}
