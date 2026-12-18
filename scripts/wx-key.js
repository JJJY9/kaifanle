/**
 * WXML wx:key 取值有效性静态校验纯函数（供 scripts/check-project.js 与单测共用）：
 * 微信规定 wx:key 只能是两种形式：
 * - 保留字 *this（列表项本身就是唯一值时，如字符串 / 数字数组）；
 * - 字符串，代表 item 的某个唯一属性名（如 id / key）。
 * 常见误用 wx:key="index" 并不会引用循环下标变量，而是被当成 item.index——
 * 列表项没有 index 字段时所有项 key 都是 undefined，等价于没写 key（devtools
 * 警告、列表增删重排时节点复用错位）；写成 wx:for-item 变量名（如默认 item）
 * 取的是 item.item；写成 {{...}} 动态表达式也不受支持（wx:key 只接受静态字符串）。
 * 缺失 wx:key 仍由 5.5 节（scripts/wxml-refs.js）校验，这里只管取值。
 * 注释与字符串里不出现在标签上的内容不参与匹配。
 */

const TAG_RE = /<([a-zA-Z][a-zA-Z0-9-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/g
const ATTR_RE = /(?:^|\s)([A-Za-z0-9_:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g
const PROP_NAME_RE = /^[A-Za-z_$][A-Za-z0-9_$]*$/

function stripComments(source) {
  return String(source || '').replace(/<!--[\s\S]*?-->/g, '')
}

function parseTagAttrs(attrs) {
  const map = {}
  const re = new RegExp(ATTR_RE.source, 'g')
  let match
  while ((match = re.exec(attrs))) {
    map[match[1]] = match[2] !== undefined ? match[2] : match[3] || ''
  }
  return map
}

function hasOwn(map, key) {
  return Object.prototype.hasOwnProperty.call(map, key)
}

// wx:for-index / wx:for-item 的静态变量名；未写取默认值，写成 {{ }} 动态值返回 ''
// （无法静态判定，跳过对应规则不误报）。
function staticVarName(value, fallback) {
  if (value === undefined) {
    return fallback
  }
  const trimmed = String(value).trim()
  if (!trimmed) {
    return fallback
  }
  if (trimmed.indexOf('{{') > -1 || trimmed.indexOf('}}') > -1) {
    return ''
  }
  return trimmed
}

function isDynamic(value) {
  return value.indexOf('{{') > -1 || value.indexOf('}}') > -1
}

// 返回所有带 wx:for 的标签上 wx:key 取值的问题描述数组（空数组表示通过）。
function findKeyProblems(source) {
  const text = stripComments(source)
  const problems = []
  const tagRe = new RegExp(TAG_RE.source, 'g')
  let match
  while ((match = tagRe.exec(text))) {
    const name = match[1]
    const attrs = parseTagAttrs(match[2] || '')
    if (!hasOwn(attrs, 'wx:for') || !hasOwn(attrs, 'wx:key')) {
      continue
    }
    const rawKey = String(attrs['wx:key'] || '').trim()
    if (!rawKey) {
      problems.push(`<${name}> 的 wx:key 值为空，应写 *this 或列表项的唯一属性名`)
      continue
    }
    if (isDynamic(rawKey)) {
      problems.push(
        `<${name}> 的 wx:key="${rawKey}" 使用了动态表达式，wx:key 只支持静态的 *this 或 item 属性名`
      )
      continue
    }
    const indexVar = staticVarName(attrs['wx:for-index'], 'index')
    if (indexVar && rawKey === indexVar) {
      problems.push(
        `<${name}> 的 wx:key="${rawKey}" 指向循环下标变量而不是 item 属性（会被当成 item.${rawKey}）；字符串/数字数组用 *this，对象数组用唯一字段名`
      )
      continue
    }
    const itemVar = staticVarName(attrs['wx:for-item'], 'item')
    if (itemVar && rawKey === itemVar) {
      problems.push(
        `<${name}> 的 wx:key="${rawKey}" 写成了循环项变量名而不是 item 的属性（会被当成 item.${rawKey}）；请改用列表项的唯一字段名或 *this`
      )
      continue
    }
    if (rawKey === '*this') {
      continue
    }
    if (!PROP_NAME_RE.test(rawKey)) {
      problems.push(
        `<${name}> 的 wx:key="${rawKey}" 不是合法属性名，wx:key 只能是 *this 或 item 的唯一属性名`
      )
    }
  }
  return problems
}

function countWxForTags(source) {
  const text = stripComments(source)
  const tagRe = new RegExp(TAG_RE.source, 'g')
  let count = 0
  let match
  while ((match = tagRe.exec(text))) {
    const attrs = parseTagAttrs(match[2] || '')
    if (hasOwn(attrs, 'wx:for')) {
      count++
    }
  }
  return count
}

module.exports = {
  findKeyProblems,
  countWxForTags
}
