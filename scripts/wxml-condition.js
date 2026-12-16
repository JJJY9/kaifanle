/**
 * WXML 条件指令结构校验的纯函数（供 scripts/check-project.js 与单测共用）：
 * - wx:elif / wx:else 必须紧跟在 wx:if / wx:elif 兄弟元素之后（中间只能有空白或注释，
 *   不能夹其它元素或非空白文本），否则条件链断开：wx:else 不再受前面的 wx:if 约束、
 *   两个分支会同时渲染或永远走不到，属于改模板时最常见的静默错乱。
 * - 同一元素只能带一个条件指令（wx:if / wx:elif / wx:else）。
 * - wx:key 只能是字段名或 *this，不能写 {{}} 插值（会被当成字面量字符串），
 *   且只能配合 wx:for 使用。
 */

function stripComments(source) {
  // 注释替换成等量空白（保留换行），避免把注释前后的文本块粘在一起
  return String(source || '').replace(/<!--[\s\S]*?-->/g, m =>
    m.replace(/[^\n]/g, ' ')
  )
}

// 解析标签属性串为 { name: value }；无值属性（如 wx:else）记为 ''。
function parseAttrs(text) {
  const attrs = {}
  const re = /([^\s=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'))?/g
  let match
  while ((match = re.exec(String(text || '')))) {
    const name = match[1]
    if (name === '/') {
      continue
    }
    const value =
      match[2] !== undefined ? match[2] : match[3] !== undefined ? match[3] : ''
    if (!(name in attrs)) {
      attrs[name] = value
    }
  }
  return attrs
}

// 把 WXML 解析成轻量元素树：{ name, attrs, children }，
// 非空白文本块作为 { name: '#text', text } 节点保留（用于判断条件链是否被文本打断）。
// 标签配对错误由 check-project.js 第 5 节负责，这里遇到不匹配的闭合标签尽量弹回同名开标签。
function parseWxmlTree(source) {
  const text = stripComments(source)
  const tagRe = /<(\/?)([a-zA-Z][a-zA-Z0-9-]*)((?:[^>"']|"[^"]*"|'[^']*')*?)(\/?)>/g
  const root = { name: '#root', attrs: {}, children: [] }
  const stack = [root]
  const pushText = chunk => {
    const trimmed = String(chunk || '')
      .replace(/\s+/g, ' ')
      .trim()
    if (trimmed) {
      stack[stack.length - 1].children.push({
        name: '#text',
        attrs: {},
        children: [],
        text: trimmed
      })
    }
  }
  let last = 0
  let match
  while ((match = tagRe.exec(text))) {
    pushText(text.slice(last, match.index))
    last = tagRe.lastIndex
    const closing = match[1] === '/'
    const name = match[2]
    const selfClosing = match[4] === '/'
    if (closing) {
      for (let i = stack.length - 1; i > 0; i--) {
        if (stack[i].name === name) {
          stack.length = i
          break
        }
      }
      continue
    }
    const node = { name, attrs: parseAttrs(match[3] || ''), children: [] }
    stack[stack.length - 1].children.push(node)
    if (!selfClosing) {
      stack.push(node)
    }
  }
  pushText(text.slice(last))
  return root
}

function conditionKinds(attrs) {
  const kinds = []
  if ('wx:if' in attrs) kinds.push('wx:if')
  if ('wx:elif' in attrs) kinds.push('wx:elif')
  if ('wx:else' in attrs) kinds.push('wx:else')
  return kinds
}

// 返回问题描述数组（空数组表示通过）。
function checkWxmlCondition(source) {
  const root = parseWxmlTree(source)
  const problems = []
  function visit(parent) {
    let prev = null
    for (const child of parent.children) {
      if (child.name === '#text') {
        // 非空白文本算作一个打断条件链的兄弟节点
        prev = child
        continue
      }
      const kinds = conditionKinds(child.attrs)
      if (kinds.length > 1) {
        problems.push(
          `<${child.name}> 同时使用了 ${kinds.join(
            ' 和 '
          )}（同一元素只能带一个条件指令）`
        )
      }
      const kind = kinds[0]
      if (kind === 'wx:elif' || kind === 'wx:else') {
        if (!prev) {
          problems.push(
            `<${child.name}> 的 ${kind} 前面没有 wx:if / wx:elif 兄弟元素（条件链断开）`
          )
        } else if (prev.name === '#text') {
          problems.push(
            `<${child.name}> 的 ${kind} 与前面的 wx:if 之间夹了文本（条件链断开）`
          )
        } else if (!('wx:if' in prev.attrs) && !('wx:elif' in prev.attrs)) {
          problems.push(
            `<${child.name}> 的 ${kind} 前面的兄弟元素没有 wx:if / wx:elif（条件链断开）`
          )
        }
      }
      if ('wx:key' in child.attrs) {
        const key = String(child.attrs['wx:key'] || '').trim()
        if (!key) {
          problems.push(
            `<${child.name}> 的 wx:key 不能为空，请写字段名或 *this`
          )
        } else if (key.indexOf('{{') > -1) {
          problems.push(
            `<${child.name}> 的 wx:key="${key}" 不能是 {{}} 插值，请直接写字段名或 *this`
          )
        }
        if (!('wx:for' in child.attrs)) {
          problems.push(`<${child.name}> 的 wx:key 只能配合 wx:for 使用`)
        }
      }
      visit(child)
      prev = child
    }
  }
  visit(root)
  return problems
}

module.exports = {
  parseAttrs,
  parseWxmlTree,
  checkWxmlCondition
}
