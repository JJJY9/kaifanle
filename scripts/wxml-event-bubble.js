/**
 * WXML 嵌套事件绑定冒泡一致性静态校验纯函数（供 scripts/check-project.js 与单测共用）：
 * 冒泡事件（tap / longpress / touchstart / touchmove / touchend / touchcancel）在子元素
 * 触发后会逐层向上冒泡到每一层祖先元素。如果祖先元素上用 bind<event> / bind:<event> /
 * mut-bind:<event> 绑定了同一事件的处理器，而内部元素也用 bind（或 mut-bind）绑定同一
 * 事件——没有用 catch 截断冒泡、内外之间也没有 catch 边界——那么操作内部元素时里外两个
 * 处理器都会被触发：整卡 bindtap 打开详情页、内部「收藏」按钮写成 bindtap，点收藏会同时
 * 跳转；外层 bindlongpress 复制整单、内部 bindlongpress 复制单品，长按会两个一起跑。
 * 微信对这类重叠绑定不报错也没有警告，只能靠静态规则拦住：
 * - 内层同事件必须用 catch<event> / catch:<event>（仓库约定 catchtap / catchlongpress），
 *   或者内外之间隔一个 catch 边界容器（如弹层 .sheet 的 catchtap="noop"）——catch 节点
 *   会把冒泡在该层截断，其子树里的 handler 不会再触发更外层祖先；
 * - capture-bind:tap 属于捕获阶段监听（有意与冒泡绑定并存用于观测），不计入冒泡栈，
 *   也不重置冒泡栈；capture-catch 会截断传播，按 catch 边界重置；
 * - 同一元素对同一事件同时写 bind 与 catch（两个处理器都会执行）、或写重复的
 *   bindtap 与 bind:tap（两次都触发），一并报出；
 * - 动态绑定（bindtap="{{fn}}"）同样会冒泡，按已绑定处理；注释不参与匹配。
 */

const { parseWxmlTree } = require('./wxml-condition')

const BUBBLING_EVENTS = [
  'tap',
  'longpress',
  'touchstart',
  'touchmove',
  'touchend',
  'touchcancel'
]

function eventBindingPrefix(key, event) {
  const re = new RegExp('^(bind|catch|capture-bind|capture-catch|mut-bind):?' + event + '$')
  const match = re.exec(String(key || ''))
  return match ? match[1] : ''
}

// 提取单个元素上某个事件的绑定：返回 { binds, catches, captureBinds }
// 每项为 { key, handler }，handler 为绑定值（动态表达式原样保留）。
function classifyBindings(attrs, event) {
  const binds = []
  const catches = []
  const captureBinds = []
  for (const key of Object.keys(attrs || {})) {
    const prefix = eventBindingPrefix(key, event)
    if (!prefix) {
      continue
    }
    const entry = { key, handler: String(attrs[key] || '').trim() }
    if (prefix === 'capture-bind') {
      captureBinds.push(entry)
    } else if (prefix === 'catch' || prefix === 'capture-catch') {
      catches.push(entry)
    } else {
      binds.push(entry)
    }
  }
  return { binds, catches, captureBinds }
}

function describeBinding(node, entry) {
  const handler = entry.handler ? `="${entry.handler}"` : ''
  return `<${node.name} ${entry.key}${handler}>`
}

// 返回问题描述数组（空数组表示通过）。
function findEventBubbleProblems(source) {
  const root = parseWxmlTree(source)
  const problems = []

  function visit(node, bubbled) {
    const attrs = node.attrs || {}
    let next = bubbled
    for (const event of BUBBLING_EVENTS) {
      const { binds, catches } = classifyBindings(attrs, event)
      if (!binds.length && !catches.length) {
        continue
      }
      const ancestors = bubbled[event] || []
      if (binds.length && catches.length) {
        problems.push(
          `${describeBinding(node, binds[0])} 对 ${event} 同时写了 ${binds[0].key} 与 ${catches[0].key}：两个处理器都会执行，请只保留一个（阻止冒泡用 catch，普通监听用 bind）`
        )
      }
      if (binds.length > 1) {
        problems.push(
          `${describeBinding(node, binds[0])} 对 ${event} 重复绑定了 ${binds
            .map(b => b.key)
            .join(' 与 ')}：同一事件会触发两次，请只保留一个`
        )
      }
      if (binds.length && ancestors.length) {
        const outer = ancestors[ancestors.length - 1]
        problems.push(
          `${describeBinding(node, binds[0])} 位于外层 ${outer} 的 ${event} 冒泡范围内：操作内部元素时会同时触发外层处理器；内层请改用 catch${event} / catch:${event}，或在内外之间加 catch 边界`
        )
      }
      if (catches.length) {
        next = Object.assign({}, next, { [event]: [] })
      } else if (binds.length) {
        next = Object.assign({}, next, {
          [event]: ancestors.concat([describeBinding(node, binds[0])])
        })
      }
    }
    for (const child of node.children || []) {
      if (child.name === '#text') {
        continue
      }
      visit(child, next)
    }
  }

  visit(root, {})
  return problems
}

// 统计参与冒泡校验的事件绑定数量（用于确认检查确实扫到了东西）。
function countEventBindings(source) {
  const root = parseWxmlTree(source)
  let count = 0
  function visit(node) {
    const attrs = node.attrs || {}
    for (const event of BUBBLING_EVENTS) {
      const { binds, catches } = classifyBindings(attrs, event)
      count += binds.length + catches.length
    }
    for (const child of node.children || []) {
      visit(child)
    }
  }
  visit(root)
  return count
}

module.exports = {
  BUBBLING_EVENTS,
  findEventBubbleProblems,
  countEventBindings
}
