/**
 * WXML 模板表达式 {{ }} 语法与禁止构造校验的纯函数
 * （供 scripts/check-project.js 与单测共用）：
 * 小程序 WXML 的数据绑定表达式只支持一个 JS 表达式子集（变量/成员访问/算术/比较/
 * 逻辑/三元/字符串拼接/数组与对象字面量），以下写法在小程序里不生效或直接报错，
 * 且往往只在运行到该页面时才暴露：
 * - 函数调用：{{ name.trim() }}、{{ list.map(fn) }}——WXML 不支持调用 JS 函数
 *   （WXS 模块函数 mod.fn() 除外）；应改用 WXS 或在 TS 里预处理数据；
 * - new / function / 箭头函数 / 模板字符串（反引号）；
 * - 赋值运算（单个 =，易与 === 混写）、表达式内的分号；
 * - 括号不匹配、字符串未闭合；
 * - {{ 插值未闭合（缺少 }}），会原样显示成文本。
 */

const IDENT_CHAR = /[A-Za-z0-9_$]/
const CALLEE_KEYWORDS = new Set(['typeof', 'void', 'delete'])

function maskComments(source) {
  return String(source || '').replace(/<!--[\s\S]*?-->/g, m =>
    m.replace(/[^\n]/g, ' ')
  )
}

function lineAt(text, index) {
  let line = 1
  for (let i = 0; i < index && i < text.length; i++) {
    if (text[i] === '\n') {
      line++
    }
  }
  return line
}

// 提取全部 {{ }} 表达式：{ expression, line, terminated }。
// 花括号按深度配对（表达式里可能有对象字面量），单/双引号字符串内的括号不参与配对；
// 一直找不到 }} 的记为 terminated: false。
function extractWxmlExpressions(source) {
  const text = maskComments(source)
  const out = []
  let i = 0
  while (i < text.length - 1) {
    if (text[i] === '{' && text[i + 1] === '{') {
      let depth = 0
      let j = i + 2
      let quote = null
      let terminated = false
      while (j < text.length) {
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
            terminated = true
            break
          }
          if (depth > 0) {
            depth--
          }
        }
        j++
      }
      out.push({
        expression: text.slice(i + 2, j),
        line: lineAt(text, i),
        terminated
      })
      i = terminated ? j + 2 : text.length
    } else {
      i++
    }
  }
  return out
}

function collectWxsModules(source) {
  const mods = new Set()
  const text = maskComments(source)
  const re = /<wxs\b[^>]*\bmodule\s*=\s*["']([^"']+)["']/g
  let match
  while ((match = re.exec(text))) {
    const name = match[1].trim()
    if (name) {
      mods.add(name)
    }
  }
  return mods
}

// 把单/双引号字符串内容替换为等量空白（保留引号本身），避免字符串里的
// "=" ";" "(" 之类被误判；字符串未闭合时返回 { code, unterminated: true }。
function maskStrings(expression) {
  const text = String(expression || '')
  let out = ''
  let i = 0
  while (i < text.length) {
    const ch = text[i]
    if (ch === "'" || ch === '"') {
      let j = i + 1
      let closed = false
      while (j < text.length) {
        if (text[j] === '\\') {
          j += 2
          continue
        }
        if (text[j] === ch) {
          closed = true
          break
        }
        j++
      }
      if (!closed) {
        return { code: out + text.slice(i), unterminated: true }
      }
      out += ch + ' '.repeat(Math.max(0, j - i - 1)) + ch
      i = j + 1
    } else {
      out += ch
      i++
    }
  }
  return { code: out, unterminated: false }
}

// 反查 "(" 前面的被调用者：返回 null（分组括号）、{ kind: 'call-result' }
// 或 { kind: 'call', ident, chain }。
function inspectCallee(code, openIndex) {
  let i = openIndex - 1
  while (i >= 0 && /\s/.test(code[i])) {
    i--
  }
  if (i < 0) {
    return null
  }
  const prev = code[i]
  if (prev === ')' || prev === ']') {
    return { kind: 'call-result' }
  }
  if (!IDENT_CHAR.test(prev)) {
    return null
  }
  let end = i
  while (i >= 0 && IDENT_CHAR.test(code[i])) {
    i--
  }
  const ident = code.slice(i + 1, end + 1)
  if (/^[0-9]/.test(ident)) {
    return null
  }
  const chain = [ident]
  let cursor = i
  while (true) {
    let k = cursor
    while (k >= 0 && /\s/.test(code[k])) {
      k--
    }
    if (k < 0 || code[k] !== '.') {
      break
    }
    k--
    while (k >= 0 && /\s/.test(code[k])) {
      k--
    }
    if (k < 0 || !IDENT_CHAR.test(code[k])) {
      break
    }
    let end2 = k
    while (k >= 0 && IDENT_CHAR.test(code[k])) {
      k--
    }
    chain.unshift(code.slice(k + 1, end2 + 1))
    cursor = k
  }
  return { kind: 'call', ident, chain }
}

// 校验单个表达式（不含 {{ }}），返回问题描述数组。
function checkExpression(expression, options) {
  const opts = options || {}
  const wxsModules = opts.wxsModules instanceof Set ? opts.wxsModules : new Set()
  const problems = []
  const raw = String(expression || '')
  const hasBacktick = raw.includes('`')
  if (hasBacktick) {
    problems.push('不支持模板字符串（反引号），请用单/双引号拼接')
  }
  const masked = maskStrings(raw)
  const code = masked.code
  if (masked.unterminated) {
    problems.push('字符串字面量未闭合')
  }
  // 括号 / 方括号 / 花括号配对（含模板字符串时内容无法按普通字符串掩码，跳过配对检查）
  const pairs = { '(': ')', '[': ']', '{': '}' }
  const stack = []
  let bracketProblem = ''
  for (let i = 0; i < code.length && !bracketProblem && !hasBacktick; i++) {
    const ch = code[i]
    if (pairs[ch]) {
      stack.push(pairs[ch])
    } else if (ch === ')' || ch === ']' || ch === '}') {
      if (stack.length && stack[stack.length - 1] === ch) {
        stack.pop()
      } else {
        bracketProblem = `括号不匹配：多余的 "${ch}"`
      }
    }
  }
  if (!bracketProblem && stack.length && !masked.unterminated) {
    bracketProblem = `括号不匹配：缺少 "${stack[stack.length - 1]}"`
  }
  if (bracketProblem) {
    problems.push(bracketProblem)
  }
  if (!masked.unterminated) {
    if (/\bfunction\b/.test(code)) {
      problems.push('不支持 function 表达式')
    }
    if (/\bnew\b/.test(code)) {
      problems.push('不支持 new 表达式')
    }
    if (/=>/.test(code)) {
      problems.push('不支持箭头函数（=>），请改为三元表达式或在 TS 中预处理')
    }
    // 赋值运算：排除 == === != !== <= >= 与 =>
    let assignAt = -1
    for (let i = 0; i < code.length; i++) {
      if (code[i] !== '=') {
        continue
      }
      const prev = i > 0 ? code[i - 1] : ''
      const next = i + 1 < code.length ? code[i + 1] : ''
      if (next === '=' || next === '>' || prev === '=' || prev === '!' || prev === '<' || prev === '>') {
        continue
      }
      assignAt = i
      break
    }
    if (assignAt >= 0) {
      problems.push('不支持赋值运算（单个 =），比较请改用 === / ==')
    }
    if (code.includes(';')) {
      problems.push('表达式内不能出现分号')
    }
    // 函数调用检测：WXS 模块函数（mod.fn()）放行
    let callProblem = ''
    for (let i = 0; i < code.length && !callProblem; i++) {
      if (code[i] !== '(') {
        continue
      }
      const callee = inspectCallee(code, i)
      if (!callee) {
        continue
      }
      if (callee.kind === 'call-result') {
        callProblem = '不支持在 WXML 表达式里调用函数（调用了表达式结果），请改用 WXS 或在 TS 中预处理'
        break
      }
      if (CALLEE_KEYWORDS.has(callee.ident)) {
        continue
      }
      if (callee.chain.length > 1 && wxsModules.has(callee.chain[0])) {
        continue
      }
      callProblem = `不支持在 WXML 表达式里调用函数（${briefExpression(callee.chain.join('.'))}(...)），请改用 WXS 或在 TS 中预处理`
      break
    }
    if (callProblem) {
      problems.push(callProblem)
    }
  }
  return problems
}

function briefExpression(expression) {
  const oneLine = String(expression || '')
    .replace(/\s+/g, ' ')
    .trim()
  return oneLine.length > 60 ? oneLine.slice(0, 57) + '…' : oneLine
}

// 校验整个 WXML 文件，返回问题描述数组（带行号与表达式片段）。
function checkWxmlExpressions(source, options) {
  const opts = options || {}
  const wxsModules =
    opts.wxsModules instanceof Set
      ? opts.wxsModules
      : collectWxsModules(source)
  const problems = []
  for (const item of extractWxmlExpressions(source)) {
    const brief = briefExpression(item.expression)
    if (!item.terminated) {
      problems.push(
        `第 ${item.line} 行 {{ 插值未闭合（缺少 }}）：${brief}`
      )
      continue
    }
    for (const problem of checkExpression(item.expression, { wxsModules })) {
      problems.push(`第 ${item.line} 行表达式「{{ ${brief} }}」${problem}`)
    }
  }
  return problems
}

function countCheckedExpressions(source) {
  return extractWxmlExpressions(source).filter(item => item.terminated).length
}

module.exports = {
  extractWxmlExpressions,
  collectWxsModules,
  maskStrings,
  inspectCallee,
  checkExpression,
  checkWxmlExpressions,
  countCheckedExpressions
}
