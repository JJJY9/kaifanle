/**
 * 云函数数据引用静态校验的纯函数（供 scripts/check-project.js 与单测共用）：
 * - 云函数里对数据库集合的引用（db.collection('x')、ensureCollection('x')、
 *   以及把集合名当首参的辅助函数调用如 saveSyncedDoc('favorites', ...)）必须命中
 *   已知集合白名单——拼错集合名不会报错，只会读写到一个不存在的影子集合
 *   （写入丢失、读取为空），冒烟里也未必能第一时间发现；
 * - 白名单里的每个集合都必须仍被引用（防改名/删除后的残留条目）；
 * - COLLECTIONS 初始化数组只能包含白名单集合；
 * - 动态集合名（db.collection(name)）只允许引用所在函数的参数（调用点另行校验），
 *   其余动态表达式无法静态约束，直接报错；
 * - 客户端 wx.cloud.callFunction({ name }) 的 name 必须是字符串字面量，且
 *   cloudfunctions/<name>/index.js 存在；cloudfunctions/ 下每个云函数目录都必须
 *   被客户端调用过（改名遗漏或遗留死目录）。
 */

function isIdentChar(ch) {
  return /[A-Za-z0-9_$]/.test(ch)
}

function lineOf(text, index) {
  let line = 1
  for (let i = 0; i < index && i < text.length; i++) {
    if (text[i] === '\n') {
      line++
    }
  }
  return line
}

// 跳过字符串/模板串字面量（index 指向开引号），返回闭合引号之后的下标。
function skipString(text, index) {
  const quote = text[index]
  let i = index + 1
  while (i < text.length) {
    const ch = text[i]
    if (ch === '\\') {
      i += 2
      continue
    }
    if (ch === quote) {
      return i + 1
    }
    i++
  }
  return i
}

// 把 // 与 /* *\/ 注释替换成等量空白（保留换行与字符串内容），
// 这样正则下标与原始源码一一对应，行号可直接用。
function stripJsComments(source) {
  const text = String(source || '')
  const out = text.split('')
  let i = 0
  while (i < text.length) {
    const ch = text[i]
    if (ch === "'" || ch === '"' || ch === '`') {
      i = skipString(text, i)
      continue
    }
    if (ch === '/' && text[i + 1] === '/') {
      while (i < text.length && text[i] !== '\n') {
        out[i] = ' '
        i++
      }
      continue
    }
    if (ch === '/' && text[i + 1] === '*') {
      out[i] = ' '
      out[i + 1] = ' '
      i += 2
      while (i < text.length && !(text[i] === '*' && text[i + 1] === '/')) {
        if (text[i] !== '\n') {
          out[i] = ' '
        }
        i++
      }
      if (i < text.length) {
        out[i] = ' '
        if (i + 1 < text.length) {
          out[i + 1] = ' '
        }
        i += 2
      }
      continue
    }
    i++
  }
  return out.join('')
}

// 从 '(' 下标出发找配对的 ')'；跳过字符串。找不到返回 -1。
function findMatchingParen(text, openIdx) {
  let depth = 0
  let i = openIdx
  while (i < text.length) {
    const ch = text[i]
    if (ch === "'" || ch === '"' || ch === '`') {
      i = skipString(text, i)
      continue
    }
    if (ch === '(') {
      depth++
    } else if (ch === ')') {
      depth--
      if (depth === 0) {
        return i
      }
    }
    i++
  }
  return -1
}

// 从 '{' 下标出发找配对的 '}'；跳过字符串。找不到返回 -1。
function matchBrace(text, openIdx) {
  let depth = 0
  let i = openIdx
  while (i < text.length) {
    const ch = text[i]
    if (ch === "'" || ch === '"' || ch === '`') {
      i = skipString(text, i)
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
    i++
  }
  return -1
}

function parseParams(paramText) {
  const params = []
  for (const raw of String(paramText || '').split(',')) {
    let part = raw.trim()
    const eq = part.indexOf('=')
    if (eq >= 0) {
      part = part.slice(0, eq).trim()
    }
    part = part.replace(/^\.\.\./, '')
    if (/^[A-Za-z_$][\w$]*$/.test(part)) {
      params.push(part)
    }
  }
  return params
}

// 找出源码里的具名函数（function 声明/表达式、const/let/var 赋值的块体箭头函数），
// 返回 { name, params, defStart, bodyStart, bodyEnd }。
function findFunctionDefs(text) {
  const defs = []
  let m
  const fnRe = /\bfunction\b\s*\*?\s*([A-Za-z_$][\w$]*)?\s*\(([^)]*)\)\s*\{/g
  while ((m = fnRe.exec(text))) {
    let name = m[1] || ''
    if (!name) {
      const before = text.slice(Math.max(0, m.index - 80), m.index)
      const assign = before.match(
        /(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s+)?$/
      )
      if (assign) {
        name = assign[1]
      }
    }
    const bodyStart = m.index + m[0].length - 1
    const bodyEnd = matchBrace(text, bodyStart)
    if (bodyEnd < 0) {
      continue
    }
    defs.push({
      name,
      params: parseParams(m[2]),
      defStart: m.index,
      bodyStart,
      bodyEnd
    })
  }
  const arrowRe =
    /\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s+)?\(([^)]*)\)\s*=>\s*\{/g
  while ((m = arrowRe.exec(text))) {
    const bodyStart = m.index + m[0].length - 1
    const bodyEnd = matchBrace(text, bodyStart)
    if (bodyEnd < 0) {
      continue
    }
    defs.push({
      name: m[1],
      params: parseParams(m[2]),
      defStart: m.index,
      bodyStart,
      bodyEnd
    })
  }
  return defs
}

// 找到包含 index 的最内层函数定义（defStart < index <= bodyEnd）。
function findEnclosingDef(defs, index) {
  let found = null
  for (const def of defs) {
    if (def.defStart < index && index <= def.bodyEnd) {
      if (!found || def.defStart > found.defStart) {
        found = def
      }
    }
  }
  return found
}

// 某个函数定义的函数名在源码里的下标（用于跳过定义本身那次「调用」）。
function nameStartOfDef(def, text) {
  if (!def.name) {
    return -1
  }
  return text.indexOf(def.name, def.defStart)
}

function escapeRegExp(text) {
  return String(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

// 识别「把集合名作为参数传给 .collection() / ensureCollection()」的辅助函数，
// 例如 readSyncedDoc(collection, ...)、saveSyncedDoc(collection, ...)、safeList(name, ...)。
function findCollectionHelpers(defs, text) {
  const helpers = []
  for (const def of defs) {
    if (!def.name || def.name === 'ensureCollection') {
      continue
    }
    const body = text.slice(def.bodyStart, def.bodyEnd + 1)
    for (const param of def.params) {
      const p = escapeRegExp(param)
      const re = new RegExp(
        `(?:\\.collection\\(|\\bensureCollection\\()\\s*${p}\\s*\\)`
      )
      if (re.test(body)) {
        helpers.push({ name: def.name, param })
        break
      }
    }
  }
  return helpers
}

// 解析完整的字符串字面量参数（单/双引号与不含 ${} 的模板串），否则返回 null。
function parseStringLiteral(arg) {
  const m = /^(['"`])([A-Za-z0-9_-]+)\1$/.exec(String(arg || '').trim())
  if (!m) {
    return null
  }
  if (m[1] === '`' && m[2].indexOf('$') >= 0) {
    return null
  }
  return m[2]
}

function isParamOfEnclosing(defs, index, ident) {
  const def = findEnclosingDef(defs, index)
  return Boolean(def && def.params.indexOf(ident) >= 0)
}

// 提取源码里引用过的集合名（字面量 + COLLECTIONS 初始化数组），供跨文件汇总使用。
function collectCollectionNames(source) {
  const result = extractCollectionRefs(source)
  const names = []
  for (const ref of result.literals) {
    names.push(ref.name)
  }
  for (const item of result.initList) {
    names.push(item.name)
  }
  return names
}

// 提取集合引用：
// - literals: [{ name, line, via }]（字面量引用，含辅助函数调用的首参）
// - initList: [{ name, line }]（const COLLECTIONS = [...] 里的条目）
// - problems: 动态集合名无法约束、辅助函数参数非法等问题的描述
function extractCollectionRefs(source) {
  const text = stripJsComments(source)
  const defs = findFunctionDefs(text)
  const literals = []
  const initList = []
  const problems = []

  const recordArg = (arg, line, via, callIndex) => {
    const literal = parseStringLiteral(arg)
    if (literal !== null) {
      literals.push({ name: literal, line, via })
      return
    }
    const trimmed = arg.trim()
    if (
      /^[A-Za-z_$][\w$]*$/.test(trimmed) &&
      isParamOfEnclosing(defs, callIndex, trimmed)
    ) {
      return
    }
    problems.push(
      `第 ${line} 行: 动态集合名 ${trimmed || '(空)'}（${via}）无法静态校验，只允许是字符串字面量或所在函数的参数`
    )
  }

  let m
  const collectionRe = /\.collection\(/g
  while ((m = collectionRe.exec(text))) {
    const openIdx = m.index + m[0].length - 1
    const closeIdx = findMatchingParen(text, openIdx)
    const arg =
      closeIdx > openIdx ? text.slice(openIdx + 1, closeIdx).trim() : ''
    recordArg(arg, lineOf(text, m.index), 'collection()', m.index)
  }

  const ensureDefIndices = defs
    .filter(def => def.name === 'ensureCollection')
    .map(def => nameStartOfDef(def, text))
  const ensureRe = /\bensureCollection\(/g
  while ((m = ensureRe.exec(text))) {
    if (ensureDefIndices.indexOf(m.index) >= 0) {
      continue
    }
    const openIdx = text.indexOf('(', m.index)
    const closeIdx = findMatchingParen(text, openIdx)
    const arg =
      closeIdx > openIdx ? text.slice(openIdx + 1, closeIdx).trim() : ''
    recordArg(arg, lineOf(text, m.index), 'ensureCollection()', m.index)
  }

  for (const helper of findCollectionHelpers(defs, text)) {
    const defIndices = defs
      .filter(def => def.name === helper.name)
      .map(def => nameStartOfDef(def, text))
    const callRe = new RegExp(`\\b${escapeRegExp(helper.name)}\\s*\\(`, 'g')
    while ((m = callRe.exec(text))) {
      if (defIndices.indexOf(m.index) >= 0) {
        continue
      }
      const openIdx = text.indexOf('(', m.index)
      const closeIdx = findMatchingParen(text, openIdx)
      if (closeIdx < 0) {
        continue
      }
      // 取第一个参数：从 '(' 后到顶层第一个 ',' 或 ')'
      let depth = 0
      let i = openIdx + 1
      let end = closeIdx
      while (i < closeIdx) {
        const ch = text[i]
        if (ch === "'" || ch === '"' || ch === '`') {
          i = skipString(text, i)
          continue
        }
        if (ch === '(' || ch === '[' || ch === '{') {
          depth++
        } else if (ch === ')' || ch === ']' || ch === '}') {
          depth--
        } else if (ch === ',' && depth === 0) {
          end = i
          break
        }
        i++
      }
      const arg = text.slice(openIdx + 1, end).trim()
      recordArg(
        arg,
        lineOf(text, m.index),
        `${helper.name}()`,
        m.index
      )
    }
  }

  const initMatch = /\bconst\s+COLLECTIONS\s*=\s*\[([^\]]*)\]/.exec(text)
  if (initMatch) {
    const baseLine = lineOf(text, initMatch.index)
    const itemRe = /(['"`])([A-Za-z0-9_-]+)\1/g
    let item
    while ((item = itemRe.exec(initMatch[1]))) {
      initList.push({ name: item[2], line: baseLine })
    }
  }

  literals.sort((a, b) => a.line - b.line)

  return { literals, initList, problems }
}

// 校验单个云函数源码文件的集合引用是否都命中白名单。
function checkCloudCollections(source, allowlist) {
  const allowed =
    allowlist instanceof Set ? allowlist : new Set(allowlist || [])
  const refs = extractCollectionRefs(source)
  const problems = []
  const reported = new Set()
  for (const ref of refs.literals) {
    if (!allowed.has(ref.name)) {
      const key = `literal:${ref.name}`
      if (!reported.has(key)) {
        reported.add(key)
        problems.push(
          `第 ${ref.line} 行: 未知集合名「${ref.name}」（${ref.via}），不在允许的集合列表里（拼错会读写到影子集合）`
        )
      }
    }
  }
  for (const item of refs.initList) {
    if (!allowed.has(item.name)) {
      const key = `init:${item.name}`
      if (!reported.has(key)) {
        reported.add(key)
        problems.push(
          `第 ${item.line} 行: COLLECTIONS 里的「${item.name}」不在允许的集合列表里`
        )
      }
    }
  }
  for (const problem of refs.problems) {
    problems.push(problem)
  }
  return problems
}

// 白名单里未被任何云函数源码引用过的集合（已废弃或改名后的残留）。
function findUnusedCollections(usedNames, allowlist) {
  const used = new Set(usedNames || [])
  const problems = []
  for (const name of allowlist || []) {
    if (!used.has(name)) {
      problems.push(
        `允许的集合「${name}」从未在任何云函数源码里被引用（已废弃或改名？）`
      )
    }
  }
  return problems
}

// 提取 wx.cloud.callFunction({ name: 'xxx' }) 里的字面量云函数名。
function extractCallFunctionNames(source) {
  const text = stripJsComments(source)
  const calls = []
  const problems = []
  const re = /wx\.cloud\.callFunction\s*\(/g
  let m
  while ((m = re.exec(text))) {
    const openIdx = text.indexOf('(', m.index)
    const closeIdx = findMatchingParen(text, openIdx)
    const arg =
      closeIdx > openIdx ? text.slice(openIdx + 1, closeIdx) : ''
    const line = lineOf(text, m.index)
    const nameMatch = /\bname\s*:\s*(['"`])([A-Za-z0-9_-]+)\1/.exec(arg)
    if (nameMatch) {
      calls.push({ name: nameMatch[2], line })
    } else if (/\bname\s*:/.test(arg)) {
      problems.push(`第 ${line} 行: callFunction 的 name 必须是字符串字面量`)
    } else {
      problems.push(`第 ${line} 行: callFunction 缺少 name`)
    }
  }
  return { calls, problems }
}

// 校验客户端调用的云函数名都在 cloudfunctions/ 下有对应目录。
function checkCloudFunctionNames(source, cloudFunctionNames) {
  const known = new Set(cloudFunctionNames || [])
  const result = extractCallFunctionNames(source)
  const problems = result.problems.slice()
  for (const call of result.calls) {
    if (!known.has(call.name)) {
      problems.push(
        `第 ${call.line} 行: 调用的云函数「${call.name}」不存在（cloudfunctions/ 下没有对应目录）`
      )
    }
  }
  return problems
}

// cloudfunctions/ 下未被任何客户端代码调用过的云函数目录。
function findOrphanCloudFunctions(cloudFunctionNames, calledNames) {
  const called = new Set(calledNames || [])
  const problems = []
  for (const name of cloudFunctionNames || []) {
    if (!called.has(name)) {
      problems.push(
        `云函数目录 cloudfunctions/${name} 未被客户端调用（改名遗漏或死目录）`
      )
    }
  }
  return problems
}

module.exports = {
  stripJsComments,
  findFunctionDefs,
  extractCollectionRefs,
  collectCollectionNames,
  checkCloudCollections,
  findUnusedCollections,
  extractCallFunctionNames,
  checkCloudFunctionNames,
  findOrphanCloudFunctions
}
