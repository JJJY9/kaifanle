/**
 * 订阅消息模板 ID 与通知数据静态一致性校验纯函数
 * （供 scripts/check-project.js 与单测共用）：
 * - 客户端 miniprogram/config.ts 的 TEMPLATE_ORDER_STATUS / TEMPLATE_NEW_ORDER
 *   与云函数 cloudfunctions/api/templates.js 的 ORDER_STATUS_TEMPLATE_ID /
 *   NEW_ORDER_TEMPLATE_ID 是两份手工同步的模板 ID。不一致时客户端拉起的是 A 模板
 *   的订阅授权、云端却按 B 模板发送，微信返回 43101 被 sendSubscribe 的 catch
 *   静默吞掉，通知全部丢失且无任何报错；单侧为空同样是断链（客户端从不拉起授权
 *   或云端不发）；非空 ID 须符合微信模板 ID 字符集（字母数字与 - _，20 位以上）。
 * - 云函数 index.js 通过 tpl.<member> 使用 templates.js 的导出，member 必须是
 *   templates.js module.exports 的键，导出的成员也必须被使用（死导出报错）；
 * - sendSubscribe 调用的模板 ID 常量与数据构造函数必须成对（newOrderData ↔
 *   NEW_ORDER_TEMPLATE_ID，orderStatusData ↔ ORDER_STATUS_TEMPLATE_ID），张冠
 *   李戴时字段与模板不匹配，整条发送被微信以 47003 拒绝；
 * - 数据构造函数返回对象里每个键必须是「微信字段关键字 + 序号」（thing1 /
 *   time16 等）且值为 { value: ... }，重复键报错——格式不对发送同样被拒；
 * - 客户端 wx.requestSubscribeMessage 的 tmplIds 必须只引用 config.ts 声明的
 *   模板常量（不得写字面量或临时变量，否则与云端 ID 的同步关系断裂），
 *   res[KEY] === 'accept' 的 KEY 必须与订阅的常量一致，config.ts 里的模板常量
 *   也必须至少被一个页面用于拉起订阅（死常量报错）。
 */

const REGEX_PRECEDING_CHARS = new Set([
  '(', ',', '=', ':', '[', '!', '&', '|', '?', '{', '}', ';',
  '+', '-', '*', '%', '^', '~', '<', '>', '\n'
])
const REGEX_PRECEDING_WORDS = new Set([
  'return', 'typeof', 'case', 'in', 'of', 'new', 'delete', 'void',
  'throw', 'else', 'do', 'yield', 'await'
])

const CLIENT_CONFIG = 'miniprogram/config.ts'
const CLOUD_TEMPLATES = 'cloudfunctions/api/templates.js'
const CLOUD_INDEX = 'cloudfunctions/api/index.js'

// 客户端配置常量 ↔ 云端常量
const TEMPLATE_PAIRS = [
  {
    key: 'ORDER_STATUS',
    clientName: 'TEMPLATE_ORDER_STATUS',
    cloudName: 'ORDER_STATUS_TEMPLATE_ID'
  },
  {
    key: 'NEW_ORDER',
    clientName: 'TEMPLATE_NEW_ORDER',
    cloudName: 'NEW_ORDER_TEMPLATE_ID'
  }
]
const CLIENT_TEMPLATE_NAMES = TEMPLATE_PAIRS.map(pair => pair.clientName)
const TEMPLATE_ID_PATTERN = /^[A-Za-z0-9_-]{20,}$/

// 微信订阅消息字段关键字（模板字段名 = 关键字 + 序号，如 thing1 / time16）
const FIELD_KEYWORDS = [
  'thing', 'number', 'letter', 'symbol', 'character_string', 'time', 'date',
  'amount', 'phone_number', 'name', 'phrase', 'car_number', 'const'
]
const FIELD_KEY_PATTERN = new RegExp(
  '^(?:' + FIELD_KEYWORDS.join('|') + ')\\d+$'
)

// 数据构造函数 ↔ 模板 ID 常量
const DATA_TEMPLATE_PAIRS = {
  newOrderData: 'NEW_ORDER_TEMPLATE_ID',
  orderStatusData: 'ORDER_STATUS_TEMPLATE_ID'
}

// 把行/块注释替换成等长空白（保留换行与行号），字符串/模板/正则原样保留，
// 避免注释里被注释掉的常量声明或调用被误算。
function maskComments(source) {
  const text = String(source || '')
  const n = text.length
  let out = ''
  let i = 0
  let prevChar = ''
  let prevWord = ''

  const isRegexStart = () => {
    if (!prevChar) {
      return true
    }
    if (REGEX_PRECEDING_WORDS.has(prevWord)) {
      return true
    }
    return REGEX_PRECEDING_CHARS.has(prevChar)
  }

  while (i < n) {
    const ch = text[i]
    const next = text[i + 1]
    if (ch === '/' && next === '/') {
      while (i < n && text[i] !== '\n') {
        out += ' '
        i++
      }
      continue
    }
    if (ch === '/' && next === '*') {
      out += '  '
      i += 2
      while (i < n && !(text[i] === '*' && text[i + 1] === '/')) {
        out += text[i] === '\n' ? '\n' : ' '
        i++
      }
      if (i < n) {
        out += '  '
        i += 2
      }
      continue
    }
    if (ch === "'" || ch === '"') {
      const quote = ch
      out += ch
      i++
      while (i < n && text[i] !== quote && text[i] !== '\n') {
        if (text[i] === '\\' && i + 1 < n) {
          out += text[i] + text[i + 1]
          i += 2
          continue
        }
        out += text[i]
        i++
      }
      if (i < n && text[i] === quote) {
        out += quote
        i++
      }
      prevChar = quote
      prevWord = ''
      continue
    }
    if (ch === '`') {
      out += ch
      i++
      while (i < n && text[i] !== '`') {
        if (text[i] === '\\' && i + 1 < n) {
          out += text[i] + text[i + 1]
          i += 2
          continue
        }
        out += text[i]
        i++
      }
      if (i < n) {
        out += '`'
        i++
      }
      prevChar = '`'
      prevWord = ''
      continue
    }
    if (ch === '/' && isRegexStart()) {
      out += ch
      i++
      let inClass = false
      while (i < n) {
        const c = text[i]
        if (c === '\\' && i + 1 < n) {
          out += c + text[i + 1]
          i += 2
          continue
        }
        if (c === '\n') {
          break
        }
        out += c
        i++
        if (c === '[') {
          inClass = true
        } else if (c === ']') {
          inClass = false
        } else if (c === '/' && !inClass) {
          while (i < n && /[a-z]/i.test(text[i])) {
            out += text[i]
            i++
          }
          break
        }
      }
      prevChar = '/'
      prevWord = ''
      continue
    }
    if (/[A-Za-z_$]/.test(ch)) {
      const start = i
      while (i < n && /[\w$]/.test(text[i])) {
        i++
      }
      const word = text.slice(start, i)
      out += word
      prevChar = 'a'
      prevWord = word
      continue
    }
    out += ch
    if (!/\s/.test(ch)) {
      prevChar = ch
      prevWord = ''
    }
    i++
  }
  return out
}

function escapeRegExp(text) {
  return String(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

// 读取 const NAME [: 类型] = '字符串字面量'（入参为已掩码注释的源码）。
// 返回 { found, literal, value }：found=false 表示没有该赋值；literal=false
// 表示找到了赋值但右侧不是纯字符串字面量（无法静态比对）。
function findStringConst(masked, name) {
  const re = new RegExp(
    '(?:^|[^\\w$.])' +
      escapeRegExp(name) +
      '\\s*(?::\\s*[\\w$<>\\[\\]|\\s,]+)?(?<![=!<>])=(?![=>])\\s*'
  )
  const m = re.exec(masked)
  if (!m) {
    return { found: false, literal: false, value: '' }
  }
  const i = m.index + m[0].length
  const quote = masked[i]
  if (quote !== "'" && quote !== '"' && quote !== '`') {
    return { found: true, literal: false, value: '' }
  }
  let j = i + 1
  let value = ''
  while (j < masked.length && masked[j] !== quote) {
    if (masked[j] === '\\' && j + 1 < masked.length) {
      value += masked[j + 1]
      j += 2
      continue
    }
    if (quote === '`' && masked[j] === '$' && masked[j + 1] === '{') {
      return { found: true, literal: false, value: '' }
    }
    value += masked[j]
    j++
  }
  if (j >= masked.length) {
    return { found: true, literal: false, value: '' }
  }
  return { found: true, literal: true, value }
}

function parseTemplateConstants(clientConfigSource, cloudTemplatesSource) {
  const clientMasked = maskComments(clientConfigSource)
  const cloudMasked = maskComments(cloudTemplatesSource)
  const client = {}
  const cloud = {}
  for (const pair of TEMPLATE_PAIRS) {
    client[pair.key] = findStringConst(clientMasked, pair.clientName)
    cloud[pair.key] = findStringConst(cloudMasked, pair.cloudName)
  }
  return { client, cloud }
}

// 找到与 openIndex 处开括号配对的闭括号下标，跳过字符串里的括号
function findMatching(text, openIndex, openCh, closeCh) {
  let depth = 0
  let i = openIndex
  while (i < text.length) {
    const ch = text[i]
    if (ch === "'" || ch === '"' || ch === '`') {
      const quote = ch
      i++
      while (i < text.length && text[i] !== quote) {
        if (text[i] === '\\') {
          i += 2
        } else {
          i++
        }
      }
      i++
      continue
    }
    if (ch === openCh) {
      depth++
    } else if (ch === closeCh) {
      depth--
      if (depth === 0) {
        return i
      }
    }
    i++
  }
  return -1
}

// 按顶层分隔符切分（跳过字符串与 (), {}, [] 内部）
function splitTopLevel(text, sep) {
  const parts = []
  let depth = 0
  let start = 0
  let i = 0
  while (i < text.length) {
    const ch = text[i]
    if (ch === "'" || ch === '"' || ch === '`') {
      const quote = ch
      i++
      while (i < text.length && text[i] !== quote) {
        if (text[i] === '\\') {
          i += 2
        } else {
          i++
        }
      }
      i++
      continue
    }
    if (ch === '(' || ch === '{' || ch === '[') {
      depth++
    } else if (ch === ')' || ch === '}' || ch === ']') {
      depth--
    } else if (ch === sep && depth === 0) {
      parts.push(text.slice(start, i))
      start = i + 1
    }
    i++
  }
  parts.push(text.slice(start))
  return parts
}

function findTopLevelColon(text) {
  let depth = 0
  let i = 0
  while (i < text.length) {
    const ch = text[i]
    if (ch === "'" || ch === '"' || ch === '`') {
      const quote = ch
      i++
      while (i < text.length && text[i] !== quote) {
        if (text[i] === '\\') {
          i += 2
        } else {
          i++
        }
      }
      i++
      continue
    }
    if (ch === '(' || ch === '{' || ch === '[') {
      depth++
    } else if (ch === ')' || ch === '}' || ch === ']') {
      depth--
    } else if (ch === ':' && depth === 0) {
      return i
    }
    i++
  }
  return -1
}

function normalizeKey(raw) {
  const text = String(raw || '').trim()
  if (
    text.length >= 2 &&
    ((text[0] === "'" && text[text.length - 1] === "'") ||
      (text[0] === '"' && text[text.length - 1] === '"'))
  ) {
    return text.slice(1, -1)
  }
  return text
}

// 解析对象字面量内部顶层条目（入参是不含外层花括号的内部文本）
function parseObjectEntries(inner) {
  const entries = []
  for (const raw of splitTopLevel(inner, ',')) {
    const text = raw.trim()
    if (!text) {
      continue
    }
    if (text.startsWith('...')) {
      entries.push({ key: null, spread: true, value: '' })
      continue
    }
    const colon = findTopLevelColon(text)
    if (colon === -1) {
      entries.push({ key: normalizeKey(text), shorthand: true, value: text })
    } else {
      entries.push({
        key: normalizeKey(text.slice(0, colon)),
        shorthand: false,
        value: text.slice(colon + 1).trim()
      })
    }
  }
  return entries
}

function checkTemplateIds(clientConfigSource, cloudTemplatesSource) {
  const problems = []
  const warnings = []
  const { client, cloud } = parseTemplateConstants(
    clientConfigSource,
    cloudTemplatesSource
  )

  const describe = (entry, name, file, side) => {
    if (!entry.found) {
      problems.push(`${file} 缺少${side}订阅模板常量 ${name}`)
      return false
    }
    if (!entry.literal) {
      problems.push(
        `${file} 的 ${name} 不是字符串字面量，无法与另一侧静态比对（请写成 '模板 ID' 形式）`
      )
      return false
    }
    return true
  }

  for (const pair of TEMPLATE_PAIRS) {
    const c = client[pair.key]
    const s = cloud[pair.key]
    const clientOk = describe(c, pair.clientName, CLIENT_CONFIG, '客户端')
    const cloudOk = describe(s, pair.cloudName, CLOUD_TEMPLATES, '云端')
    if (!clientOk || !cloudOk) {
      continue
    }
    const cv = c.value
    const sv = s.value
    if (!cv && !sv) {
      warnings.push(
        `${pair.clientName} / ${pair.cloudName} 均为空，订阅消息功能处于关闭状态`
      )
      continue
    }
    if (!cv || !sv) {
      problems.push(
        cv
          ? `${CLIENT_CONFIG} 的 ${pair.clientName} 非空但 ${CLOUD_TEMPLATES} 的 ${pair.cloudName} 为空：客户端会拉起授权，云端从不发送`
          : `${CLOUD_TEMPLATES} 的 ${pair.cloudName} 非空但 ${CLIENT_CONFIG} 的 ${pair.clientName} 为空：云端用用户从未授权的模板发送，全部被微信拒绝`
      )
      continue
    }
    const checkFormat = (value, label) => {
      if (!TEMPLATE_ID_PATTERN.test(value)) {
        problems.push(
          `${label} 的模板 ID "${value}" 不符合微信模板 ID 格式（应为 20 位以上字母数字与 - _ 组合）`
        )
      }
    }
    if (cv === sv) {
      checkFormat(
        cv,
        `${CLIENT_CONFIG} ${pair.clientName} / ${CLOUD_TEMPLATES} ${pair.cloudName}`
      )
    } else {
      checkFormat(cv, `${CLIENT_CONFIG} ${pair.clientName}`)
      checkFormat(sv, `${CLOUD_TEMPLATES} ${pair.cloudName}`)
      problems.push(
        `${CLIENT_CONFIG} 的 ${pair.clientName} 与 ${CLOUD_TEMPLATES} 的 ${pair.cloudName} 不一致（客户端 ${cv}，云端 ${sv}）：用户授权的是另一模板，云端发送会全部失败`
      )
    }
  }

  return { problems, warnings }
}

// 解析 templates.js 的 module.exports = { ... } 顶层键
function extractTemplateExports(maskedTemplates) {
  const m = /module\.exports\s*=\s*\{/.exec(maskedTemplates)
  if (!m) {
    return null
  }
  const open = m.index + m[0].length - 1
  const close = findMatching(maskedTemplates, open, '{', '}')
  if (close === -1) {
    return null
  }
  const names = []
  for (const entry of parseObjectEntries(
    maskedTemplates.slice(open + 1, close)
  )) {
    if (entry.spread || !entry.key) {
      continue
    }
    if (/^[A-Za-z_$][\w$]*$/.test(entry.key)) {
      names.push(entry.key)
    }
  }
  return names
}

function extractTemplatesRequire(maskedIndex) {
  const aliases = []
  const destructured = []
  let hasRequire = false
  let unrecognized = false

  const stmtRe =
    /(?:const|let|var)\s+([A-Za-z_$][\w$]*|\{[^}]*\})\s*=\s*require\s*\(\s*(['"])\.\/templates(?:\.js)?\2\s*\)/g
  let m
  let matchedChars = 0
  while ((m = stmtRe.exec(maskedIndex))) {
    hasRequire = true
    matchedChars += m[0].length
    const lhs = m[1].trim()
    if (lhs.startsWith('{')) {
      for (const part of lhs.slice(1, -1).split(',')) {
        const piece = part.trim()
        if (!piece) {
          continue
        }
        const name = piece.split(':').pop().trim()
        if (/^[A-Za-z_$][\w$]*$/.test(name)) {
          destructured.push(name)
        }
      }
    } else {
      aliases.push(lhs)
    }
  }
  const anyRequire = /require\s*\(\s*(['"])\.\/templates(?:\.js)?\1\s*\)/g
  let count = 0
  while (anyRequire.exec(maskedIndex)) {
    count++
  }
  if (count > 0 && !hasRequire) {
    hasRequire = true
    unrecognized = true
  }
  return { aliases, destructured, hasRequire, unrecognized, count }
}

function checkCloudTemplateExports(indexSource, templatesSource) {
  const problems = []
  const warnings = []
  const maskedIndex = maskComments(indexSource)
  const maskedTemplates = maskComments(templatesSource)

  const exports = extractTemplateExports(maskedTemplates)
  if (!exports) {
    problems.push(`${CLOUD_TEMPLATES} 未找到 module.exports = { ... } 导出对象`)
    return { problems, warnings }
  }
  const importInfo = extractTemplatesRequire(maskedIndex)

  const referenced = new Set()
  for (const alias of importInfo.aliases) {
    const re = new RegExp(
      '(?:^|[^\\w$.])' + escapeRegExp(alias) + '(?:\\s*\\.\\s*([A-Za-z_$][\\w$]*)|\\s*\\[\\s*([\'"])([A-Za-z_$][\\w$]*)\\2\\s*\\])',
      'g'
    )
    let m
    while ((m = re.exec(maskedIndex))) {
      referenced.add(m[1] || m[3])
    }
  }
  for (const name of importInfo.destructured) {
    referenced.add(name)
  }
  if (!importInfo.hasRequire && referenced.size === 0) {
    // 没有任何 tpl.xxx 或模板 require：由调用方决定是否告警，这里报死导出
    warnings.push(`${CLOUD_INDEX} 未引用 ./templates`)
  }
  if (importInfo.unrecognized) {
    warnings.push(
      `${CLOUD_INDEX} 对 ./templates 的 require 形式无法解析（仅支持 const tpl = require 或解构），跳过导出使用检查`
    )
    return { problems, warnings }
  }
  if (!importInfo.hasRequire && /(?:^|[^\w$.])tpl\s*[.[]/.test(maskedIndex)) {
    problems.push(
      `${CLOUD_INDEX} 使用了 tpl.* 但没有 const tpl = require('./templates')`
    )
  }
  const exportSet = new Set(exports)
  for (const member of referenced) {
    if (!exportSet.has(member)) {
      problems.push(
        `${CLOUD_INDEX} 引用了 tpl.${member}，但 ${CLOUD_TEMPLATES} 未导出该成员`
      )
    }
  }
  for (const name of exports) {
    if (!referenced.has(name)) {
      problems.push(
        `${CLOUD_TEMPLATES} 导出了 ${name} 但 ${CLOUD_INDEX} 从未使用（死导出）`
      )
    }
  }
  return { problems, warnings }
}

function resolveDataFunction(maskedIndex, dataArg, callIndex) {
  const direct = /^(?:[\w$]+\.)?([A-Za-z_$][\w$]*)\s*\(/.exec(dataArg)
  if (direct) {
    return direct[1]
  }
  const ident = /^[A-Za-z_$][\w$]*$/.exec(dataArg)
  if (!ident) {
    return null
  }
  // 简单回溯：向上找最近的 const/let/var dataArg = tpl.fn(...) 赋值
  const before = maskedIndex.slice(0, callIndex)
  const re = new RegExp(
    '(?:const|let|var)\\s+' +
      escapeRegExp(dataArg) +
      '\\s*=\\s*(?:[\\w$]+\\.)?([A-Za-z_$][\\w$]*)\\s*\\(',
    'g'
  )
  let last = null
  let m
  while ((m = re.exec(before))) {
    last = m[1]
  }
  return last
}

function checkSendSubscribePairing(indexSource) {
  const problems = []
  const warnings = []
  const dataFunctions = []
  const masked = maskComments(indexSource)
  const callRe = /(?:^|[^\w$.])sendSubscribe\s*\(/g
  let calls = 0
  let m
  while ((m = callRe.exec(masked))) {
    const before = masked.slice(Math.max(0, m.index - 40), m.index)
    if (/\bfunction\s*$/.test(before)) {
      continue
    }
    calls++
    const open = masked.indexOf('(', m.index)
    const close = findMatching(masked, open, '(', ')')
    if (close === -1) {
      problems.push(`${CLOUD_INDEX} 里有未闭合的 sendSubscribe( 调用`)
      continue
    }
    const args = splitTopLevel(masked.slice(open + 1, close), ',').map(arg =>
      arg.trim()
    )
    if (args.length < 4) {
      warnings.push(
        `${CLOUD_INDEX} 的 sendSubscribe 调用只有 ${args.length} 个参数（应为 touser, templateId, page, data），跳过配对检查`
      )
      continue
    }
    const tplArg = args[1]
    const dataArg = args[3]
    const idMatch = /^(?:[\w$]+\.)?([A-Z][A-Z0-9_]*_TEMPLATE_ID)$/.exec(
      tplArg
    )
    const fnName = resolveDataFunction(masked, dataArg, m.index)
    if (!idMatch || !fnName) {
      warnings.push(
        `${CLOUD_INDEX} 的 sendSubscribe 调用无法静态识别模板 ID / 数据构造函数（templateId=${tplArg}，data=${dataArg}），跳过配对检查`
      )
      continue
    }
    const idName = idMatch[1]
    if (dataFunctions.indexOf(fnName) === -1) {
      dataFunctions.push(fnName)
    }
    const expected = DATA_TEMPLATE_PAIRS[fnName]
    if (!expected) {
      warnings.push(
        `${CLOUD_INDEX} 用 ${fnName} 构造订阅数据，该函数未在配对表中登记，跳过配对检查`
      )
      continue
    }
    if (expected !== idName) {
      problems.push(
        `${CLOUD_INDEX} 的 sendSubscribe 调用把 ${fnName} 构造的数据配给了 ${idName}（应为 ${expected}）：字段与模板不匹配，微信会拒绝发送`
      )
    }
  }
  return { problems, warnings, dataFunctions, calls }
}

function findFunctionBody(masked, name) {
  const re = new RegExp(
    '(?:^|[^\\w$.])function\\s+' + escapeRegExp(name) + '\\s*\\('
  )
  const m = re.exec(masked)
  if (!m) {
    return null
  }
  const parenOpen = masked.indexOf('(', m.index)
  const parenClose = findMatching(masked, parenOpen, '(', ')')
  if (parenClose === -1) {
    return null
  }
  const braceOpen = masked.indexOf('{', parenClose)
  if (braceOpen === -1) {
    return null
  }
  // 参数列表与函数体之间只允许空白
  if (masked.slice(parenClose + 1, braceOpen).trim() !== '') {
    return null
  }
  const braceClose = findMatching(masked, braceOpen, '{', '}')
  if (braceClose === -1) {
    return null
  }
  return { start: braceOpen + 1, end: braceClose }
}

function checkSubscribeDataFields(templatesSource, dataFunctions) {
  const problems = []
  const warnings = []
  const masked = maskComments(templatesSource)
  for (const fnName of dataFunctions) {
    const body = findFunctionBody(masked, fnName)
    if (!body) {
      problems.push(`${CLOUD_TEMPLATES} 未找到数据构造函数 ${fnName}`)
      continue
    }
    const bodyText = masked.slice(body.start, body.end)
    const returnRe = /(?:^|[^\w$.])return\s*\{/g
    let m
    let foundReturn = false
    while ((m = returnRe.exec(bodyText))) {
      foundReturn = true
      const open = bodyText.indexOf('{', m.index)
      const close = findMatching(bodyText, open, '{', '}')
      if (close === -1) {
        problems.push(`${CLOUD_TEMPLATES} 的 ${fnName} 返回对象花括号未闭合`)
        continue
      }
      const entries = parseObjectEntries(bodyText.slice(open + 1, close))
      if (!entries.length) {
        problems.push(`${CLOUD_TEMPLATES} 的 ${fnName} 返回了空的订阅数据对象`)
        continue
      }
      const seen = new Set()
      for (const entry of entries) {
        if (entry.spread) {
          warnings.push(
            `${CLOUD_TEMPLATES} 的 ${fnName} 订阅数据里使用了展开语法，无法逐字段校验`
          )
          continue
        }
        const key = entry.key
        if (!FIELD_KEY_PATTERN.test(key)) {
          problems.push(
            `${CLOUD_TEMPLATES} 的 ${fnName} 字段名 "${key}" 不符合微信订阅消息字段格式（关键字+序号，如 thing1 / time16）`
          )
        }
        if (seen.has(key)) {
          problems.push(
            `${CLOUD_TEMPLATES} 的 ${fnName} 字段 "${key}" 重复定义（后者覆盖前者）`
          )
        }
        seen.add(key)
        if (!/^\{\s*value\s*:/.test(entry.value)) {
          problems.push(
            `${CLOUD_TEMPLATES} 的 ${fnName} 字段 "${key}" 必须是 { value: ... } 对象，否则微信报 47003`
          )
        }
      }
    }
    if (!foundReturn) {
      problems.push(
        `${CLOUD_TEMPLATES} 的 ${fnName} 未找到 return { ... } 订阅数据对象`
      )
    }
  }
  return { problems, warnings }
}

function checkClientSubscribeCalls(clientConfigSource, pageSources) {
  const problems = []
  const warnings = []
  const maskedConfig = maskComments(clientConfigSource)
  const declared = {}
  for (const name of CLIENT_TEMPLATE_NAMES) {
    declared[name] = findStringConst(maskedConfig, name)
    if (declared[name].found && !declared[name].literal) {
      problems.push(
        `${CLIENT_CONFIG} 的 ${name} 不是字符串字面量，无法静态解析`
      )
    }
  }
  const declaredNames = new Set(
    CLIENT_TEMPLATE_NAMES.filter(name => declared[name].found)
  )
  const used = new Set()
  const sources = pageSources || {}

  for (const rel of Object.keys(sources)) {
    const source = String(sources[rel] || '')
    if (source.indexOf('requestSubscribeMessage') === -1) {
      continue
    }
    const masked = maskComments(source)
    const callRe = /requestSubscribeMessage\s*\(/g
    const fileUsed = new Set()
    let m
    let callCount = 0
    while ((m = callRe.exec(masked))) {
      callCount++
      const open = masked.indexOf('(', m.index)
      const close = findMatching(masked, open, '(', ')')
      if (close === -1) {
        problems.push(`${rel}: wx.requestSubscribeMessage 调用括号未闭合`)
        continue
      }
      const argsText = masked.slice(open + 1, close)
      const idsIdx = /\btmplIds\s*:\s*\[/.exec(argsText)
      if (!idsIdx) {
        problems.push(
          `${rel}: wx.requestSubscribeMessage 缺少静态可确定的 tmplIds 数组`
        )
        continue
      }
      const bracketOpen = argsText.indexOf('[', idsIdx.index)
      const bracketClose = findMatching(argsText, bracketOpen, '[', ']')
      if (bracketClose === -1) {
        problems.push(`${rel}: tmplIds 数组括号未闭合`)
        continue
      }
      const items = splitTopLevel(
        argsText.slice(bracketOpen + 1, bracketClose),
        ','
      )
        .map(item => item.trim())
        .filter(Boolean)
      if (!items.length) {
        problems.push(`${rel}: tmplIds 为空数组`)
        continue
      }
      for (const item of items) {
        if (/^[A-Za-z_$][\w$]*$/.test(item)) {
          if (!declaredNames.has(item)) {
            problems.push(
              `${rel}: tmplIds 里的 ${item} 不是 ${CLIENT_CONFIG} 声明的模板常量（${CLIENT_TEMPLATE_NAMES.join(' / ')}）`
            )
          } else {
            fileUsed.add(item)
            used.add(item)
          }
        } else if (/^['"`]/.test(item)) {
          problems.push(
            `${rel}: tmplIds 直接写了字符串字面量 ${item}，必须引用 ${CLIENT_CONFIG} 的模板常量以保证与云端一致`
          )
        } else {
          problems.push(
            `${rel}: tmplIds 项 "${item}" 无法静态确定，必须引用 ${CLIENT_CONFIG} 的模板常量`
          )
        }
      }
    }
    if (callCount === 0) {
      continue
    }
    // 授权结果判断 res[KEY] === 'accept' 的 KEY 必须与订阅的常量一致
    const acceptRe =
      /[A-Za-z_$][\w$]*\s*\[\s*([A-Za-z_$][\w$]*)\s*\]\s*===\s*(['"])accept\2/g
    let a
    while ((a = acceptRe.exec(masked))) {
      const key = a[1]
      if (!fileUsed.has(key)) {
        problems.push(
          `${rel}: 授权结果判断 res[${key}] 与 tmplIds 中订阅的模板常量不一致`
        )
      }
    }
  }

  for (const name of CLIENT_TEMPLATE_NAMES) {
    const entry = declared[name]
    if (!entry.found || !entry.literal) {
      continue
    }
    if (!entry.value) {
      continue
    }
    if (!used.has(name)) {
      problems.push(
        `${CLIENT_CONFIG} 的 ${name} 已配置模板 ID，但没有任何页面用它调用 wx.requestSubscribeMessage 拉起授权（用户不会订阅，云端发送必然失败）`
      )
    }
  }
  return { problems, warnings }
}

function checkSubscribeConsistency(input) {
  const clientConfigSource = String(
    (input && input.clientConfigSource) || ''
  )
  const cloudTemplatesSource = String(
    (input && input.cloudTemplatesSource) || ''
  )
  const cloudIndexSource = String((input && input.cloudIndexSource) || '')
  const problems = []
  const warnings = []

  const ids = checkTemplateIds(clientConfigSource, cloudTemplatesSource)
  problems.push(...ids.problems)
  warnings.push(...ids.warnings)

  const pairing = checkSendSubscribePairing(cloudIndexSource)
  problems.push(...pairing.problems)
  warnings.push(...pairing.warnings)

  const exportsCheck = checkCloudTemplateExports(
    cloudIndexSource,
    cloudTemplatesSource
  )
  problems.push(...exportsCheck.problems)
  warnings.push(...exportsCheck.warnings)

  if (pairing.dataFunctions.length) {
    const fields = checkSubscribeDataFields(
      cloudTemplatesSource,
      pairing.dataFunctions
    )
    problems.push(...fields.problems)
    warnings.push(...fields.warnings)
  } else if (pairing.calls > 0) {
    warnings.push(
      `${CLOUD_INDEX} 的 sendSubscribe 调用未解析出数据构造函数，跳过订阅数据字段检查`
    )
  }

  if (input && input.pageSources) {
    const client = checkClientSubscribeCalls(
      clientConfigSource,
      input.pageSources
    )
    problems.push(...client.problems)
    warnings.push(...client.warnings)
  }

  return { problems, warnings, dataFunctions: pairing.dataFunctions }
}

module.exports = {
  TEMPLATE_PAIRS,
  DATA_TEMPLATE_PAIRS,
  maskComments,
  findStringConst,
  parseTemplateConstants,
  checkTemplateIds,
  extractTemplateExports,
  extractTemplatesRequire,
  checkCloudTemplateExports,
  checkSendSubscribePairing,
  checkSubscribeDataFields,
  checkClientSubscribeCalls,
  checkSubscribeConsistency
}
