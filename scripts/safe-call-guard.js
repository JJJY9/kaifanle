/**
 * 本地存储与序列化解析异常保护静态一致性校验纯函数（供 scripts/check-project.js 与单测共用）：
 * 以下调用在小程序运行时都会抛异常：
 * - JSON.parse(x)：本地存储被写坏、接口/云端脏数据或用户输入不是合法 JSON 时抛 SyntaxError；
 * - decodeURIComponent / decodeURI：页面 query 被外部拼接、含畸形 % 转义时抛 URIError；
 * - wx.getStorageSync / wx.setStorageSync / wx.removeStorageSync：存储损坏或空间不足
 *   （本地缓存有 10MB 上限，写满后 setStorageSync 直接抛出）时抛异常；页面 onShow 里
 *   未保护的读取失败还会中断同一方法里后续的加载调用（如 this.loadMe() 不再执行）。
 * 异常不被 try 捕获时整段页面逻辑直接中断（白屏 / 点不动 / 后续加载不执行），
 * 编译与其它静态检查都不报错。
 *
 * 判定口径：
 * - 注释 / 字符串 / 模板文本经 maskSource 掩码，不参与匹配（模板 ${} 里的代码照常处理）；
 * - 调用必须位于某个词法上的 try { ... } 块内（按花括号祖先栈判断：try 块里同步
 *   回调抛出的异常同样会被该 try 捕获，所以只要求词法上在 try 块内）；
 * - 只算校验、不算保护的位置：catch / finally 块（异常仍会向上抛）；
 * - JSON.parse 的参数是单/双引号字符串字面量（开发者自己写的常量，写错在测试期就会暴露）
 *   或 JSON.stringify(...)（结果一定是合法 JSON，仅用于深拷贝）时跳过，不算风险调用。
 */

const tsDataRefs = require('./ts-data-refs')
const { lineAt } = require('./ui-dialog-limits')

function maskSource(source) {
  return tsDataRefs.maskStrings(tsDataRefs.stripComments(source))
}

// 调用点扫描：JSON.parse(...) / decodeURIComponent(...) / decodeURI(...) /
// wx.getStorageSync / setStorageSync / removeStorageSync。前置负向断言避免命中
// foo.JSON.parse / xdecodeURIComponent 这类更长标识符的后缀。
const CALL_RE = new RegExp(
  '(?<![.\\w$])(?:' +
    'JSON\\s*\\.\\s*parse\\s*\\(|' +
    'decodeURI(?:Component)?\\s*\\(|' +
    'wx\\s*\\.\\s*(?:getStorageSync|setStorageSync|removeStorageSync)\\s*\\(' +
    ')',
  'g'
)

function normalizeApi(text) {
  return String(text || '')
    .replace(/\s+/g, '')
    .replace(/\($/, '')
}

// 判定 `{` 属于 try 块还是其它块：跳过空白、可选地跳过 catch(...) 的括号，
// 再看前一个标识符是不是 try。
function classifyBrace(masked, braceIdx) {
  let i = braceIdx - 1
  while (i >= 0 && /\s/.test(masked[i])) i--
  if (i < 0) {
    return 'other'
  }
  if (masked[i] === ')') {
    let depth = 0
    for (let k = i; k >= 0; k--) {
      if (masked[k] === ')') {
        depth++
      } else if (masked[k] === '(') {
        depth--
        if (depth === 0) {
          i = k - 1
          break
        }
      }
    }
    while (i >= 0 && /\s/.test(masked[i])) i--
  }
  const end = i + 1
  while (i >= 0 && /[\w$]/.test(masked[i])) i--
  const word = masked.slice(i + 1, end)
  return word === 'try' ? 'try' : 'other'
}

function isExemptParseArg(masked, openParenIdx) {
  const rest = masked.slice(openParenIdx + 1).replace(/^\s+/, '')
  if (rest[0] === "'" || rest[0] === '"') {
    return true
  }
  return /^JSON\s*\.\s*stringify\s*\(/.test(rest)
}

const HINTS = {
  'JSON.parse':
    '解析非法 JSON 时会抛 SyntaxError 中断后续逻辑，请包进 try/catch 或改用安全解析',
  decodeURIComponent:
    '遇到畸形 % 转义时抛 URIError 中断后续逻辑，请包进 try/catch',
  decodeURI: '遇到畸形 % 转义时抛 URIError 中断后续逻辑，请包进 try/catch',
  'wx.getStorageSync':
    '存储读取异常时直接抛错中断后续逻辑，请包进 try/catch',
  'wx.setStorageSync':
    '存储空间不足或写入异常时直接抛错中断后续逻辑，请包进 try/catch',
  'wx.removeStorageSync':
    '存储删除异常时直接抛错中断后续逻辑，请包进 try/catch'
}

// 返回 [{ line, api, message }]：未受 try 保护的存储 / 解析调用。
function findUnguardedCalls(source) {
  const masked = maskSource(source)
  const events = []
  CALL_RE.lastIndex = 0
  let match
  while ((match = CALL_RE.exec(masked))) {
    const text = match[0]
    const api = normalizeApi(text)
    const openParenIdx = match.index + text.length - 1
    if (api === 'JSON.parse' && isExemptParseArg(masked, openParenIdx)) {
      continue
    }
    events.push({ idx: match.index, api })
  }
  const problems = []
  if (!events.length) {
    return problems
  }
  const stack = []
  let ei = 0
  for (let i = 0; i < masked.length && ei < events.length; i++) {
    if (events[ei].idx === i) {
      const ev = events[ei++]
      if (stack.indexOf('try') === -1) {
        const line = lineAt(masked, i)
        const hint = HINTS[ev.api] || '异常时会中断后续逻辑，请包进 try/catch'
        problems.push({
          line,
          api: ev.api,
          message: `第 ${line} 行 ${ev.api}(...) 不在 try 块内：${hint}`
        })
      }
    }
    const ch = masked[i]
    if (ch === '{') {
      stack.push(classifyBrace(masked, i))
    } else if (ch === '}') {
      stack.pop()
    }
  }
  return problems
}

// 兼容其它检查节的命名：返回问题文案数组。
function checkSafeCalls(source) {
  return findUnguardedCalls(source).map(p => p.message)
}

// 参与校验的调用点数量（不含字面量 / JSON.stringify 这类豁免项），供 check-project
// 在扫描不到任何调用点时给出提示。
function countCheckedCalls(source) {
  const masked = maskSource(source)
  let count = 0
  CALL_RE.lastIndex = 0
  let match
  while ((match = CALL_RE.exec(masked))) {
    const api = normalizeApi(match[0])
    const openParenIdx = match.index + match[0].length - 1
    if (api === 'JSON.parse' && isExemptParseArg(masked, openParenIdx)) {
      continue
    }
    count++
  }
  return count
}

module.exports = {
  maskSource,
  findUnguardedCalls,
  checkSafeCalls,
  countCheckedCalls
}
