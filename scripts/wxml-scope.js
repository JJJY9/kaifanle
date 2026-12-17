/**
 * WXML 模板表达式作用域一致性校验的纯函数（供 scripts/check-project.js 与单测共用）：
 * wxml-data.js 把全文件的 wx:for-item / wx:for-index 当作并集放行，发现不了「循环改名后
 * 模板还引用旧名」这类错误：`wx:for-item="dish"` 的循环里写 `{{item.name}}`，wxml-data
 * 会因 item 在全文件清单里而放行，但小程序运行时 item 是 undefined，列表静默渲染为空。
 * 本模块按元素树逐层追踪作用域：
 * - 根作用域只有 wxs module 名；同目录 TS 的 data / properties / setData 等字段始终可读；
 * - wx:for 表达式在外层作用域求值，该元素其余属性与子节点在「外层 + item/index 别名」里求值；
 * - 未在作用域链、TS 字段或 wxs module 里的顶层标识符一律报错；
 * - wx:for-item / wx:for-index 必须是合法且互不相同的变量名（不能为空、不能 {{}} 插值）。
 */

const condition = require('./wxml-condition')
const data = require('./wxml-data')

const IDENT_RE = /^[A-Za-z_$][A-Za-z0-9_$]*$/
const LOOP_ATTRS = new Set(['wx:for', 'wx:for-item', 'wx:for-index', 'wx:key'])

function collectWxsModules(source) {
  const mods = new Set()
  const text = String(source || '').replace(/<!--[\s\S]*?-->/g, '')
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

// 返回问题描述数组（空数组表示通过）。
function checkWxmlScope(wxmlSource, tsSource, options) {
  const opts = options || {}
  const defined =
    opts.defined instanceof Set
      ? opts.defined
      : data.collectTsDefined(tsSource || '')
  const wxsModules =
    opts.wxsModules instanceof Set
      ? opts.wxsModules
      : collectWxsModules(wxmlSource)
  const root = condition.parseWxmlTree(wxmlSource)
  const problems = []
  const seen = new Set()
  const report = message => {
    if (!seen.has(message)) {
      seen.add(message)
      problems.push(message)
    }
  }

  // 全文件的自定义循环别名，用于给未绑定引用提供更准确的提示
  const customAliases = new Set()
  const aliasRe = /wx:for-(?:item|index)\s*=\s*["']([^"'{}]+)["']/g
  let aliasMatch
  while ((aliasMatch = aliasRe.exec(String(wxmlSource || '')))) {
    const value = aliasMatch[1].trim()
    if (value) {
      customAliases.add(value)
    }
  }

  function scan(text, where, scope, tag) {
    for (const expr of data.extractExpressions(text)) {
      for (const id of data.extractIdentifiers(expr)) {
        if (scope.has(id) || defined.has(id) || wxsModules.has(id)) {
          continue
        }
        let hint = ''
        if (id === 'item' || id === 'index') {
          hint = '（wx:for 默认的 item/index 只在循环内有效）'
        } else if (customAliases.has(id)) {
          hint = `（${id} 是 wx:for-item/wx:for-index 别名，只在对应循环内有效）`
        }
        report(
          `<${tag}> ${where} 引用了 {{${id}}}，但当前作用域没有这个变量${hint}`
        )
      }
    }
  }

  function readAlias(node, attr) {
    const raw = String(node.attrs[attr] || '').trim()
    const label = `<${node.name}> 的 ${attr}`
    if (!raw) {
      report(`${label} 不能为空`)
      return null
    }
    if (raw.indexOf('{{') > -1) {
      report(`${label}="${raw}" 不能使用 {{}} 插值，请直接写变量名`)
      return null
    }
    if (!IDENT_RE.test(raw)) {
      report(`${label}="${raw}" 不是合法的变量名`)
      return null
    }
    return raw
  }

  function visit(node, scope) {
    if (node.name === '#text') {
      scan(node.text || '', '文本', scope, '#text')
      return
    }
    const attrs = node.attrs || {}
    let nodeScope = scope
    if ('wx:for' in attrs) {
      scan(attrs['wx:for'], '属性 wx:for', scope, node.name)
      nodeScope = new Set(scope)
      let itemAlias = 'item'
      let indexAlias = 'index'
      if ('wx:for-item' in attrs) {
        const alias = readAlias(node, 'wx:for-item')
        if (alias) {
          itemAlias = alias
        }
      }
      if ('wx:for-index' in attrs) {
        const alias = readAlias(node, 'wx:for-index')
        if (alias) {
          indexAlias = alias
        }
      }
      if (itemAlias === indexAlias) {
        report(
          `<${node.name}> 的循环变量 item 与 index 同名（"${itemAlias}"），请修改 wx:for-item 或 wx:for-index`
        )
      }
      nodeScope.add(itemAlias)
      nodeScope.add(indexAlias)
    }
    for (const key of Object.keys(attrs)) {
      if (LOOP_ATTRS.has(key)) {
        continue
      }
      const value = attrs[key]
      if (typeof value === 'string' && value.indexOf('{{') > -1) {
        scan(value, `属性 ${key}`, nodeScope, node.name)
      }
    }
    for (const child of node.children || []) {
      visit(child, nodeScope)
    }
  }

  visit(root, new Set())
  return problems
}

module.exports = {
  collectWxsModules,
  checkWxmlScope
}
