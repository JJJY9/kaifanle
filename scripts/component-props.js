/**
 * 自定义组件属性声明一致性的静态校验纯函数（供 scripts/check-project.js 与单测共用）：
 * - WXML 里给自定义组件标签传的每个属性（排除 class/style/id/slot/hidden 等内置属性、
 *   wx:* 指令、data-* / mark:* / generic:*、bind/catch 事件绑定）都必须在该组件的
 *   TS `properties` 里声明过，否则小程序静默忽略该属性（拼错属性名或组件改名后的残留）。
 * - 反向：组件 `properties` 里声明的每个属性都必须在某个 WXML 里被传入过，
 *   否则是死属性或改名遗漏（可在 allowUnused 里显式豁免保留的默认开关）。
 */

const { parseWxmlTree } = require('./wxml-condition')
const { BUILTIN_TAGS } = require('./wxml-tags')

// 自定义组件标签上与小程框架相关的内置属性，不属于组件 properties。
const STANDARD_ATTRS = new Set([
  'class',
  'style',
  'id',
  'slot',
  'hidden',
  'role',
  'generic:component'
])

function isStandardComponentAttr(name) {
  if (STANDARD_ATTRS.has(name)) {
    return true
  }
  if (/^(wx:|data-|mark:|generic:|aria-)/.test(name)) {
    return true
  }
  if (/^(capture-bind|capture-catch|mut-bind)/.test(name)) {
    return true
  }
  if (/^(bind|catch)/.test(name)) {
    return true
  }
  return false
}

// 去掉 // 与 /* */ 注释（字符串内的 // 不当注释），保留字符串原文。
function stripComments(source) {
  const text = String(source || '')
  let out = ''
  let i = 0
  while (i < text.length) {
    const ch = text[i]
    const next = text[i + 1]
    if (ch === '"' || ch === "'" || ch === '`') {
      const quote = ch
      out += ch
      i++
      while (i < text.length && text[i] !== quote) {
        if (text[i] === '\\' && i + 1 < text.length) {
          out += text[i] + text[i + 1]
          i += 2
          continue
        }
        out += text[i]
        i++
      }
      if (i < text.length) {
        out += text[i]
        i++
      }
      continue
    }
    if (ch === '/' && next === '/') {
      while (i < text.length && text[i] !== '\n') {
        out += ' '
        i++
      }
      continue
    }
    if (ch === '/' && next === '*') {
      out += '  '
      i += 2
      while (i < text.length && !(text[i] === '*' && text[i + 1] === '/')) {
        out += text[i] === '\n' ? '\n' : ' '
        i++
      }
      if (i < text.length) {
        out += '  '
        i += 2
      }
      continue
    }
    out += ch
    i++
  }
  return out
}

// 从 index 起跳过一段字符串字面量（index 处应为引号），返回字符串之后的下标。
function skipString(text, index) {
  const quote = text[index]
  let i = index + 1
  while (i < text.length && text[i] !== quote) {
    if (text[i] === '\\' && i + 1 < text.length) {
      i += 2
      continue
    }
    i++
  }
  return i < text.length ? i + 1 : i
}

// 找到与 openIndex 处 '{' 配对的 '}' 下标；找不到返回 -1。
function findMatchingBrace(text, openIndex) {
  let depth = 0
  for (let i = openIndex; i < text.length; i++) {
    const ch = text[i]
    if (ch === '"' || ch === "'" || ch === '`') {
      i = skipString(text, i) - 1
      continue
    }
    if (ch === '{') {
      depth++
    } else if (ch === '}') {
      depth--
      if (depth === 0) {
        return i
      }
    }
  }
  return -1
}

// 从组件 TS 源码的 `properties: { ... }` 字面量里提取属性名（保持声明顺序、去重）。
function extractComponentProperties(tsSource) {
  const text = stripComments(tsSource)
  const match = /\bproperties\s*:\s*\{/.exec(text)
  if (!match) {
    return []
  }
  const open = text.indexOf('{', match.index)
  const close = findMatchingBrace(text, open)
  if (close < 0) {
    return []
  }
  const body = text.slice(open + 1, close)
  const names = []
  const seen = {}
  let depth = 0
  let start = 0
  const flush = (chunk) => {
    const entry = chunk.trim()
    if (!entry) {
      return
    }
    const colon = entry.indexOf(':')
    let key = (colon > -1 ? entry.slice(0, colon) : entry).trim()
    if (!key || key[0] === '[' || key[0] === '.') {
      return
    }
    if (
      (key[0] === '"' && key[key.length - 1] === '"') ||
      (key[0] === "'" && key[key.length - 1] === "'")
    ) {
      key = key.slice(1, -1).trim()
    }
    if (!/^[A-Za-z_$][\w$]*$/.test(key) || seen[key]) {
      return
    }
    seen[key] = true
    names.push(key)
  }
  for (let i = 0; i < body.length; i++) {
    const ch = body[i]
    if (ch === '"' || ch === "'" || ch === '`') {
      i = skipString(body, i) - 1
      continue
    }
    if (ch === '{' || ch === '[' || ch === '(') {
      depth++
    } else if (ch === '}' || ch === ']' || ch === ')') {
      depth--
    } else if (ch === ',' && depth === 0) {
      flush(body.slice(start, i))
      start = i + 1
    }
  }
  flush(body.slice(start))
  return names
}

// 提取 WXML 中自定义组件标签的每次使用（{ tag, attrs }）。
// componentNames 为空时取全部非内置标签。
function extractComponentUsages(wxmlSource, componentNames) {
  const allowed =
    componentNames === undefined
      ? null
      : componentNames instanceof Set
        ? componentNames
        : new Set(componentNames)
  const usages = []
  const root = parseWxmlTree(wxmlSource)
  function visit(node) {
    if (
      node.name !== '#root' &&
      node.name !== '#text' &&
      !BUILTIN_TAGS.has(node.name) &&
      (!allowed || allowed.has(node.name))
    ) {
      usages.push({ tag: node.name, attrs: Object.keys(node.attrs) })
    }
    ;(node.children || []).forEach(visit)
  }
  visit(root)
  return usages
}

function toPropSets(components) {
  const map = {}
  Object.keys(components || {}).forEach((tag) => {
    const value = components[tag]
    map[tag] =
      value instanceof Set
        ? value
        : new Set(Array.isArray(value) ? value : Object.keys(value || {}))
  })
  return map
}

// 正向校验：组件标签上传入的属性必须在组件 properties 中声明过。
// components: { [tagName]: string[] | Set | { prop: ... } }；不在其中的标签跳过。
function checkComponentProps(wxmlSource, components) {
  const propSets = toPropSets(components)
  const problems = []
  const usages = extractComponentUsages(wxmlSource, Object.keys(propSets))
  usages.forEach((usage) => {
    const declared = propSets[usage.tag]
    usage.attrs.forEach((attr) => {
      if (isStandardComponentAttr(attr) || declared.has(attr)) {
        return
      }
      const list = Array.from(declared).join(', ')
      problems.push(
        `<${usage.tag}> 传入了未声明的属性 "${attr}"（组件 properties 里没有；可选：${list || '无'}）`
      )
    })
  })
  return problems
}

// 收集所有 WXML 里传给各组件的属性名：{ [tag]: Set<attrName> }。
function collectPassedProps(usages) {
  const passed = {}
  ;(usages || []).forEach((usage) => {
    if (!passed[usage.tag]) {
      passed[usage.tag] = new Set()
    }
    ;(usage.attrs || []).forEach((attr) => passed[usage.tag].add(attr))
  })
  return passed
}

// 反向校验：组件声明了却从未被任何 WXML 传入的属性。
// allowUnused: ['tag.prop'] 显式豁免（保留的默认开关等）。
function findUnusedComponentProps(components, usages, allowUnused) {
  const propSets = toPropSets(components)
  const passed = collectPassedProps(usages)
  const allow = new Set(allowUnused || [])
  const problems = []
  Object.keys(propSets).forEach((tag) => {
    const used = passed[tag] || new Set()
    propSets[tag].forEach((prop) => {
      if (used.has(prop) || allow.has(`${tag}.${prop}`)) {
        return
      }
      problems.push(
        `组件 ${tag} 的 properties.${prop} 从未被任何 WXML 传入（死属性或改名遗漏）`
      )
    })
  })
  return problems
}

module.exports = {
  isStandardComponentAttr,
  extractComponentProperties,
  extractComponentUsages,
  checkComponentProps,
  collectPassedProps,
  findUnusedComponentProps
}
