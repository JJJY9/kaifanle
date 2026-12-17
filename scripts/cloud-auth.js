/**
 * 云函数 route() 路由权限闸门静态校验纯函数
 * （供 scripts/check-project.js 与单测共用）：
 * 云函数 api/index.js 的 68 个动作全部走同一个入口 route(action, payload, openid)，
 * 权限校验全靠各处理函数自觉调用 requireAdmin(openid) 或按 openid 做归属过滤——
 * 漏写时运行时不报错，普通用户就能直接改菜单、看统计、操作别人的订单。
 * 本模块对路由做「权限分类登记 + 闸门核验」：
 * - 每个 case 必须能解析出 return 的处理函数及其实参（payload / openid 是否传入）；
 * - 处理函数必须在同文件顶层有定义；声明了 openid 形参时路由必须真的传入；
 * - 管理员动作（admin）处理函数必须直接或经同文件辅助函数间接调用 requireAdmin；
 * - 用户动作（user）必须接收并实际使用 openid（按归属过滤 / 决定管理员视角）；
 * - 公开动作（public）不得依赖 openid，也不得调用 requireAdmin；
 * - 登记表 ACTION_ROLES 必须与路由一一对应（新增动作未登记、已删动作未清理都报错）；
 * - requireAdmin 实现必须调用 isAdminOpenid，route() 必须保留 default 抛出未知操作。
 * 解析前先把注释与字符串内容替换为等长空白（保留引号与换行），行号不变；
 * 模板字符串整体掩码（不求值 ${} 内部表达式，云函数里不存在模板内调用）。
 */

const ROLES = ['admin', 'user', 'public']

// 各路由动作的权限分类（新增 case 时必须在这里登记，否则自检报错）。
// admin  = 管理员专属，处理函数必须经过 requireAdmin；
// user   = 登录用户可用，处理函数必须用 openid 做归属过滤；
// public = 无需身份，路由不得向处理函数传 openid。
const ACTION_ROLES = {
  // —— 公开（无需身份）——
  getCategories: 'public',
  getKitchenStatus: 'public',
  getDishStats: 'public', // 菜谱页公开聚合统计（只返回计数与均值）
  getMenuForDate: 'public',
  getWeekMenus: 'public',

  // —— 登录用户（按 openid 归属）——
  getDishes: 'user',
  getDish: 'user',
  getOrders: 'user',
  getOrdersPage: 'user',
  getLastOrder: 'user',
  getMyActiveOrder: 'user',
  getMyPendingReviewCount: 'user',
  getMyStats: 'user',
  getOrder: 'user',
  createOrder: 'user',
  cancelOrder: 'user',
  updateOrderNote: 'user',
  sendOrderMessage: 'user',
  updateOrderSlot: 'user',
  urgeOrder: 'user',
  rateOrder: 'user',
  getMe: 'user',
  initDb: 'user', // 一次性初始化：仅首次调用者可引导出管理员
  getBusiness: 'user',
  getMyProfile: 'user',
  saveMyProfile: 'user',
  getFavorites: 'user',
  saveFavorites: 'user',
  getEaten: 'user',
  saveEaten: 'user',
  getMySpecialDays: 'user',
  getCoupons: 'user',
  getMyExpiringCoupons: 'user',
  claimCoupon: 'user',
  useCoupon: 'user',
  releaseCoupon: 'user',
  createWish: 'user',
  getWishes: 'user',
  deleteWish: 'user', // 管理员可删任意愿望，普通用户只能撤回自己待安排的

  // —— 管理员专属（requireAdmin）——
  saveCategory: 'admin',
  moveCategory: 'admin',
  deleteCategory: 'admin',
  getAllOrders: 'admin',
  getOrdersInRange: 'admin',
  exportData: 'admin',
  getActiveOrders: 'admin',
  acceptPendingOrders: 'admin',
  replyRating: 'admin',
  updateOrderStatus: 'admin',
  toggleDishStatus: 'admin',
  batchUpdateDishCategory: 'admin',
  saveDish: 'admin',
  deleteDish: 'admin',
  moveDish: 'admin',
  updateBusiness: 'admin',
  getSpecialDays: 'admin',
  getStats: 'admin',
  getKitchenReport: 'admin',
  getDishSales: 'admin',
  getStockLogs: 'admin',
  createCoupon: 'admin',
  deleteCoupon: 'admin',
  getMenuTemplates: 'admin',
  saveMenuTemplates: 'admin',
  rollMenu: 'admin',
  saveMenu: 'admin',
  deleteMenu: 'admin',
  updateWish: 'admin'
}

// 会把括号当成语法结构而不是函数调用的关键字。
const CALL_KEYWORDS = new Set([
  'if',
  'for',
  'while',
  'switch',
  'catch',
  'function',
  'return',
  'typeof',
  'await',
  'new',
  'delete',
  'void',
  'in',
  'of',
  'instanceof',
  'else',
  'do',
  'try',
  'super',
  'this',
  'async',
  'yield',
  'throw',
  'case',
  'constructor'
])

// 把注释与字符串内容替换为等长空白：保留引号、换行与全部下标（行号不变）。
function maskSource(src) {
  const out = []
  let i = 0
  const n = src.length
  while (i < n) {
    const ch = src[i]
    const next = src[i + 1]
    if (ch === '/' && next === '/') {
      while (i < n && src[i] !== '\n') {
        out.push(' ')
        i++
      }
      continue
    }
    if (ch === '/' && next === '*') {
      out.push(' ', ' ')
      i += 2
      while (i < n && !(src[i] === '*' && src[i + 1] === '/')) {
        out.push(src[i] === '\n' ? '\n' : ' ')
        i++
      }
      if (i < n) {
        out.push(' ', ' ')
        i += 2
      }
      continue
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      const quote = ch
      out.push(quote)
      i++
      while (i < n && src[i] !== quote) {
        if (src[i] === '\\' && i + 1 < n) {
          out.push(' ')
          out.push(src[i + 1] === '\n' ? '\n' : ' ')
          i += 2
          continue
        }
        out.push(src[i] === '\n' ? '\n' : ' ')
        i++
      }
      if (i < n) {
        out.push(quote)
        i++
      }
      continue
    }
    out.push(ch)
    i++
  }
  return out.join('')
}

// 在掩码源码上从 openIndex（指向 '{'）找到配对的 '}' 下标。
function findBlockEnd(masked, openIndex) {
  let depth = 0
  for (let i = openIndex; i < masked.length; i++) {
    const c = masked[i]
    if (c === '{') {
      depth++
    } else if (c === '}') {
      depth--
      if (depth === 0) {
        return i
      }
    }
  }
  return -1
}

// 顶层（行首无缩进）function / async function 声明。
function extractFunctions(src, masked) {
  const mask = masked === undefined ? maskSource(src) : masked
  const fnMap = {}
  const re = /^(?:async\s+)?function\s+([A-Za-z_$][\w$]*)\s*\(([^)]*)\)\s*\{/gm
  let m
  while ((m = re.exec(mask))) {
    const braceIndex = m.index + m[0].length - 1
    const end = findBlockEnd(mask, braceIndex)
    if (end === -1) {
      continue
    }
    const params = m[2]
      .split(',')
      .map(p => p.trim())
      .filter(Boolean)
    fnMap[m[1]] = {
      name: m[1],
      params,
      body: mask.slice(braceIndex + 1, end),
      line: countLines(src, m.index)
    }
    re.lastIndex = end + 1
  }
  return fnMap
}

function countLines(src, index) {
  let line = 1
  for (let i = 0; i < index && i < src.length; i++) {
    if (src[i] === '\n') {
      line++
    }
  }
  return line
}

// 掩码函数体里出现过的调用名（排除关键字与属性调用 obj.fn()）。
function extractCalls(bodyMasked) {
  const out = new Set()
  const re = /([A-Za-z_$][\w$]*)\s*\(/g
  let m
  while ((m = re.exec(bodyMasked))) {
    const before = m.index > 0 ? bodyMasked[m.index - 1] : ''
    if (/[\w$.]/.test(before)) {
      continue
    }
    if (CALL_KEYWORDS.has(m[1])) {
      continue
    }
    out.add(m[1])
  }
  return out
}

// 从 fromName 出发（含自身），沿同文件顶层函数调用图能否到达 targetName。
function transitivelyCalls(fnMap, fromName, targetName) {
  const stack = [fromName]
  const visited = new Set()
  while (stack.length) {
    const name = stack.pop()
    if (visited.has(name)) {
      continue
    }
    visited.add(name)
    const fn = fnMap[name]
    if (!fn) {
      continue
    }
    for (const call of extractCalls(fn.body)) {
      if (call === targetName) {
        return true
      }
      if (fnMap[call]) {
        stack.push(call)
      }
    }
  }
  return false
}

// 解析 route() 的 switch (action) 分支：每个 case 的动作名、行号与 return 的处理函数调用实参。
// route() 缺失或格式无法识别时返回 null。
function extractRouteCases(src, masked) {
  const mask = masked === undefined ? maskSource(src) : masked
  const header = /(?:async\s+)?function\s+route\s*\(([^)]*)\)\s*\{/.exec(mask)
  if (!header) {
    return null
  }
  const braceIndex = header.index + header[0].length - 1
  const end = findBlockEnd(mask, braceIndex)
  if (end === -1) {
    return null
  }
  const bodyStart = braceIndex + 1
  const body = mask.slice(bodyStart, end)

  // 掩码后字符串内容变成空白，case 'getX': 表现为 case '    ':，用空白长度回原文取动作名。
  const labelRe = /case\s+'(\s*)'\s*:|default\s*:/g
  const labels = []
  let lm
  while ((lm = labelRe.exec(body))) {
    labels.push({
      index: lm.index,
      endIndex: lm.index + lm[0].length,
      isDefault: lm[1] === undefined,
      action: lm[1] === undefined
        ? null
        : src.slice(
            bodyStart + lm.index + lm[0].indexOf("'") + 1,
            bodyStart + lm.index + lm[0].indexOf("'") + 1 + lm[1].length
          )
    })
  }
  const cases = []
  let hasDefaultThrow = false
  for (let i = 0; i < labels.length; i++) {
    const label = labels[i]
    const segEnd = i + 1 < labels.length ? labels[i + 1].index : body.length
    const segment = body.slice(label.endIndex, segEnd)
    if (label.isDefault) {
      if (/\bthrow\b/.test(segment)) {
        hasDefaultThrow = true
      }
      continue
    }
    const retRe = /return\s+([A-Za-z_$][\w$]*)\s*\(/
    const rm = retRe.exec(segment)
    let handler = ''
    let args = []
    if (rm) {
      handler = rm[1]
      const openParen = bodyStart + label.endIndex + rm.index + rm[0].length - 1
      const closeParen = findParenEnd(mask, openParen)
      if (closeParen !== -1) {
        args = splitTopLevelArgs(src.slice(openParen + 1, closeParen))
      }
    }
    cases.push({
      action: label.action,
      handler,
      args,
      line: countLines(src, bodyStart + label.index)
    })
  }
  return { cases, hasDefaultThrow }
}

function findParenEnd(masked, openIndex) {
  let depth = 0
  for (let i = openIndex; i < masked.length; i++) {
    const c = masked[i]
    if (c === '(') {
      depth++
    } else if (c === ')') {
      depth--
      if (depth === 0) {
        return i
      }
    }
  }
  return -1
}

function splitTopLevelArgs(text) {
  const masked = maskSource(text)
  const args = []
  let depth = 0
  let start = 0
  for (let i = 0; i < masked.length; i++) {
    const c = masked[i]
    if (c === '(' || c === '[' || c === '{') {
      depth++
    } else if (c === ')' || c === ']' || c === '}') {
      depth--
    } else if (c === ',' && depth === 0) {
      args.push(text.slice(start, i).trim())
      start = i + 1
    }
  }
  const tail = text.slice(start).trim()
  if (tail) {
    args.push(tail)
  }
  return args
}

// 汇总分析结果：路由分支 + 顶层函数表 + 每个动作的闸门状态。
function analyzeCloudSource(src) {
  const masked = maskSource(src)
  const fnMap = extractFunctions(src, masked)
  const route = extractRouteCases(src, masked)
  const routeCases = route ? route.cases : []
  const actions = routeCases.map(item => {
    const fn = fnMap[item.handler] || null
    return {
      action: item.action,
      handler: item.handler,
      args: item.args,
      line: item.line,
      handlerExists: Boolean(fn),
      declaresOpenid: Boolean(fn && fn.params.indexOf('openid') > -1),
      passesOpenid: item.args.some(arg => /\bopenid\b/.test(arg)),
      usesOpenid: Boolean(fn && /\bopenid\b/.test(fn.body)),
      adminGated: Boolean(fn && transitivelyCalls(fnMap, item.handler, 'requireAdmin'))
    }
  })
  return {
    masked,
    fnMap,
    routeFound: Boolean(route),
    routeCases,
    actions,
    hasDefaultThrow: Boolean(route && route.hasDefaultThrow)
  }
}

// 核验云函数源码的路由权限闸门；roles 默认为登记表 ACTION_ROLES，单测可传入自定义登记表。
function checkCloudAuth(src, roles) {
  const registry = roles || ACTION_ROLES
  const analysis = analyzeCloudSource(src)
  const problems = []
  if (!analysis.routeFound) {
    problems.push('未找到 route() 路由分发函数')
    return problems
  }
  const seen = new Set()
  for (const item of analysis.actions) {
    seen.add(item.action)
    if (!item.handler) {
      problems.push(
        `${item.action}（第 ${item.line} 行）: 路由分支未 return 处理函数调用`
      )
      continue
    }
    if (!item.handlerExists) {
      problems.push(
        `${item.action}（第 ${item.line} 行）: 路由指向的处理函数 ${item.handler} 不存在`
      )
      continue
    }
    if (item.declaresOpenid && !item.passesOpenid) {
      problems.push(
        `${item.action}（第 ${item.line} 行）: 处理函数 ${item.handler} 需要 openid，但路由未传入`
      )
    }
    const role = registry[item.action]
    if (!role) {
      problems.push(
        `${item.action}（第 ${item.line} 行）: 未登记权限分类（admin / user / public），请确认是否需要 requireAdmin 或 openid 归属过滤`
      )
      continue
    }
    if (ROLES.indexOf(role) === -1) {
      problems.push(
        `${item.action}（第 ${item.line} 行）: 权限分类「${role}」不合法（应为 admin / user / public）`
      )
      continue
    }
    if (role === 'admin' && !item.adminGated) {
      problems.push(
        `${item.action}（第 ${item.line} 行）: 管理员动作 ${item.handler} 未调用 requireAdmin`
      )
    }
    if (role !== 'admin' && item.adminGated) {
      problems.push(
        `${item.action}（第 ${item.line} 行）: 登记为 ${role}，但 ${item.handler} 调用了 requireAdmin（分类不符）`
      )
    }
    if (role === 'user') {
      if (!item.declaresOpenid) {
        problems.push(
          `${item.action}（第 ${item.line} 行）: 用户动作 ${item.handler} 未接收 openid，无法做归属过滤`
        )
      } else if (!item.usesOpenid) {
        problems.push(
          `${item.action}（第 ${item.line} 行）: 用户动作 ${item.handler} 未使用 openid（疑似缺少归属过滤）`
        )
      }
    }
    if (role === 'public' && item.passesOpenid) {
      problems.push(
        `${item.action}（第 ${item.line} 行）: 公开动作不应向处理函数传入 openid`
      )
    }
  }
  for (const action of Object.keys(registry)) {
    if (!seen.has(action)) {
      problems.push(`${action}: 已登记权限分类但路由中不存在（删除动作时同步清理登记表）`)
    }
  }
  if (!analysis.hasDefaultThrow) {
    problems.push('route() 缺少 default 分支抛出未知操作错误')
  }
  const requireAdminFn = analysis.fnMap.requireAdmin
  if (!requireAdminFn) {
    problems.push('未找到 requireAdmin 实现')
  } else if (!transitivelyCalls(analysis.fnMap, 'requireAdmin', 'isAdminOpenid')) {
    problems.push('requireAdmin 未调用 isAdminOpenid，管理员校验形同虚设')
  }
  return problems
}

module.exports = {
  ROLES,
  ACTION_ROLES,
  maskSource,
  extractFunctions,
  extractCalls,
  transitivelyCalls,
  extractRouteCases,
  analyzeCloudSource,
  checkCloudAuth
}
