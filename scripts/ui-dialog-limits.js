/**
 * 微信弹层 / 提示 API 参数上限静态一致性校验纯函数
 * （供 scripts/check-project.js 与单测共用）：
 * 微信这些接口对参数长度有硬上限，超限时要么整个调用直接失败、要么文案被悄悄截断，
 * 编译与运行时都不报错：
 * - `wx.showActionSheet({ itemList })`：最多 6 项，超出时整个调用直接失败
 *   （第 92 轮厨房批量改分类就是这个问题）；空数组同样弹不出来；
 * - `wx.showModal({ confirmText, cancelText })`：按钮文字最多 4 个字符；
 * - `wx.showToast({ title, icon, duration })`：icon 缺省为 success，带图标
 *   （success / error）时 title 最多显示 7 个汉字；duration 上限 10000ms；
 * - `wx.showLoading({ title })`：title 最多显示 7 个汉字。
 *
 * 只校验能静态确定的取值：字符串/数字字面量、同文件 `const` 常量、数组字面量、
 * `X.concat(...)` 拼接、条件表达式的各个分支；变量引用（let/参数/成员访问）、
 * 模板字符串插值、函数调用结果等动态值一律跳过，宁漏不误报。
 * 展示宽度按微信文案口径折算：非 ASCII 字符记 1，ASCII 字符记 0.5。
 */

const ACTION_SHEET_MAX_ITEMS = 6
const MODAL_BUTTON_MAX_WIDTH = 4
const TOAST_TITLE_MAX_WIDTH = 7
const TOAST_MAX_DURATION = 10000

const REGEX_PRECEDING_CHARS = new Set([
  '(', ',', '=', ':', '[', '!', '&', '|', '?', '{', '}', ';',
  '+', '-', '*', '%', '^', '~', '<', '>', '\n'
])
const REGEX_PRECEDING_WORDS = new Set([
  'return', 'typeof', 'case', 'in', 'of', 'new', 'delete', 'void',
  'throw', 'else', 'do', 'yield', 'await'
])

function lineAt(text, index) {
  let line = 1
  for (let i = 0; i < index && i < text.length; i++) {
    if (text[i] === '\n') {
      line++
    }
  }
  return line
}

// 自带轻量词法扫描，把注释 / 字符串 / 模板（含 ${} 嵌套）/ 正则字面量整段替换为空格
// （保留换行与等长下标）。掩码与原串同下标，结构扫描全走掩码，取值再回原串切片，
// 这样字符串里的括号逗号、注释里的假调用都不会干扰解析。
function maskSource(source) {
  const text = String(source || '')
  const n = text.length
  const out = text.split('')
  const blank = (from, to) => {
    const end = Math.min(to, n)
    for (let k = Math.max(0, from); k < end; k++) {
      if (out[k] !== '\n' && out[k] !== '\r') {
        out[k] = ' '
      }
    }
  }

  function skipString(start, quote) {
    let j = start + 1
    while (j < n && text[j] !== quote) {
      if (text[j] === '\\') {
        j += 2
        continue
      }
      if (text[j] === '\n') {
        break
      }
      j++
    }
    return Math.min(n, j + 1)
  }

  function skipRegex(start) {
    let j = start + 1
    let inClass = false
    while (j < n) {
      const ch = text[j]
      if (ch === '\\') {
        j += 2
        continue
      }
      if (ch === '\n') {
        return j
      }
      if (ch === '[') {
        inClass = true
      } else if (ch === ']') {
        inClass = false
      } else if (ch === '/' && !inClass) {
        j++
        while (j < n && /[a-z]/i.test(text[j])) j++
        return j
      }
      j++
    }
    return n
  }

  function skipTemplate(start) {
    let j = start + 1
    while (j < n) {
      const ch = text[j]
      if (ch === '\\') {
        j += 2
        continue
      }
      if (ch === '`') {
        return j + 1
      }
      if (ch === '$' && text[j + 1] === '{') {
        j = skipCodeUntilBrace(j + 2)
        continue
      }
      j++
    }
    return n
  }

  function skipCodeUntilBrace(start) {
    let j = start
    let depth = 1
    while (j < n && depth > 0) {
      const ch = text[j]
      const next = text[j + 1]
      if (ch === '/' && next === '/') {
        while (j < n && text[j] !== '\n') j++
        continue
      }
      if (ch === '/' && next === '*') {
        j += 2
        while (j < n && !(text[j] === '*' && text[j + 1] === '/')) j++
        j = Math.min(n, j + 2)
        continue
      }
      if (ch === "'" || ch === '"') {
        j = skipString(j, ch)
        continue
      }
      if (ch === '`') {
        j = skipTemplate(j)
        continue
      }
      if (ch === '{') {
        depth++
      } else if (ch === '}') {
        depth--
      }
      j++
    }
    return j
  }

  function isRegexStart(pc, pw) {
    if (!pc) {
      return true
    }
    if (REGEX_PRECEDING_WORDS.has(pw)) {
      return true
    }
    return REGEX_PRECEDING_CHARS.has(pc)
  }

  let i = 0
  let prevChar = ''
  let prevWord = ''
  while (i < n) {
    const ch = text[i]
    const next = text[i + 1]
    if (ch === '/' && next === '/') {
      const start = i
      while (i < n && text[i] !== '\n') i++
      blank(start, i)
      continue
    }
    if (ch === '/' && next === '*') {
      const start = i
      i += 2
      while (i < n && !(text[i] === '*' && text[i + 1] === '/')) i++
      i = Math.min(n, i + 2)
      blank(start, i)
      continue
    }
    if (ch === "'" || ch === '"') {
      const end = skipString(i, ch)
      blank(i, end)
      i = end
      prevChar = ch
      prevWord = ''
      continue
    }
    if (ch === '`') {
      const end = skipTemplate(i)
      blank(i, end)
      i = end
      prevChar = '`'
      prevWord = ''
      continue
    }
    if (ch === '/' && isRegexStart(prevChar, prevWord)) {
      const end = skipRegex(i)
      blank(i, end)
      i = end
      prevChar = '/'
      prevWord = ''
      continue
    }
    if (/[A-Za-z_$]/.test(ch)) {
      const startWord = i
      while (i < n && /[\w$]/.test(text[i])) i++
      prevWord = text.slice(startWord, i)
      prevChar = 'a'
      continue
    }
    if (!/\s/.test(ch)) {
      prevChar = ch
      prevWord = ''
    }
    i++
  }
  return out.join('')
}

// 解析从 braceIndex（指向 '{'）开始的对象字面量的顶层属性。
// 返回 { props: { key: { text, line } }, end }；只收 `key: value` 形式的属性，
// 简写属性与展开（...x）忽略。
function parseObjectProps(masked, raw, braceIndex) {
  const n = masked.length
  const props = {}
  const segments = []
  let i = braceIndex + 1
  let depth = 0
  let segStart = i
  while (i < n) {
    const ch = masked[i]
    if (ch === '(' || ch === '[' || ch === '{') {
      depth++
      i++
      continue
    }
    if (ch === ')' || ch === ']' || ch === '}') {
      if (depth === 0 && ch === '}') {
        segments.push([segStart, i])
        i++
        return finish(i)
      }
      depth--
      i++
      continue
    }
    if (depth === 0 && ch === ',') {
      segments.push([segStart, i])
      segStart = i + 1
      i++
      continue
    }
    i++
  }
  segments.push([segStart, n])

  function finish(end) {
    for (const [s, e] of segments) {
      let d = 0
      let colon = -1
      for (let k = s; k < e; k++) {
        const c = masked[k]
        if (c === '(' || c === '[' || c === '{') {
          d++
        } else if (c === ')' || c === ']' || c === '}') {
          d--
        } else if (c === ':' && d === 0) {
          colon = k
          break
        }
      }
      if (colon < 0) {
        // 简写属性（{ icon }）：值就是同名标识符，记为动态形态按标识符解析
        const rawSeg = raw.slice(s, e).trim()
        if (/^[A-Za-z_$][\w$]*$/.test(rawSeg)) {
          props[rawSeg] = { text: rawSeg, shorthand: true, line: lineAt(raw, s) }
        }
        continue
      }
      const rawKey = raw.slice(s, colon).trim()
      const key = rawKey.replace(/^(['"])([\s\S]*)\1$/, '$2').trim()
      if (!/^[A-Za-z_$][\w$]*$/.test(key)) {
        continue
      }
      let vs = colon + 1
      while (vs < e && /\s/.test(raw[vs])) vs++
      let ve = e
      while (ve > vs && /\s/.test(raw[ve - 1])) ve--
      const valueText = raw.slice(vs, ve)
      if (!valueText) {
        continue
      }
      props[key] = { text: valueText, line: lineAt(raw, vs) }
    }
    return { props, end }
  }
}

// 提取同文件里的 `const NAME = <init>` 声明（同名多处声明都收集）。
// init 扫描到顶层分号或换行为止——多行数组/对象字面量在括号内照常跨行。
function extractConstInitializers(source) {
  const raw = String(source || '')
  const masked = maskSource(raw)
  const map = new Map()
  const re = /\bconst\s+([A-Za-z_$][\w$]*)\s*(?::[^=\n;]*)?=/g
  let m
  while ((m = re.exec(masked))) {
    const name = m[1]
    const start = m.index + m[0].length
    let j = start
    let depth = 0
    while (j < masked.length) {
      const ch = masked[j]
      if (ch === '(' || ch === '[' || ch === '{') {
        depth++
      } else if (ch === ')' || ch === ']' || ch === '}') {
        if (depth === 0) {
          break
        }
        depth--
      }
      if (depth === 0 && (ch === ';' || ch === '\n')) {
        break
      }
      j++
    }
    const init = raw.slice(start, j).trim()
    if (!init) {
      continue
    }
    if (!map.has(name)) {
      map.set(name, [])
    }
    map.get(name).push(init)
  }
  return map
}

function stripTypeAssertion(expr) {
  return String(expr || '')
    .replace(/\s+as\s+(?:const|any|[A-Za-z_$][\w$<>,.\s|[\]]*)$/, '')
    .trim()
}

function unwrapParens(expr) {
  let s = String(expr || '').trim()
  for (;;) {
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
          if (depth === 0 && i < masked.length - 1 && masked.slice(i + 1).trim() !== '') {
            wraps = false
            break
          }
        }
      }
      if (wraps && depth === 0) {
        s = s.slice(1, -1).trim()
        continue
      }
    }
    return s
  }
}

function parseStringLiteral(expr) {
  const s = stripTypeAssertion(unwrapParens(expr))
  if (s.length < 2) {
    return null
  }
  const q = s[0]
  if (q !== "'" && q !== '"' && q !== '`') {
    return null
  }
  let i = 1
  let content = ''
  while (i < s.length) {
    const ch = s[i]
    if (ch === '\\') {
      const nx = s[i + 1]
      if (nx === 'n') {
        content += '\n'
      } else if (nx === 't') {
        content += '\t'
      } else if (nx !== undefined) {
        content += nx
      }
      i += 2
      continue
    }
    if (ch === q) {
      if (i !== s.length - 1) {
        return null
      }
      return content
    }
    if (q === '`' && ch === '$' && s[i + 1] === '{') {
      return null
    }
    content += ch
    i++
  }
  return null
}

// 顶层三目表达式拆分（跳过 ?. / ?? / 括号里的 ?:），失败返回 null。
function splitTernary(expr) {
  const masked = maskSource(expr)
  let depth = 0
  let q = -1
  for (let i = 0; i < masked.length; i++) {
    const c = masked[i]
    if (c === '(' || c === '[' || c === '{') {
      depth++
    } else if (c === ')' || c === ']' || c === '}') {
      depth--
    } else if (c === '?' && depth === 0) {
      const nx = masked[i + 1]
      const pv = masked[i - 1]
      if (nx === '.' || nx === '?' || pv === '?') {
        continue
      }
      q = i
      break
    }
  }
  if (q < 0) {
    return null
  }
  let d = 0
  let nested = 0
  let colon = -1
  for (let i = q + 1; i < masked.length; i++) {
    const c = masked[i]
    if (c === '(' || c === '[' || c === '{') {
      d++
    } else if (c === ')' || c === ']' || c === '}') {
      d--
    } else if (d === 0 && c === '?') {
      const nx = masked[i + 1]
      const pv = masked[i - 1]
      if (nx === '.' || nx === '?' || pv === '?') {
        continue
      }
      nested++
    } else if (d === 0 && c === ':') {
      if (nested === 0) {
        colon = i
        break
      }
      nested--
    }
  }
  if (colon < 0) {
    return null
  }
  return {
    test: expr.slice(0, q).trim(),
    consequent: expr.slice(q + 1, colon).trim(),
    alternate: expr.slice(colon + 1).trim()
  }
}

// 按顶层逗号拆分表达式片段（空片段剔除）。
function splitTopLevelCommas(text) {
  const raw = String(text || '')
  const masked = maskSource(raw)
  const parts = []
  let depth = 0
  let start = 0
  for (let i = 0; i < masked.length; i++) {
    const c = masked[i]
    if (c === '(' || c === '[' || c === '{') {
      depth++
    } else if (c === ')' || c === ']' || c === '}') {
      depth--
    } else if (c === ',' && depth === 0) {
      parts.push(raw.slice(start, i))
      start = i + 1
    }
  }
  parts.push(raw.slice(start))
  return parts.map(p => p.trim()).filter(p => p !== '')
}

function resolveStringValues(expr, consts, seen = new Set(), depth = 0) {
  if (depth > 8) {
    return null
  }
  const s = stripTypeAssertion(unwrapParens(expr))
  if (!s) {
    return null
  }
  const lit = parseStringLiteral(s)
  if (lit !== null) {
    return [lit]
  }
  const tern = splitTernary(s)
  if (tern) {
    const a = resolveStringValues(tern.consequent, consts, seen, depth + 1)
    const b = resolveStringValues(tern.alternate, consts, seen, depth + 1)
    if (!a || !b) {
      return null
    }
    return a.concat(b)
  }
  if (/^[A-Za-z_$][\w$]*$/.test(s)) {
    if (seen.has(s)) {
      return null
    }
    const inits = consts.get(s)
    if (!inits) {
      return null
    }
    const nextSeen = new Set(seen)
    nextSeen.add(s)
    const out = []
    for (const init of inits) {
      const vals = resolveStringValues(init, consts, nextSeen, depth + 1)
      if (!vals) {
        return null
      }
      for (const v of vals) {
        out.push(v)
      }
    }
    return out
  }
  return null
}

// 数组字面量的元素个数；含展开（...x）或结构无法确认时返回 null。
function arrayLiteralCount(expr) {
  const s = String(expr || '').trim()
  const masked = maskSource(s)
  let start = 0
  while (start < masked.length && /\s/.test(masked[start])) start++
  if (masked[start] !== '[') {
    return null
  }
  let depth = 0
  let segStart = start + 1
  const segments = []
  for (let i = start + 1; i < masked.length; i++) {
    const c = masked[i]
    if (c === '(' || c === '[' || c === '{') {
      depth++
    } else if (c === ')' || c === '}') {
      depth--
    } else if (c === ']') {
      if (depth === 0) {
        segments.push(s.slice(segStart, i))
        if (masked.slice(i + 1).trim() !== '') {
          return null
        }
        let count = 0
        for (const seg of segments) {
          const t = seg.trim()
          if (!t) {
            continue
          }
          if (t.startsWith('...')) {
            return null
          }
          count++
        }
        return count
      }
      depth--
    } else if (c === ',' && depth === 0) {
      segments.push(s.slice(segStart, i))
      segStart = i + 1
    }
  }
  return null
}

// 顶层形如 `receiver.concat(a, b, ...)` 且右括号在表达式末尾时拆出 receiver 与实参。
function parseConcatCall(expr) {
  const s = String(expr || '')
  const masked = maskSource(s)
  let depth = 0
  for (let i = 0; i < masked.length; i++) {
    const c = masked[i]
    if (c === '(' || c === '[' || c === '{') {
      depth++
    } else if (c === ')' || c === ']' || c === '}') {
      depth--
    }
    if (depth === 0 && masked.startsWith('.concat(', i)) {
      const open = i + '.concat'.length
      let d = 0
      let close = -1
      for (let k = open; k < masked.length; k++) {
        const cc = masked[k]
        if (cc === '(') {
          d++
        } else if (cc === ')') {
          d--
          if (d === 0) {
            close = k
            break
          }
        }
      }
      if (close < 0 || masked.slice(close + 1).trim() !== '') {
        return null
      }
      const receiver = s.slice(0, i).trim()
      if (!receiver) {
        return null
      }
      const args = splitTopLevelCommas(s.slice(open + 1, close))
      return { receiver, args }
    }
  }
  return null
}

function resolveArrayCounts(expr, consts, seen = new Set(), depth = 0) {
  if (depth > 8) {
    return null
  }
  const s = stripTypeAssertion(unwrapParens(expr))
  if (!s) {
    return null
  }
  if (s[0] === '[') {
    const count = arrayLiteralCount(s)
    return count === null ? null : [count]
  }
  const tern = splitTernary(s)
  if (tern) {
    const a = resolveArrayCounts(tern.consequent, consts, seen, depth + 1)
    const b = resolveArrayCounts(tern.alternate, consts, seen, depth + 1)
    if (!a || !b) {
      return null
    }
    return a.concat(b)
  }
  if (/^[A-Za-z_$][\w$]*$/.test(s)) {
    if (seen.has(s)) {
      return null
    }
    const inits = consts.get(s)
    if (!inits) {
      return null
    }
    const nextSeen = new Set(seen)
    nextSeen.add(s)
    const out = []
    for (const init of inits) {
      const counts = resolveArrayCounts(init, consts, nextSeen, depth + 1)
      if (!counts) {
        return null
      }
      for (const c of counts) {
        out.push(c)
      }
    }
    return out
  }
  const concat = parseConcatCall(s)
  if (concat) {
    const base = resolveArrayCounts(concat.receiver, consts, seen, depth + 1)
    if (!base || !concat.args.length) {
      return null
    }
    let add = 0
    for (const arg of concat.args) {
      const lit = parseStringLiteral(arg)
      if (lit !== null) {
        add += 1
        continue
      }
      const counts = resolveArrayCounts(arg, consts, seen, depth + 1)
      if (counts) {
        add += Math.max.apply(null, counts)
        continue
      }
      const strs = resolveStringValues(arg, consts, seen, depth + 1)
      if (strs) {
        add += 1
        continue
      }
      return null
    }
    return base.map(c => c + add)
  }
  return null
}

// 微信文案展示宽度：非 ASCII 字符记 1，ASCII 字符记 0.5。
function displayWidth(text) {
  let width = 0
  for (const ch of String(text || '')) {
    width += ch.codePointAt(0) > 0x7e ? 1 : 0.5
  }
  return width
}

function extractDialogCalls(source) {
  const raw = String(source || '')
  const masked = maskSource(raw)
  const calls = []
  const re = /\bwx\s*\.\s*(showToast|showLoading|showModal|showActionSheet)\s*\(\s*\{/g
  let m
  while ((m = re.exec(masked))) {
    const brace = m.index + m[0].length - 1
    const parsed = parseObjectProps(masked, raw, brace)
    calls.push({ api: m[1], line: lineAt(raw, m.index), props: parsed.props })
  }
  return calls
}

function countDialogCalls(source) {
  return extractDialogCalls(source).length
}

function checkNumericLimit(prop, max, problems, at, label) {
  if (!prop) {
    return
  }
  const s = stripTypeAssertion(unwrapParens(prop.text))
  if (!/^-?\d+(?:\.\d+)?$/.test(s)) {
    return
  }
  const n = Number(s)
  if (n > max || n < 0) {
    problems.push(
      `${at} ${label} 为 ${s} 毫秒，超出微信允许范围 0~${max} 毫秒（会被截断为上限值）`
    )
  }
}

// 校验同文件里所有弹层 / 提示调用的参数上限。
// 返回问题描述数组（含行号），无问题时为空数组。
function checkDialogLimits(source) {
  const raw = String(source || '')
  const calls = extractDialogCalls(raw)
  if (!calls.length) {
    return []
  }
  const consts = extractConstInitializers(raw)
  const problems = []

  for (const call of calls) {
    const props = call.props
    const at = `第 ${call.line} 行`
    if (call.api === 'showActionSheet') {
      const p = props.itemList
      if (!p) {
        continue
      }
      const counts = resolveArrayCounts(p.text, consts)
      if (!counts) {
        continue
      }
      for (const c of counts) {
        if (c === 0) {
          problems.push(
            `${at} wx.showActionSheet 的 itemList 为空数组，弹层无法弹出`
          )
        } else if (c > ACTION_SHEET_MAX_ITEMS) {
          problems.push(
            `${at} wx.showActionSheet 的 itemList 有 ${c} 项，超过微信上限 ${ACTION_SHEET_MAX_ITEMS} 项（超出时整个调用直接失败，需分页）`
          )
        }
      }
    } else if (call.api === 'showModal') {
      for (const key of ['confirmText', 'cancelText']) {
        const p = props[key]
        if (!p) {
          continue
        }
        const vals = resolveStringValues(p.text, consts)
        if (!vals) {
          continue
        }
        for (const v of vals) {
          const w = displayWidth(v)
          if (w > MODAL_BUTTON_MAX_WIDTH) {
            problems.push(
              `${at} wx.showModal 的 ${key} "${v}" 宽度 ${w}，超过微信上限 ${MODAL_BUTTON_MAX_WIDTH} 个字符（会被截断）`
            )
          }
        }
      }
    } else if (call.api === 'showToast') {
      // icon 缺省为 success
      let icons = ['success']
      if (props.icon) {
        icons = resolveStringValues(props.icon.text, consts)
      }
      if (icons && props.title) {
        const hasIcon = icons.some(i => i === 'success' || i === 'error')
        if (hasIcon) {
          const vals = resolveStringValues(props.title.text, consts)
          if (vals) {
            for (const v of vals) {
              const w = displayWidth(v)
              if (w > TOAST_TITLE_MAX_WIDTH) {
                problems.push(
                  `${at} wx.showToast 带图标时 title 最多显示 ${TOAST_TITLE_MAX_WIDTH} 个汉字，当前 "${v}" 宽度 ${w}（需改 icon: 'none' 或缩短文案）`
                )
              }
            }
          }
        }
      }
      checkNumericLimit(
        props.duration,
        TOAST_MAX_DURATION,
        problems,
        at,
        'wx.showToast 的 duration'
      )
    } else if (call.api === 'showLoading') {
      const p = props.title
      if (!p) {
        continue
      }
      const vals = resolveStringValues(p.text, consts)
      if (!vals) {
        continue
      }
      for (const v of vals) {
        const w = displayWidth(v)
        if (w > TOAST_TITLE_MAX_WIDTH) {
          problems.push(
            `${at} wx.showLoading 的 title 最多显示 ${TOAST_TITLE_MAX_WIDTH} 个汉字，当前 "${v}" 宽度 ${w}`
          )
        }
      }
    }
  }

  return problems
}

module.exports = {
  ACTION_SHEET_MAX_ITEMS,
  MODAL_BUTTON_MAX_WIDTH,
  TOAST_TITLE_MAX_WIDTH,
  TOAST_MAX_DURATION,
  maskSource,
  displayWidth,
  parseStringLiteral,
  extractConstInitializers,
  extractDialogCalls,
  countDialogCalls,
  checkDialogLimits,
  lineAt,
  parseObjectProps
}
