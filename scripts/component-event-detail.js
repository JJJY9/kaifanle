/**
 * 自定义组件事件 detail 载荷与页面处理函数读取的静态一致性校验纯函数
 * （供 scripts/check-project.js 与单测共用）：
 * 第 59 轮（component-refs 8.8 节）只校验了「组件绑定的 bind:xxx 必须是组件
 * triggerEvent 触发过的事件名」；但即使事件名对得上，组件 triggerEvent 传出的
 * detail 结构（如 `{ dish }` / `{ line }`）与页面处理函数里读取的字段
 * （`e.detail.dish`）对不上时，页面读到的是 undefined，交互同样静默失效。
 *
 * 校验口径（宁漏不误报）：
 * - 只校验自定义组件标签上的冒号形式事件绑定（bind:/catch:/capture-bind:/
 *   capture-catch:/mut-bind:），处理函数为动态 {{ }} 的跳过；
 * - 组件侧解析同文件所有 `triggerEvent('event', payload?)`：payload 为对象字面量
 *   时取顶层键（简写属性计入、嵌套对象只取外层键、顶层展开 `...x` 视为未知）；
 *   无第二参 → detail 为空；第二参为同文件唯一 const 对象字面量时解析该字面量；
 *   其它变量/表达式视为未知并跳过；同一事件多次触发取并集，任一次未知则整体跳过；
 * - 页面侧在事件处理函数（方法简写 / function / 箭头属性）方法体里找
 *   `detail.xxx` / `detail?.xxx` / `detail['xxx']` / 解构 `{ xxx } = …detail`
 *   以及别名变量 `const d = e.detail || {}` 后的 `d.xxx`（只取顶层字段）；
 * - 处理函数在同一个 WXML 里还绑定了原生事件（bindtap / bindinput 等不带冒号的
 *   绑定，其 `e.detail.value` 来自内置组件）时跳过，避免误报。
 */

const {
  maskSource,
  parseStringLiteral,
  parseObjectProps,
  extractConstInitializers
} = require('./ui-dialog-limits')
const { findHandlerBody } = require('./wxml-dataset')

function stripComments(source) {
  return String(source || '').replace(/<!--[\s\S]*?-->/g, '')
}

function escapeRegExp(text) {
  return String(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

// raw[start] 是引号，返回闭合引号之后的下标（跳过转义）。
function scanString(raw, start) {
  const quote = raw[start]
  let i = start + 1
  while (i < raw.length) {
    const ch = raw[i]
    if (ch === '\\') {
      i += 2
      continue
    }
    if (ch === quote) {
      return i + 1
    }
    if (quote !== '`' && ch === '\n') {
      return i
    }
    i++
  }
  return i
}

// 解析对象字面量（masked/raw 同下标，braceIndex 指向 '{'）的顶层键集合。
// 顶层出现展开 `...x` 时键不可枚举，返回 unknown。
function payloadFromObject(masked, raw, braceIndex) {
  let depth = 0
  for (let i = braceIndex + 1; i < masked.length; i++) {
    const ch = masked[i]
    if (ch === '(' || ch === '[' || ch === '{') {
      depth++
      continue
    }
    if (ch === ')' || ch === ']' || ch === '}') {
      if (depth === 0) {
        break
      }
      depth--
      continue
    }
    if (
      depth === 0 &&
      ch === '.' &&
      masked[i + 1] === '.' &&
      masked[i + 2] === '.'
    ) {
      return { known: false, keys: [] }
    }
  }
  const parsed = parseObjectProps(masked, raw, braceIndex)
  if (!parsed || !parsed.props) {
    return { known: false, keys: [] }
  }
  return { known: true, keys: Object.keys(parsed.props) }
}

// 组件 TS 里每个 triggerEvent 事件名对应的 detail 顶层键集合：
// { [eventName]: { known: boolean, keys: string[] } }
function extractTriggerEventPayloads(source) {
  const raw = String(source || '')
  const masked = maskSource(raw)
  const consts = extractConstInitializers(raw)
  const map = {}
  const re = /triggerEvent\s*\(/g
  let match
  while ((match = re.exec(raw))) {
    // 注释 / 字符串里的 triggerEvent 在 masked 里已被抹掉；前缀标识符不算
    if (!masked.startsWith('triggerEvent', match.index)) {
      continue
    }
    const before = masked[match.index - 1]
    if (before && /[\w$]/.test(before)) {
      continue
    }
    const openParen = match.index + match[0].length - 1
    let i = openParen + 1
    while (i < raw.length && /\s/.test(raw[i])) i++
    const quote = raw[i]
    if (quote !== "'" && quote !== '"') {
      continue
    }
    const name = parseStringLiteral(raw.slice(i, scanString(raw, i)))
    if (!name) {
      continue
    }
    const end = scanString(raw, i)
    let j = end
    while (j < raw.length && /\s/.test(raw[j])) j++
    let info
    if (raw[j] === ')' || raw[j] === ',') {
      if (raw[j] === ')') {
        info = { known: true, keys: [] }
      } else {
        j++
        while (j < raw.length && /\s/.test(raw[j])) j++
        if (raw[j] === ')') {
          info = { known: true, keys: [] }
        } else if (raw[j] === '{') {
          info = payloadFromObject(masked, raw, j)
        } else {
          info = { known: false, keys: [] }
          const idMatch = /^[A-Za-z_$][\w$]*/.exec(raw.slice(j))
          if (idMatch) {
            const decls = consts.get(idMatch[0]) || []
            if (decls.length === 1 && decls[0].trim().startsWith('{')) {
              const init = decls[0].trim()
              const initMasked = maskSource(init)
              info = payloadFromObject(initMasked, init, 0)
            }
          }
        }
      }
    } else {
      info = { known: false, keys: [] }
    }
    const existing = map[name]
    if (!existing) {
      map[name] = { known: info.known, keys: info.keys.slice() }
    } else if (!existing.known || !info.known) {
      existing.known = false
      existing.keys = []
    } else {
      for (const key of info.keys) {
        if (existing.keys.indexOf(key) === -1) {
          existing.keys.push(key)
        }
      }
    }
  }
  return map
}

// 抽取处理函数方法体里读取过的 detail 顶层字段名（返回 Set）：
// detail.foo / detail?.foo / detail['foo'] / 解构 / 别名变量。
function extractDetailReads(source) {
  const text = String(source || '')
  const keys = new Set()
  const add = key => {
    if (key) {
      keys.add(key)
    }
  }
  let match
  const dotRe = /\bdetail\s*(?:\?\.|\.)\s*([A-Za-z_$][\w$]*)/g
  while ((match = dotRe.exec(text))) {
    add(match[1])
  }
  const bracketRe = /\bdetail\s*(?:\?\.|\.)?\[\s*['"]([A-Za-z_$][\w$]*)['"]\s*\]/g
  while ((match = bracketRe.exec(text))) {
    add(match[1])
  }
  const destrRe = /\{([^{}]*)\}\s*=\s*[^;\n]{0,80}?\bdetail\b/g
  while ((match = destrRe.exec(text))) {
    for (const part of match[1].split(',')) {
      const name = part.split(':')[0].split('=')[0].trim()
      if (/^[A-Za-z_$][\w$]*$/.test(name)) {
        add(name)
      }
    }
  }
  // 别名只在右侧就是 detail 本身（允许 `|| {}` 兜底）时才成立：
  // `const line = e.detail.line` 这种取字段的赋值不能再把 line 当 detail 别名
  const aliasRe =
    /(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*\(?[^;\n]{0,60}?\.detail\b\)?(?:\s*\|\|\s*[^;\n]{0,20})?[ \t]*(?:;|\n|$)/g
  while ((match = aliasRe.exec(text))) {
    const alias = escapeRegExp(match[1])
    const aliasDot = new RegExp(
      `\\b${alias}\\s*(?:\\?\\.|\\.)\\s*([A-Za-z_$][\\w$]*)`,
      'g'
    )
    let inner
    while ((inner = aliasDot.exec(text))) {
      add(inner[1])
    }
    const aliasBracket = new RegExp(
      `\\b${alias}\\s*(?:\\?\\.)?\\[\\s*['"]([A-Za-z_$][\\w$]*)['"]\\s*\\]`,
      'g'
    )
    while ((inner = aliasBracket.exec(text))) {
      add(inner[1])
    }
    const aliasDestr = new RegExp(
      `\\{([^{}]*)\\}\\s*=\\s*${alias}\\b`,
      'g'
    )
    while ((inner = aliasDestr.exec(text))) {
      for (const part of inner[1].split(',')) {
        const name = part.split(':')[0].split('=')[0].trim()
        if (/^[A-Za-z_$][\w$]*$/.test(name)) {
          add(name)
        }
      }
    }
  }
  return keys
}

// 扫出 WXML 中指定组件标签上的冒号形式事件绑定与处理函数名：
// [{ event, handler }]；动态处理函数（{{ }}）跳过。
function extractComponentEventBindings(wxml, tag) {
  const text = stripComments(wxml)
  const safeTag = escapeRegExp(tag)
  const tagRe = new RegExp(
    `<${safeTag}(?=[\\s/>])((?:[^>"']|"[^"]*"|'[^']*')*?)/?>`,
    'g'
  )
  const bindRe =
    /(?:^|\s)(?:bind|catch|capture-bind|capture-catch|mut-bind):([A-Za-z0-9_-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g
  const bindings = []
  let tagMatch
  while ((tagMatch = tagRe.exec(text))) {
    const attrs = tagMatch[1] || ''
    let bindMatch
    bindRe.lastIndex = 0
    while ((bindMatch = bindRe.exec(attrs))) {
      const handler = String(
        bindMatch[2] !== undefined ? bindMatch[2] : bindMatch[3] || ''
      ).trim()
      if (!handler || handler.indexOf('{{') > -1) {
        continue
      }
      bindings.push({ event: bindMatch[1], handler })
    }
  }
  return bindings
}

// 同一 WXML 里用不带冒号的原生事件绑定（bindtap / bindinput / catchtap 等）
// 绑定的处理函数名集合。
function extractNativeEventHandlers(wxml) {
  const text = stripComments(wxml)
  const handlers = new Set()
  const re =
    /(?:^|\s)(?:bind|catch|capture-bind|capture-catch|mut-bind)(?![:])([a-z]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g
  let match
  while ((match = re.exec(text))) {
    const handler = String(
      match[2] !== undefined ? match[2] : match[3] || ''
    ).trim()
    if (handler && handler.indexOf('{{') === -1) {
      handlers.add(handler)
    }
  }
  return handlers
}

// 校验一份 WXML 里组件事件处理函数对 detail 的读取。
// components: { 标签名: extractTriggerEventPayloads 返回值 }
// 未登记的标签 / 未触发的事件 / 未知载荷 / 处理函数缺失都跳过（由其它节负责）。
function checkComponentEventDetails(wxml, ts, components) {
  const problems = []
  const map = components || {}
  const tsText = String(ts || '')
  const nativeHandlers = extractNativeEventHandlers(wxml)
  const reported = {}
  for (const tag of Object.keys(map)) {
    const payloads = map[tag] || {}
    const lowered = {}
    for (const event of Object.keys(payloads)) {
      lowered[event.toLowerCase()] = payloads[event]
    }
    for (const binding of extractComponentEventBindings(wxml, tag)) {
      const info = lowered[binding.event.toLowerCase()]
      if (!info || !info.known) {
        continue
      }
      if (nativeHandlers.has(binding.handler)) {
        continue
      }
      const body = findHandlerBody(tsText, binding.handler)
      if (!body) {
        continue
      }
      for (const key of extractDetailReads(body)) {
        if (info.keys.indexOf(key) > -1) {
          continue
        }
        const sig =
          tag + '.' + binding.event + '.' + binding.handler + '.' + key
        if (reported[sig]) {
          continue
        }
        reported[sig] = true
        const available = info.keys.length ? info.keys.join('/') : '无'
        problems.push(
          `<${tag}> 的 bind:${binding.event} 处理函数 ${binding.handler} 读取了 detail.${key}，但触发 ${binding.event} 时的 detail 只有：${available}`
        )
      }
    }
  }
  return problems
}

// 统计一份 WXML 里绑定到已登记组件上的冒号事件绑定数（供 check-project 汇报）。
function countComponentEventDetailBindings(wxml, components) {
  let count = 0
  for (const tag of Object.keys(components || {})) {
    count += extractComponentEventBindings(wxml, tag).length
  }
  return count
}

module.exports = {
  extractTriggerEventPayloads,
  extractDetailReads,
  extractComponentEventBindings,
  extractNativeEventHandlers,
  checkComponentEventDetails,
  countComponentEventDetailBindings
}
