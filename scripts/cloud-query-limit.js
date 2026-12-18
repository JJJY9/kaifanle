/**
 * 云函数数据库集合查询未显式 limit 静态校验纯函数
 * （供 scripts/check-project.js 与单测共用）：
 * 微信云开发数据库集合查询 `.get()` 在云函数端默认且单次最多返回 100 条，
 * 不写 `.limit()` 时超出部分被静默截断、不报错——菜品/分类/订单/统计查询
 * 一旦超过 100 条数据就会悄悄少算少读。本检查要求云函数里每个集合查询
 * `.get()` 调用链上必须显式出现 `.limit(...)`，两类有界查询放行：
 * - `.doc(id).get()`：单文档读取，天然最多 1 条；
 * - `where({ _id: _.in(ids) }).get()`：按主键精确取，条数由入参数组决定
 *   （调用方已限制在 20/50 条以内），不再受默认 100 条上限影响。
 *
 * 只把「确属数据库集合查询」的 `.get()` 纳入校验（宁漏不误报）：
 * - 带参数的 `.get(key)`（Map / 缓存等）不匹配；
 * - 调用链（含跨行链式调用）里必须出现 `collection(`，或链首变量在同一文件里
 *   被赋值为集合查询（`let query = db.collection('x')` / `query = query.where(...)`）；
 * - 注释、字符串、模板、正则里的同形文本经 maskSource 掩码，不会误报。
 */

const { maskSource, lineAt } = require('./ui-dialog-limits')

function escapeRegExp(text) {
  return String(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

// 收集「集合查询变量」：被赋值为含 collection( 的表达式，或由已知查询变量链出的
// 新变量/重赋值（let query = db.collection('x')；query = query.where(...)）。
function collectQueryVars(masked) {
  const assignments = []
  const re = /([A-Za-z_$][\w$]*)\s*=(?![=>])/g
  let m
  while ((m = re.exec(masked))) {
    const start = m.index
    const prev = start > 0 ? masked[start - 1] : ''
    if (prev === '.') {
      // 属性赋值 this.x = / obj.x =，不是局部查询变量
      continue
    }
    const rhsStart = m.index + m[0].length
    let depth = 0
    let j = rhsStart
    for (; j < masked.length; j++) {
      const ch = masked[j]
      if (ch === '(' || ch === '[' || ch === '{') {
        depth++
      } else if (ch === ')' || ch === ']' || ch === '}') {
        if (depth === 0) {
          break
        }
        depth--
      } else if (depth === 0 && (ch === ';' || ch === '\n')) {
        break
      }
    }
    assignments.push({ name: m[1], rhs: masked.slice(rhsStart, j) })
  }
  const vars = new Set()
  let progress = true
  while (progress) {
    progress = false
    for (const item of assignments) {
      if (vars.has(item.name)) {
        continue
      }
      if (/collection\s*\(/.test(item.rhs)) {
        vars.add(item.name)
        progress = true
        continue
      }
      for (const v of vars) {
        const useRe = new RegExp(`(?:^|[^.\\w$])${escapeRegExp(v)}\\s*\\??\\.`)
        if (useRe.test(item.rhs)) {
          vars.add(item.name)
          progress = true
          break
        }
      }
    }
  }
  return vars
}

function skipWsBack(text, i) {
  let p = i
  while (p >= 0 && /\s/.test(text[p])) p--
  return p
}

// 从 `.get()` 的点号向前回溯整条成员调用链，返回链首标识符位置与名字。
// 形如 await db.collection('orders').where(...).orderBy(...).get() 的链会
// 一路回溯到 `db`；回溯失败（数组下标、括号表达式等）时返回空 base。
function findChainStart(masked, dotIndex) {
  let pos = dotIndex
  for (let guard = 0; guard < 64; guard++) {
    let p = skipWsBack(masked, pos - 1)
    if (p < 0) {
      return { start: pos, base: '' }
    }
    if (masked[p] === '?' && masked[p - 1] !== '?') {
      // 可选链 `?.` 里的问号
      p = skipWsBack(masked, p - 1)
      if (p < 0) {
        return { start: pos, base: '' }
      }
    }
    if (masked[p] === ')') {
      let depth = 0
      let q = p
      while (q >= 0) {
        if (masked[q] === ')') {
          depth++
        } else if (masked[q] === '(') {
          depth--
          if (depth === 0) {
            break
          }
        }
        q--
      }
      if (q < 0) {
        return { start: pos, base: '' }
      }
      let r = skipWsBack(masked, q - 1)
      const nameEnd = r
      while (r >= 0 && /[\w$]/.test(masked[r])) r--
      if (r === nameEnd) {
        return { start: pos, base: '' }
      }
      const nameStart = r + 1
      r = skipWsBack(masked, r)
      if (masked[r] === '?') {
        r = skipWsBack(masked, r - 1)
      }
      if (masked[r] === '.') {
        pos = r
        continue
      }
      return { start: nameStart, base: masked.slice(nameStart, nameEnd + 1) }
    }
    if (/[\w$]/.test(masked[p])) {
      let r = p
      while (r >= 0 && /[\w$]/.test(masked[r])) r--
      const nameStart = r + 1
      r = skipWsBack(masked, r)
      if (masked[r] === '?') {
        r = skipWsBack(masked, r - 1)
      }
      if (masked[r] === '.') {
        pos = r
        continue
      }
      return { start: nameStart, base: masked.slice(nameStart, p + 1) }
    }
    return { start: pos, base: '' }
  }
  return { start: pos, base: '' }
}

// 分析全部无参 `.get()` 调用：返回 { checked, problems }。
// checked 为识别出的集合查询 .get() 总数（含安全与被拦截的）。
function analyzeQueryLimits(source) {
  const raw = String(source || '')
  const masked = maskSource(raw)
  const queryVars = collectQueryVars(masked)
  const problems = []
  let checked = 0
  const getRe = /\.\s*get\s*\(\s*\)/g
  let m
  while ((m = getRe.exec(masked))) {
    const dotIndex = m.index
    const info = findChainStart(masked, dotIndex)
    const chainHead = masked.slice(info.start, dotIndex)
    const chain = masked.slice(info.start, getRe.lastIndex)
    const isCollectionQuery =
      /collection\s*\(/.test(chainHead) ||
      (!!info.base && queryVars.has(info.base))
    if (!isCollectionQuery) {
      continue
    }
    checked++
    if (/\.\s*doc\s*\(/.test(chain)) {
      continue
    }
    if (/\.\s*limit\s*\(/.test(chain)) {
      continue
    }
    if (/\b_id\s*:\s*_\.\s*in\s*\(/.test(chainHead)) {
      continue
    }
    const line = lineAt(raw, dotIndex)
    problems.push(
      `第 ${line} 行：集合查询 .get() 未显式 .limit()（云函数端默认最多返回 100 条，超出静默截断；单文档读取请用 .doc()）`
    )
  }
  return { checked, problems }
}

function checkQueryLimits(source) {
  return analyzeQueryLimits(source).problems
}

function countQueryGets(source) {
  return analyzeQueryLimits(source).checked
}

module.exports = {
  analyzeQueryLimits,
  checkQueryLimits,
  countQueryGets
}
