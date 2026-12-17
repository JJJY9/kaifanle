/**
 * TS 中 this.成员 引用的静态校验纯函数（供 scripts/check-project.js 与单测共用）：
 * - 页面/组件 TS 里 this.X / this?.X / this['X'] / const { a } = this 引用的成员，
 *   必须能在同文件 Page({...}) / Component({...}) 配置里找到定义：
 *   Page 的顶层方法/字段、Component 的顶层成员 + methods / lifetimes / pageLifetimes /
 *   observers 里的方法、Component 的 properties 字段（小程序允许 this.prop 直接访问），
 *   以及同文件里的 this.X = ... 赋值（运行时挂到实例上的字段/计时器/缓存）。
 * - 另外放行页面/组件实例的内置成员（setData / triggerEvent / selectComponent 等）。
 * - 否则报错——常见于拼错方法名（this.laod()）或删方法漏改调用处，运行时静默无效
 *   或抛 TypeError；tsconfig strict:false 下 tsc 对 Page/Component 的 this 不做检查。
 * - 箭头函数继承外层 this 照常校验；非箭头 function 表达式与嵌套对象字面量的方法简写
 *   会重新绑定 this（如 wx.showModal({ success() { this.x } })），其内部跳过不误报；
 *   实例配置自身的成员方法（含 observers: { 'a, b': function () {} }）按实例方法处理。
 */

const tsDataRefs = require('./ts-data-refs')

// 页面 / 组件实例内置成员（框架提供，无需在配置里声明）。
const INSTANCE_BUILTINS = new Set([
  'data',
  'properties',
  'setData',
  'triggerEvent',
  'selectComponent',
  'selectAllComponents',
  'selectOwnerComponent',
  'createSelectorQuery',
  'createIntersectionObserver',
  'createMediaQueryObserver',
  'animate',
  'clearAnimation',
  'getOpenerEventChannel',
  'getTabBar',
  'getPageId',
  'getRelationNodes',
  'hasBehavior',
  'groupSetData',
  'applyAnimatedStyle',
  'clearAnimatedStyle',
  'setUpdatePerformanceListener',
  'getPassiveEvent',
  'setPassiveEvent',
  'route',
  'is',
  'id',
  'dataset',
  'options'
])

// 配置顶层里「其成员值方法是实例方法」的容器键。
const INSTANCE_CONTAINERS = new Set([
  'methods',
  'lifetimes',
  'pageLifetimes',
  'observers'
])

// 方法简写判定时要排除的关键字（`if (...) {`、`catch (e) {` 等不是方法定义）。
const CONTROL_KEYWORDS = new Set([
  'if',
  'for',
  'while',
  'switch',
  'catch',
  'with',
  'function',
  'return',
  'typeof',
  'instanceof',
  'new',
  'delete',
  'void',
  'throw',
  'case',
  'do',
  'else',
  'in',
  'of',
  'await',
  'yield',
  'import',
  'export',
  'class',
  'extends',
  'super',
  'this',
  'try',
  'finally',
  'var',
  'let',
  'const',
  'debugger',
  'default'
])

const ASSIGN_OP_RE =
  /^\s*(?:(?:\*\*|<<|>>>|>>|\?\?|&&|\|\||[+\-*/%&|^])?=(?!=)|\+\+|--)/

function isIdentStart(ch) {
  return !!ch && /[A-Za-z_$]/.test(ch)
}

function isIdentChar(ch) {
  return !!ch && /[A-Za-z0-9_$]/.test(ch)
}

function skipWs(text, i, end) {
  while (i < end && /\s/.test(text[i])) {
    i++
  }
  return i
}

// 从 openIdx 处的开括号找配对的闭括号（跳过字符串字面量），找不到返回 -1。
function findMatching(text, openIdx, end) {
  const open = text[openIdx]
  const close = open === '{' ? '}' : open === '(' ? ')' : open === '[' ? ']' : '}'
  let depth = 0
  let quote = null
  for (let j = openIdx; j < end; j++) {
    const ch = text[j]
    if (quote) {
      if (ch === '\\') {
        j++
        continue
      }
      if (ch === quote) {
        quote = null
      }
      continue
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      quote = ch
      continue
    }
    if (ch === open) {
      depth++
    } else if (ch === close) {
      depth--
      if (depth === 0) {
        return j
      }
    }
  }
  return -1
}

// 解构一个对象字面量的顶层成员。text 为去注释源码（字符串保留），位置与 masked 对齐。
// 返回 { closeIdx, members: [{ key, keyTokenStart, kind: 'method' | 'value' | 'shorthand', valueStart }] }
function parseMembers(text, openIdx, end) {
  const members = []
  let depth = 0
  let quote = null
  let segStart = openIdx + 1
  let closeIdx = -1
  const push = (s, e) => {
    const member = parseMember(text, s, e)
    if (member) {
      members.push(member)
    }
  }
  for (let j = openIdx; j <= end && j < text.length; j++) {
    const ch = text[j]
    if (quote) {
      if (ch === '\\') {
        j++
        continue
      }
      if (ch === quote) {
        quote = null
      }
      continue
    }
    if (j === openIdx) {
      depth = 1
      continue
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      quote = ch
      continue
    }
    if (ch === '{' || ch === '(' || ch === '[') {
      depth++
    } else if (ch === '}' || ch === ')' || ch === ']') {
      depth--
      if (depth === 0) {
        push(segStart, j)
        closeIdx = j
        break
      }
    } else if (ch === ',' && depth === 1) {
      push(segStart, j)
      segStart = j + 1
    }
  }
  return { closeIdx, members }
}

function parseMember(text, start, end) {
  let i = skipWs(text, start, end)
  if (i >= end) {
    return null
  }
  if (text[i] === '.' || text[i] === '[' || text[i] === '}' || text[i] === ')') {
    return null
  }
  // 跳过 async / get / set / 生成器 * 修饰
  let guard = 0
  while (guard++ < 4) {
    const m = /^(?:async|get|set)\s+/.exec(text.slice(i, end))
    if (m) {
      i += m[0].length
      continue
    }
    if (text[i] === '*') {
      i = skipWs(text, i + 1, end)
      continue
    }
    break
  }
  const keyTokenStart = i
  let key = ''
  const ch = text[i]
  if (ch === "'" || ch === '"') {
    let j = i + 1
    while (j < end && text[j] !== ch) {
      if (text[j] === '\\') {
        key += text[j + 1] || ''
        j += 2
        continue
      }
      key += text[j]
      j++
    }
    i = j + 1
  } else if (isIdentStart(ch)) {
    let j = i
    while (j < end && isIdentChar(text[j])) {
      j++
    }
    key = text.slice(i, j)
    i = j
  } else {
    return null
  }
  if (!key) {
    return null
  }
  i = skipWs(text, i, end)
  if (i < end && text[i] === ':') {
    return {
      key,
      keyTokenStart,
      kind: 'value',
      valueStart: skipWs(text, i + 1, end)
    }
  }
  if (i < end && (text[i] === '(' || text[i] === '<')) {
    return { key, keyTokenStart, kind: 'method', valueStart: keyTokenStart }
  }
  return { key, keyTokenStart, kind: 'shorthand', valueStart: keyTokenStart }
}

// 定位 Page/Component 配置对象字面量的范围。
function findConfigObject(masked) {
  const re = /\b(Page|Component)\s*\(\s*\{/g
  const m = re.exec(masked)
  if (!m) {
    return null
  }
  const openIdx = m.index + m[0].length - 1
  const closeIdx = findMatching(masked, openIdx, masked.length)
  if (closeIdx < 0) {
    return null
  }
  return { kind: m[1], openIdx, closeIdx }
}

// 从函数参数右括号后找到函数体 '{' 的下标（跳过返回类型标注，含对象类型字面量）。
// 找不到返回 -1。
function findBodyOpen(masked, i, end) {
  i = skipWs(masked, i, end)
  if (i >= end) {
    return -1
  }
  if (masked[i] === '{') {
    return i
  }
  if (masked[i] !== ':') {
    return -1
  }
  i++
  let paren = 0
  let bracket = 0
  let angle = 0
  while (i < end) {
    const ch = masked[i]
    if (ch === '(') {
      paren++
    } else if (ch === ')') {
      if (paren === 0) {
        return -1
      }
      paren--
    } else if (ch === '[') {
      bracket++
    } else if (ch === ']') {
      bracket--
    } else if (ch === '<') {
      angle++
    } else if (ch === '>') {
      if (masked[i - 1] !== '=' && angle > 0) {
        angle--
      }
    } else if (ch === '=' && masked[i + 1] === '>') {
      i += 2
      continue
    } else if (ch === '{') {
      const close = findMatching(masked, i, end)
      if (close < 0) {
        return -1
      }
      if (paren > 0 || bracket > 0 || angle > 0) {
        i = close + 1
        continue
      }
      // 顶层 '{'：紧跟其闭合 '}' 之后还是 '{' 时，前一个是对象类型标注，后一个才是函数体
      const after = skipWs(masked, close + 1, end)
      if (masked[after] === '{') {
        return after
      }
      return i
    } else if (ch === '}' || ch === ';' || ch === ',') {
      return -1
    }
    i++
  }
  return -1
}

// 前一个非空白字符；若是修饰关键字（async / get / set / *）返回其最后一个字符也行——
// 这里统一返回前一个 token 的词。
function prevToken(masked, pos, floor) {
  let j = pos - 1
  while (j >= floor && /\s/.test(masked[j])) {
    j--
  }
  if (j < floor) {
    return { token: '', pos: -1 }
  }
  if (isIdentChar(masked[j])) {
    let k = j
    while (k > floor && isIdentChar(masked[k - 1])) {
      k--
    }
    return { token: masked.slice(k, j + 1), pos: k }
  }
  return { token: masked[j], pos: j }
}

// 找出配置范围内的所有非箭头函数体：{ fnPos, bodyStart, bodyEnd }。
// fnPos 为 `function` 关键字位置或方法简写的方法名位置。
function findNonArrowFunctions(masked, start, end) {
  const fns = []
  let i = start
  while (i < end) {
    const ch = masked[i]
    if (!isIdentStart(ch)) {
      i++
      continue
    }
    let j = i
    while (j < end && isIdentChar(masked[j])) {
      j++
    }
    const word = masked.slice(i, j)
    if (word === 'function') {
      let k = skipWs(masked, j, end)
      if (masked[k] === '*') {
        k = skipWs(masked, k + 1, end)
      }
      if (isIdentStart(masked[k])) {
        while (k < end && isIdentChar(masked[k])) {
          k++
        }
        k = skipWs(masked, k, end)
      }
      if (masked[k] === '(') {
        const closeParen = findMatching(masked, k, end)
        if (closeParen > 0) {
          const bodyOpen = findBodyOpen(masked, closeParen + 1, end)
          if (bodyOpen > 0) {
            const bodyClose = findMatching(masked, bodyOpen, end)
            if (bodyClose > 0) {
              fns.push({ fnPos: i, bodyStart: bodyOpen, bodyEnd: bodyClose })
            }
          }
        }
      }
      i = j
      continue
    }
    if (CONTROL_KEYWORDS.has(word)) {
      i = j
      continue
    }
    // 方法简写：ident(params) { ... }，前面须是 '{' / ',' / 修饰（async/get/set/*）
    const prev = prevToken(masked, i, start - 1)
    const modifierOk =
      prev.token === '{' ||
      prev.token === ',' ||
      prev.token === '*' ||
      ((prev.token === 'async' || prev.token === 'get' || prev.token === 'set') &&
        (() => {
          const before = prevToken(masked, prev.pos, start - 1)
          return (
            before.token === '{' ||
            before.token === ',' ||
            before.token === '*' ||
            before.token === 'async' ||
            before.token === 'get' ||
            before.token === 'set'
          )
        })())
    if (!modifierOk) {
      i = j
      continue
    }
    let k = skipWs(masked, j, end)
    if (masked[k] === '<') {
      // 泛型方法名：跳过 <...>
      let depth = 0
      while (k < end) {
        if (masked[k] === '<') {
          depth++
        } else if (masked[k] === '>') {
          depth--
          if (depth === 0) {
            k++
            break
          }
        }
        k++
      }
      k = skipWs(masked, k, end)
    }
    if (masked[k] !== '(') {
      i = j
      continue
    }
    const closeParen = findMatching(masked, k, end)
    if (closeParen < 0) {
      i = j
      continue
    }
    const bodyOpen = findBodyOpen(masked, closeParen + 1, end)
    if (bodyOpen > 0) {
      const bodyClose = findMatching(masked, bodyOpen, end)
      if (bodyClose > 0) {
        fns.push({ fnPos: i, bodyStart: bodyOpen, bodyEnd: bodyClose })
      }
    }
    i = j
  }
  return fns
}

// 配置对象里「值函数绑定到实例 this」的函数起始位置集合。
// configMembers: 配置顶层成员；stripped/masked 用于解析容器成员。
function collectBoundFunctionPositions(stripped, masked, config, configMembers) {
  const bound = new Set()
  const markMember = member => {
    if (member.kind === 'method') {
      bound.add(member.keyTokenStart)
      return
    }
    if (member.kind === 'value' && member.valueStart >= 0) {
      // key: function () {} / key: async function () {}
      const idx = stripped.indexOf('function', member.valueStart)
      if (idx >= 0) {
        const gap = masked.slice(member.valueStart, idx)
        if (/^(?:async\s*)?$/.test(gap)) {
          bound.add(idx)
        }
      }
    }
  }
  for (const member of configMembers) {
    if (INSTANCE_CONTAINERS.has(member.key)) {
      // 容器成员：methods / lifetimes / pageLifetimes / observers 的对象字面量
      const brace = stripped.indexOf('{', member.valueStart)
      if (brace < 0 || brace > config.closeIdx) {
        continue
      }
      const gap = masked.slice(member.valueStart, brace)
      if (gap.trim() !== '') {
        continue
      }
      const inner = parseMembers(stripped, brace, config.closeIdx)
      for (const m of inner.members) {
        // methods / lifetimes / pageLifetimes / observers 的成员方法都绑定实例 this
        // （observers 的键是监听表达式字符串，如 'visible, dish'）
        markMember(m)
      }
      continue
    }
    if (member.key === 'data' || member.key === 'properties') {
      continue
    }
    markMember(member)
  }
  return bound
}

/**
 * 收集实例成员定义与 this 引用信息。
 * 返回 { kind, defined: Set, refs: [{ name, index, call }], functions }
 */
function collectMethodRefs(source) {
  const stripped = tsDataRefs.stripComments(source)
  const masked = tsDataRefs.maskStrings(stripped)
  const config = findConfigObject(masked)
  if (!config) {
    return { kind: '', defined: new Set(), refs: [], functions: [] }
  }
  const { kind, openIdx, closeIdx } = config
  const parsed = parseMembers(stripped, openIdx, closeIdx)
  const configMembers = parsed.members
  const defined = new Set()
  for (const m of configMembers) {
    defined.add(m.key)
  }
  if (kind === 'Component') {
    for (const m of configMembers) {
      if (m.key === 'methods' || m.key === 'properties') {
        const brace = masked.indexOf('{', m.valueStart)
        if (brace >= 0 && brace <= closeIdx && masked.slice(m.valueStart, brace).trim() === '') {
          const inner = parseMembers(stripped, brace, closeIdx)
          for (const im of inner.members) {
            defined.add(im.key)
          }
        }
      }
    }
  }
  // this.X = / this.X += / this.X++ / ++this.X 赋值（运行时挂字段）
  const assignRe =
    /this\s*\.\s*([A-Za-z_$][\w$]*)\s*(?:(?:\*\*|<<|>>>|>>|\?\?|&&|\|\||[+\-*/%&|^])?=(?!=)|\+\+|--)/g
  let match
  while ((match = assignRe.exec(masked))) {
    if (match.index < openIdx || match.index > closeIdx) {
      continue
    }
    defined.add(match[1])
  }
  const prefixRe = /(?:\+\+|--)\s*this\s*\.\s*([A-Za-z_$][\w$]*)/g
  while ((match = prefixRe.exec(masked))) {
    if (match.index < openIdx || match.index > closeIdx) {
      continue
    }
    defined.add(match[1])
  }
  // this['x'] = 1 括号字面量赋值同样定义字段
  const bracketAssignRe = /this\s*\[\s*(['"])([ ]*)\1\s*\]\s*(?:(?:\*\*|<<|>>>|>>|\?\?|&&|\|\||[+\-*/%&|^])?=(?!=)|\+\+|--)/g
  while ((match = bracketAssignRe.exec(masked))) {
    if (match.index < openIdx || match.index > closeIdx) {
      continue
    }
    const quoteIdx = match.index + match[0].indexOf(match[1])
    const name = stripped.slice(quoteIdx + 1, quoteIdx + 1 + match[2].length)
    if (name) {
      defined.add(name)
    }
  }

  const functions = findNonArrowFunctions(masked, openIdx, closeIdx)
  const bound = collectBoundFunctionPositions(stripped, masked, config, configMembers)
  const boundFns = functions.filter(fn => bound.has(fn.fnPos))

  const isAlien = pos => {
    let inner = null
    for (const fn of functions) {
      if (pos > fn.bodyStart && pos < fn.bodyEnd) {
        if (!inner || fn.bodyStart > inner.bodyStart) {
          inner = fn
        }
      }
    }
    if (!inner) {
      return false
    }
    return !boundFns.includes(inner)
  }

  const refs = []
  const memberRe = /this\s*(?:\.|\?\.)\s*([A-Za-z_$][\w$]*)/g
  while ((match = memberRe.exec(masked))) {
    if (match.index < openIdx || match.index > closeIdx) {
      continue
    }
    const after = masked.slice(memberRe.lastIndex)
    if (ASSIGN_OP_RE.test(after) || /(?:\+\+|--)\s*$/.test(masked.slice(0, match.index))) {
      continue
    }
    if (isAlien(match.index)) {
      continue
    }
    const call = /^\s*(?:\?\.)?\s*\(/.test(after)
    refs.push({ name: match[1], index: match.index, call })
  }
  const bracketRe = /this\s*\[\s*(['"])([ ]*)\1\s*\]/g
  while ((match = bracketRe.exec(masked))) {
    if (match.index < openIdx || match.index > closeIdx) {
      continue
    }
    const after = masked.slice(bracketRe.lastIndex)
    if (ASSIGN_OP_RE.test(after) || /(?:\+\+|--)\s*$/.test(masked.slice(0, match.index))) {
      continue
    }
    if (isAlien(match.index)) {
      continue
    }
    const quoteIdx = match.index + match[0].indexOf(match[1])
    const name = stripped.slice(quoteIdx + 1, quoteIdx + 1 + match[2].length)
    if (!name) {
      continue
    }
    refs.push({ name, index: match.index, call: /^\s*(?:\?\.)?\s*\(/.test(after) })
  }
  const destrRe = /(?:const|let|var)\s*\{([^{}]*)\}\s*=\s*this\s*(?=[;\n,)\]}]|$)/g
  while ((match = destrRe.exec(masked))) {
    if (match.index < openIdx || match.index > closeIdx) {
      continue
    }
    const thisPos = match.index + match[0].lastIndexOf('this')
    if (isAlien(thisPos)) {
      continue
    }
    for (const raw of match[1].split(',')) {
      const piece = raw.trim()
      if (!piece || piece.indexOf('...') === 0) {
        continue
      }
      const keyMatch = /^([A-Za-z_$][\w$]*)/.exec(piece)
      if (keyMatch) {
        refs.push({ name: keyMatch[1], index: thisPos, call: false })
      }
    }
  }
  return { kind, defined, refs, functions }
}

// 返回问题描述数组（空数组表示通过）。
function checkTsMethodRefs(source) {
  const { kind, defined, refs } = collectMethodRefs(source)
  if (!kind) {
    return []
  }
  const problems = []
  const seen = new Set()
  for (const ref of refs) {
    if (seen.has(ref.name)) {
      continue
    }
    seen.add(ref.name)
    if (defined.has(ref.name) || INSTANCE_BUILTINS.has(ref.name)) {
      continue
    }
    problems.push(
      ref.call
        ? `调用了 this.${ref.name}()，但同文件 ${kind} 配置里没有定义该方法（也不是实例内置方法或 this.X 赋值字段）`
        : `引用了 this.${ref.name}，但同文件 ${kind} 配置里没有定义该成员（也不是实例内置成员或 this.X 赋值字段）`
    )
  }
  return problems
}

module.exports = {
  INSTANCE_BUILTINS,
  collectMethodRefs,
  checkTsMethodRefs
}
