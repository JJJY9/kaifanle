/**
 * 小程序导航 API 与 tabBar 的静态一致性校验纯函数
 * （供 scripts/check-project.js 与单测共用）：
 * - wx.navigateTo / wx.redirectTo 不能指向 tabBar 页面（运行时直接失败并打印
 *   "can not navigateTo a tabbar page"），必须改用 wx.switchTab。
 * - wx.switchTab 只能指向 app.json tabBar.list 中登记的页面，且 url 不能带
 *   query 参数（带了也不会生效）。
 * - wx.navigateTo 必须有 page-stack-full 兜底：页面栈已满（最多 10 层）等失败
 *   情况下没有 fail 回调时点击没有任何反应，fail 回调里须用 wx.redirectTo 兜底
 *   （仓内统一走 utils/nav.ts 的 navTo）。
 * 只校验能静态解析的字面量 url；变量/动态拼接（如 url: this.nextUrl）跳过，
 * navTo('...') 的字面量 url 按 navigateTo 同等校验。
 */

const { maskSource, lineAt, parseObjectProps } = require('./ui-dialog-limits')

const NAV_METHODS = ['navigateTo', 'redirectTo', 'switchTab', 'reLaunch']

function stripComments(source) {
  return String(source || '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^[ \t]*\/\/.*$/gm, '')
}

// 跳过单/双引号字符串，返回闭合引号之后的位置。
function skipQuoted(text, start, quote) {
  let i = start + 1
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

// 跳过模板字符串（含 ${} 插值），返回闭合反引号之后的位置。
function skipTemplate(text, start) {
  let i = start + 1
  while (i < text.length) {
    const ch = text[i]
    if (ch === '\\') {
      i += 2
      continue
    }
    if (ch === '`') {
      return i + 1
    }
    if (ch === '$' && text[i + 1] === '{') {
      let depth = 1
      i += 2
      while (i < text.length && depth > 0) {
        const inner = text[i]
        if (inner === "'" || inner === '"') {
          i = skipQuoted(text, i, inner)
          continue
        }
        if (inner === '`') {
          i = skipTemplate(text, i)
          continue
        }
        if (inner === '{') {
          depth++
        } else if (inner === '}') {
          depth--
        }
        i++
      }
      continue
    }
    i++
  }
  return i
}

// 从 openIndex 处的 '(' 开始找到配对的 ')'，跳过字符串与嵌套括号。
function findCallEnd(text, openIndex) {
  let depth = 0
  let i = openIndex
  while (i < text.length) {
    const ch = text[i]
    if (ch === "'" || ch === '"') {
      i = skipQuoted(text, i, ch)
      continue
    }
    if (ch === '`') {
      i = skipTemplate(text, i)
      continue
    }
    if (ch === '(') {
      depth++
    } else if (ch === ')') {
      depth--
      if (depth === 0) {
        return i
      }
    }
    i++
  }
  return text.length
}

// 在 wx.xxx({ ... }) 的参数文本里取顶层对象的 url 字面量。
// 只看顶层对象（大括号深度 1、无嵌套括号），避免把 fail/complete 回调里
// 另一个跳转的 url 误当成本次跳转目标。
function findUrlLiteral(arg) {
  let i = 0
  let brace = 0
  let paren = 0
  let bracket = 0
  while (i < arg.length) {
    const ch = arg[i]
    if (ch === "'" || ch === '"') {
      i = skipQuoted(arg, i, ch)
      continue
    }
    if (ch === '`') {
      i = skipTemplate(arg, i)
      continue
    }
    if (ch === '{') {
      brace++
    } else if (ch === '}') {
      brace--
    } else if (ch === '(') {
      paren++
    } else if (ch === ')') {
      paren--
    } else if (ch === '[') {
      bracket++
    } else if (ch === ']') {
      bracket--
    } else if (brace === 1 && paren === 0 && bracket === 0) {
      const prev = arg[i - 1] || ''
      const next = arg[i + 3] || ''
      if (
        arg.startsWith('url', i) &&
        !/[A-Za-z0-9_$]/.test(prev) &&
        !/[A-Za-z0-9_$]/.test(next)
      ) {
        let j = i + 3
        while (/\s/.test(arg[j] || '')) {
          j++
        }
        if (arg[j] === ':') {
          j++
          while (/\s/.test(arg[j] || '')) {
            j++
          }
          const quote = arg[j]
          if (quote === "'" || quote === '"') {
            const end = skipQuoted(arg, j, quote)
            return arg.slice(j + 1, Math.max(j + 1, end - 1))
          }
          if (quote === '`') {
            const end = skipTemplate(arg, j)
            return arg.slice(j + 1, Math.max(j + 1, end - 1))
          }
          return null
        }
      }
    }
    i++
  }
  return null
}

// 整个表达式就是一个字符串（'..' / ".." / `..`）时返回其内容，否则 null。
function readWholeStringLiteral(expr) {
  const s = String(expr || '').trim()
  const quote = s[0]
  if (quote !== "'" && quote !== '"' && quote !== '`') {
    return null
  }
  const end = quote === '`' ? skipTemplate(s, 0) : skipQuoted(s, 0, quote)
  if (s.slice(end).trim() !== '') {
    return null
  }
  return s.slice(1, Math.max(1, end - 1))
}

// 返回 [{ method, url, hasQuery }]，url 为字面量原文（含 query / ${} 插值）。
// 非字面量 url（url: url、url: getUrl() 等）跳过。
// utils/nav.ts 的 navTo('...') 按 navigateTo 同等收录，改走统一兜底后不丢
// tabBar 页校验。
function extractNavCalls(source) {
  const text = stripComments(source)
  const calls = []
  const methodRe = new RegExp(`\\bwx\\.(${NAV_METHODS.join('|')})\\s*\\(`, 'g')
  let match
  while ((match = methodRe.exec(text))) {
    const openIndex = text.indexOf('(', match.index)
    const end = findCallEnd(text, openIndex)
    const arg = text.slice(openIndex + 1, end)
    const url = findUrlLiteral(arg)
    if (url === null) {
      continue
    }
    calls.push({
      method: match[1],
      url,
      hasQuery: url.indexOf('?') > -1
    })
  }
  const navToRe = /(?<![\w$.])navTo\s*\(/g
  while ((match = navToRe.exec(text))) {
    const openIndex = text.indexOf('(', match.index)
    const end = findCallEnd(text, openIndex)
    const url = readWholeStringLiteral(text.slice(openIndex + 1, end))
    if (url === null) {
      continue
    }
    calls.push({
      method: 'navigateTo',
      url,
      hasQuery: url.indexOf('?') > -1
    })
  }
  // utils/nav.ts 的 navRedirect('...') 按 redirectTo 同等收录
  const navRedirectRe = /(?<![\w$.])navRedirect\s*\(/g
  while ((match = navRedirectRe.exec(text))) {
    const openIndex = text.indexOf('(', match.index)
    const end = findCallEnd(text, openIndex)
    const url = readWholeStringLiteral(text.slice(openIndex + 1, end))
    if (url === null) {
      continue
    }
    calls.push({
      method: 'redirectTo',
      url,
      hasQuery: url.indexOf('?') > -1
    })
  }
  return calls
}

// 把字面量 url 归一成路由（去掉 query / ${} 插值 / 末尾斜杠），
// 不是 /pages/... 开头或含动态插值的返回 null。
function normalizeRoute(url) {
  let path = String(url || '').split('?')[0]
  const interp = path.indexOf('${')
  if (interp > -1) {
    path = path.slice(0, interp)
  }
  if (!/^\/pages\/[A-Za-z0-9_/-]+$/.test(path)) {
    return null
  }
  return path.replace(/\/+$/, '')
}

// tabPages: app.json tabBar.list 的 pagePath 数组（可带或不带前导 /）。
function checkNavCalls(source, tabPages) {
  const tabSet = new Set(
    (tabPages || []).map(p => '/' + String(p).replace(/^\/+/, ''))
  )
  const problems = []
  for (const call of extractNavCalls(source)) {
    if (call.method === 'reLaunch') {
      continue
    }
    const route = normalizeRoute(call.url)
    if (call.method === 'switchTab') {
      if (call.hasQuery) {
        problems.push(`wx.switchTab 的 url 不能带参数: ${call.url}`)
      }
      if (route && !tabSet.has(route)) {
        problems.push(
          `wx.switchTab 只能跳转到 tabBar 页面，${route} 未在 tabBar.list 中`
        )
      }
    } else if (route && tabSet.has(route)) {
      problems.push(
        `wx.${call.method} 不能跳转到 tabBar 页面 ${route}，应改用 wx.switchTab`
      )
    }
  }
  return problems
}

// 扫出所有 `wx.navigateTo({ ... })` 对象字面量调用（字符串/注释已掩码，行号可取）。
function extractNavigateToCalls(source) {
  const raw = String(source || '')
  const masked = maskSource(raw)
  const re = /\bwx\s*\.\s*navigateTo\s*\(\s*\{/g
  const out = []
  let m
  while ((m = re.exec(masked))) {
    const brace = m.index + m[0].length - 1
    const parsed = parseObjectProps(masked, raw, brace)
    out.push({ index: m.index, line: lineAt(raw, m.index), props: parsed.props })
  }
  return out
}

function countNavigateToCalls(source) {
  return extractNavigateToCalls(source).length
}

// 校验每个 wx.navigateTo({...}) 都带 fail 回调且回调体里用 wx.redirectTo 兜底。
// fail 是动态引用（this.x / handler 变量）时静态看不到兜底，按缺失报错——
// 改成内联回调或 utils/nav.ts 的 navTo。
function checkNavigateToFallback(source) {
  const problems = []
  for (const call of extractNavigateToCalls(source)) {
    const at = `第 ${call.line} 行`
    const fail = call.props.fail
    if (!fail) {
      problems.push(
        `${at} wx.navigateTo 没有 fail 回调：页面栈满（最多 10 层）时点击没有任何反应，需在 fail 里用 wx.redirectTo 兜底（或改用 utils/nav.ts 的 navTo）`
      )
      continue
    }
    if (
      !/(?:\bwx\s*\.\s*redirectTo\s*\(|(?<![\w$.])navRedirect\s*\()/.test(
        maskSource(fail.text)
      )
    ) {
      problems.push(
        `${at} wx.navigateTo 的 fail 回调没有用 wx.redirectTo 兜底：页面栈满时点击没有任何反应（或改用 utils/nav.ts 的 navTo）`
      )
    }
  }
  return problems
}

// 扫出所有 `wx.navigateBack({ ... })` 对象字面量调用（字符串/注释已掩码，行号可取）。
function extractNavigateBackCalls(source) {
  const raw = String(source || '')
  const masked = maskSource(raw)
  const re = /\bwx\s*\.\s*navigateBack\s*\(\s*\{/g
  const out = []
  let m
  while ((m = re.exec(masked))) {
    const brace = m.index + m[0].length - 1
    const parsed = parseObjectProps(masked, raw, brace)
    out.push({ index: m.index, line: lineAt(raw, m.index), props: parsed.props })
  }
  return out
}

function countNavigateBackCalls(source) {
  return extractNavigateBackCalls(source).length
}

// 校验每个 wx.navigateBack({...}) 都带 fail 回调：页面栈只有一页（分享/编译
// 直达）时 navigateBack 直接失败且没有任何反应，fail 里须有兜底逻辑（仓内统一
// 用 utils/nav.ts 的 navBack）。fail 是动态引用（this.onFail / 变量）时静态看
// 不到兜底，按缺失报错——改成内联回调。
function checkNavigateBackFallback(source) {
  const problems = []
  for (const call of extractNavigateBackCalls(source)) {
    const at = `第 ${call.line} 行`
    const fail = call.props.fail
    if (!fail || !/(?:=>|\bfunction\b)/.test(maskSource(fail.text))) {
      problems.push(
        `${at} wx.navigateBack 没有 fail 回调：页面栈只有一页（分享/编译直达）时点击返回没有任何反应，需在 fail 里回首页兜底（或改用 utils/nav.ts 的 navBack）`
      )
    }
  }
  return problems
}

// 扫出所有 `wx.redirectTo({ ... })` 对象字面量调用（字符串/注释已掩码，行号可取）。
function extractRedirectToCalls(source) {
  const raw = String(source || '')
  const masked = maskSource(raw)
  const re = /\bwx\s*\.\s*redirectTo\s*\(\s*\{/g
  const out = []
  let m
  while ((m = re.exec(masked))) {
    const brace = m.index + m[0].length - 1
    const parsed = parseObjectProps(masked, raw, brace)
    out.push({ index: m.index, line: lineAt(raw, m.index), props: parsed.props })
  }
  return out
}

function countRedirectToCalls(source) {
  return extractRedirectToCalls(source).length
}

// 校验每个 wx.redirectTo({...}) 都带内联 fail 回调，且回调体里有兜底动作
// （reLaunch / switchTab / navigateTo / showToast 之一）：redirectTo 失败
// （页面路径异常、webview 数超限等）时同样静默无反应，仓内统一用
// utils/nav.ts 的 navRedirect（失败改用 reLaunch，再失败 toast）。
function checkRedirectToFallback(source) {
  const problems = []
  for (const call of extractRedirectToCalls(source)) {
    const at = `第 ${call.line} 行`
    const fail = call.props.fail
    const body = fail ? maskSource(fail.text) : ''
    if (!fail || !/(?:=>|\bfunction\b)/.test(body)) {
      problems.push(
        `${at} wx.redirectTo 没有内联 fail 回调：redirectTo 失败时点击没有任何反应，需在 fail 里兜底（或改用 utils/nav.ts 的 navRedirect）`
      )
      continue
    }
    if (
      !/(?:\bwx\s*\.\s*(?:reLaunch|switchTab|navigateTo|showToast)\s*\(|(?<![\w$.])(?:navRedirect|navBack|navTo)\s*\()/.test(
        body
      )
    ) {
      problems.push(
        `${at} wx.redirectTo 的 fail 回调没有兜底动作：redirectTo 失败时点击没有任何反应（或改用 utils/nav.ts 的 navRedirect）`
      )
    }
  }
  return problems
}

module.exports = {
  NAV_METHODS,
  extractNavCalls,
  normalizeRoute,
  checkNavCalls,
  extractNavigateToCalls,
  countNavigateToCalls,
  checkNavigateToFallback,
  extractNavigateBackCalls,
  countNavigateBackCalls,
  checkNavigateBackFallback,
  extractRedirectToCalls,
  countRedirectToCalls,
  checkRedirectToFallback
}
