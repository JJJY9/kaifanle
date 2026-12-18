/**
 * 微信 Promise 化 API 未捕获拒绝静态一致性校验纯函数
 * （供 scripts/check-project.js 与单测共用）：
 * 微信小程序自 2.10.2 起，wx.* / wx.cloud.* 异步接口在「不传 success / fail /
 * complete 回调」时返回 Promise。此时如果调用既没有 await 在 try/catch 里，
 * 也没有链式 .catch()，接口失败（用户取消、授权拒绝、栈满、云函数异常等）
 * 就会变成未处理的 Promise 拒绝：页面流程静默中断、控制台报 unhandled
 * rejection，编译与运行时都不会提醒。历史多轮都修过这类问题
 * （wx.showModal / wx.showActionSheet 取消未捕获拒绝等）。
 *
 * 判定口径（只校验收录在 PROMISE_APIS 里的接口，宁漏不误报）：
 * - 选项对象字面量里带 success / fail / complete 之一 → 回调式调用，wx 不返回
 *   Promise，跳过；
 * - 调用在带 catch 的 try 块体内 → 视为已捕获；
 * - 调用后链式接有 .catch(...) → 视为已捕获；
 * - `const modal = wx.showModal(...)` 赋给变量后附近有 `modal.catch(...)` → 视为已捕获；
 * - 调用直接作为 return 表达式 → 交给调用方处理，跳过；
 * - 其余（裸调用、只在 try 之外 await、只接 .then 不接 .catch）报错。
 */

const { maskSource, lineAt, parseObjectProps } = require('./ui-dialog-limits')

// 收录失败（用户取消 / 授权拒绝 / 网络异常）未捕获会打断用户流程或事后无反馈的接口：
// - 弹层与剪贴板：失败打断确认流程，写剪贴板失败时用户以为已复制；
// - 选图 / 选文件 / 选位置 / 存相册 / 拨号 / 授权 / 设置页：用户点取消或拒绝授权时
//   Promise 会被拒绝，不处理就是未处理的 Promise 拒绝，后续提示也弹不出来；
// - 云存储文件接口：网络失败或权限不足时拒绝。
const PROMISE_APIS = [
  'showModal',
  'showActionSheet',
  'setClipboardData',
  'chooseMedia',
  'chooseImage',
  'chooseMessageFile',
  'chooseLocation',
  'getLocation',
  'saveImageToPhotosAlbum',
  'makePhoneCall',
  'authorize',
  'getSetting',
  'openSetting',
  'getClipboardData',
  'openDocument',
  'cloud.uploadFile',
  'cloud.downloadFile',
  'cloud.deleteFile'
]

const PROMISE_API_SET = new Set(PROMISE_APIS)

const CALLBACK_KEYS = ['success', 'fail', 'complete']

function skipWs(text, i) {
  while (i < text.length && /\s/.test(text[i])) i++
  return i
}

// 从开括号下标找配对的闭括号下标（masked 里字符串/注释已掩码成空白）。
function findMatchingBracket(masked, openIndex) {
  const open = masked[openIndex]
  const close = open === '(' ? ')' : open === '{' ? '}' : ']'
  let depth = 0
  for (let i = openIndex; i < masked.length; i++) {
    const ch = masked[i]
    if (ch === open) {
      depth++
    } else if (ch === close) {
      depth--
      if (depth === 0) {
        return i
      }
    }
  }
  return -1
}

// 跳过调用后的链式成员（.then(...) / .catch(...) / .finally(...)），
// 返回链上是否出现 .catch(。
function scanCallChain(masked, closeParenIndex) {
  let i = skipWs(masked, closeParenIndex + 1)
  let hasCatch = false
  while (masked[i] === '.' && masked[i + 1] !== '.') {
    let j = skipWs(masked, i + 1)
    const start = j
    while (j < masked.length && /[\w$]/.test(masked[j])) j++
    const method = masked.slice(start, j)
    const next = skipWs(masked, j)
    if (masked[next] !== '(') {
      break
    }
    const end = findMatchingBracket(masked, next)
    if (end < 0) {
      break
    }
    if (method === 'catch') {
      hasCatch = true
    }
    i = skipWs(masked, end + 1)
  }
  return hasCatch
}

// 找出同文件中所有「带 catch 子句的 try 块」体范围 [bodyStart, bodyEnd]。
function findGuardedTryRanges(masked) {
  const ranges = []
  const re = /\btry\b/g
  let m
  while ((m = re.exec(masked))) {
    const before = masked[m.index - 1]
    if (before && /[\w$.]/.test(before)) {
      continue
    }
    const brace = masked.indexOf('{', m.index + 3)
    if (brace < 0 || masked.slice(m.index + 3, brace).trim() !== '') {
      continue
    }
    const end = findMatchingBracket(masked, brace)
    if (end < 0) {
      continue
    }
    const after = skipWs(masked, end + 1)
    if (!/^catch\b/.test(masked.slice(after, after + 6))) {
      continue
    }
    ranges.push([brace, end])
  }
  return ranges
}

function inRanges(index, ranges) {
  for (const [start, end] of ranges) {
    if (index > start && index < end) {
      return true
    }
  }
  return false
}

// 调用表达式前面的关键字：await / return / 其它。
function precedingContext(masked, index) {
  let i = index - 1
  while (i >= 0 && /\s/.test(masked[i])) i--
  const end = i + 1
  while (i >= 0 && /[\w$]/.test(masked[i])) i--
  const word = masked.slice(i + 1, end)
  if (word === 'await') {
    return 'await'
  }
  if (word === 'return') {
    return 'return'
  }
  return 'none'
}

// 调用赋给变量时（`const modal: any = wx.showModal(...)`），看后续附近有没有
// `modal.catch(...)`——仓库里厨房页用这种形态吞掉拒绝。
const ASSIGN_WINDOW = 120
const VAR_CATCH_WINDOW = 500
function assignedVariableHasCatch(masked, callIndex, afterIndex) {
  const head = masked.slice(Math.max(0, callIndex - ASSIGN_WINDOW), callIndex)
  const m = /(?:^|[;{}\n])\s*(?:const|let|var)?\s*([A-Za-z_$][\w$]*)\s*(?::[^=;{}\n]*)?=\s*$/.exec(
    head
  )
  if (!m) {
    return false
  }
  const tail = masked.slice(afterIndex, afterIndex + VAR_CATCH_WINDOW)
  const re = new RegExp('\\b' + m[1] + '\\s*\\.\\s*catch\\s*\\(')
  return re.test(tail)
}

// 扫出源码里所有收录接口的 `wx.<api>(` / `wx.cloud.<api>(` 调用并标注处理方式。
function extractPromiseCalls(source) {
  const raw = String(source || '')
  const masked = maskSource(raw)
  const guarded = findGuardedTryRanges(masked)
  const calls = []
  const re = /\bwx\s*\.\s*(cloud\s*\.\s*([A-Za-z_$][\w$]*)|([A-Za-z_$][\w$]*))\s*\(/g
  let m
  while ((m = re.exec(masked))) {
    const api = m[2] ? 'cloud.' + m[2] : m[3]
    if (!PROMISE_API_SET.has(api)) {
      continue
    }
    const openParen = m.index + m[0].length - 1
    const closeParen = findMatchingBracket(masked, openParen)
    if (closeParen < 0) {
      continue
    }
    // 回调式调用：首参对象字面量里带 success / fail / complete
    let callbackStyle = false
    let brace = skipWs(masked, openParen + 1)
    // 兼容 as any 断言前的对象字面量：仍然以 `{` 开头即可
    if (masked[brace] === '{') {
      const parsed = parseObjectProps(masked, raw, brace)
      if (parsed && parsed.props) {
        callbackStyle = CALLBACK_KEYS.some(key =>
          Object.prototype.hasOwnProperty.call(parsed.props, key)
        )
      }
    }
    const chainHasCatch = scanCallChain(masked, closeParen)
    const varHasCatch =
      !chainHasCatch && assignedVariableHasCatch(masked, m.index, closeParen)
    const context = precedingContext(masked, m.index)
    const inTry = inRanges(m.index, guarded)
    calls.push({
      api,
      index: m.index,
      line: lineAt(raw, m.index),
      callbackStyle,
      chainHasCatch: chainHasCatch || varHasCatch,
      inTry,
      context
    })
  }
  return calls
}

function isHandled(call) {
  return (
    call.callbackStyle ||
    call.chainHasCatch ||
    call.inTry ||
    call.context === 'return'
  )
}

// 校验同文件里收录接口的 Promise 拒绝是否都已处理，返回问题描述数组。
function checkWxPromiseHandling(source) {
  const problems = []
  for (const call of extractPromiseCalls(source)) {
    if (isHandled(call)) {
      continue
    }
    const at = `第 ${call.line} 行`
    const awaited = call.context === 'await' ? 'await ' : ''
    problems.push(
      `${at} ${awaited}wx.${call.api} 既不在带 catch 的 try 块里，也没有 .catch() / fail 回调，失败时会成为未处理的 Promise 拒绝`
    )
  }
  return problems
}

module.exports = {
  PROMISE_APIS,
  CALLBACK_KEYS,
  extractPromiseCalls,
  isHandled,
  checkWxPromiseHandling
}
