/**
 * getApp() 全局数据（app.globalData）字段引用静态一致性校验纯函数
 * （供 scripts/check-project.js 与单测共用）：
 * - 页面/组件/工具 TS 里通过 getApp() 取得的 app 实例读写 globalData 字段
 *   （app.globalData.x / app.globalData['x'] / 解构 / getApp().globalData.x 链式 /
 *   const gd = app.globalData 别名），必须在 app.ts 的 App({ globalData: {...} })
 *   对象字面量里声明过。
 * - 反向：globalData 里声明的字段必须至少被一处引用，否则是遗留死字段
 *   （ALLOW_UNUSED_GLOBAL_DATA 白名单豁免）。
 * - 页面里普遍写 `const app: any = getApp()`，tsc 对 any 上的字段名不做检查；字段名
 *   拼错（pendingReodrer）或改名漏改调用处时运行时不报错，只是静默读到 undefined。
 * - 只追踪同文件里明确赋值自 getApp() 的变量（或 getApp().globalData 别名），
 *   其它名字的对象不误算；注释与字符串内容不参与匹配。局限：按文件级变量名匹配，
 *   不分析同名局部参数/变量对 getApp() 变量名的遮蔽（宁漏不复杂的误报场景）。
 */

const tsDataRefs = require('./ts-data-refs')
const wxmlData = require('./wxml-data')

function escapeRe(text) {
  return String(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

// 去注释源码里解析 App({ globalData: {...} }) 对象字面量的顶层字段名。
// 找不到 App(...) 配置或 globalData 不是对象字面量时返回 null（调用方跳过校验）。
function extractGlobalDataFields(appSource) {
  const stripped = tsDataRefs.stripComments(appSource)
  const masked = tsDataRefs.maskStrings(stripped)
  const m = /\bApp\s*\(\s*\{/.exec(masked)
  if (!m) {
    return null
  }
  const openIdx = m.index + m[0].length - 1
  const [segs] = wxmlData.parseObjectSegments(stripped, openIdx)
  let segStart = openIdx + 1
  for (const seg of segs) {
    const gm = /^\s*globalData\s*:\s*/.exec(seg)
    if (gm) {
      const valueStart = segStart + gm[0].length
      if (masked[valueStart] !== '{') {
        return null
      }
      const keys = new Set()
      const [innerSegs] = wxmlData.parseObjectSegments(stripped, valueStart)
      for (const s of innerSegs) {
        wxmlData.addKeyFromSegment(s, keys)
      }
      return Array.from(keys)
    }
    segStart += seg.length + 1
  }
  return null
}

// 从解构模式 `{ a, b: c = 1, ...rest }`（masked 片段）里取出的字段名。
function fieldsFromPattern(pattern) {
  const fields = []
  for (const raw of String(pattern || '').split(',')) {
    const piece = raw.trim()
    if (!piece || piece.indexOf('...') === 0) {
      continue
    }
    const km = /^([A-Za-z_$][\w$]*)/.exec(piece)
    if (km) {
      fields.push(km[1])
    }
  }
  return fields
}

// 收集源文件里引用的 app.globalData 字段名（去重、按首次出现顺序）。
function extractGetAppFields(source) {
  const stripped = tsDataRefs.stripComments(source)
  const masked = tsDataRefs.maskStrings(stripped)
  const refs = []
  let m

  // 绑定到 getApp() 实例的变量：const app = getApp() / const app: any = getApp()
  const appVars = new Set()
  const bindRe =
    /\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::[^=\n]+)?=\s*getApp\s*(?:<[^>\n]*>)?\s*\(\s*\)/g
  while ((m = bindRe.exec(masked))) {
    appVars.add(m[1])
  }

  const getAppPat = 'getApp\\s*(?:<[^>\\n]*>)?\\s*\\(\\s*\\)'
  const receiverPat = appVars.size
    ? `\\b(?:${getAppPat}|${Array.from(appVars).map(escapeRe).join('|')})`
    : `\\b${getAppPat}`

  // 绑定到 globalData 对象的别名变量：const gd = app.globalData / getApp().globalData
  const gdVars = new Set()
  const gdBindRe = new RegExp(
    `\\b(?:const|let|var)\\s+([A-Za-z_$][\\w$]*)\\s*(?::[^=\\n]+)?=\\s*${receiverPat}\\s*(?:\\?\\.|\\.)\\s*globalData\\b`,
    'g'
  )
  while ((m = gdBindRe.exec(masked))) {
    gdVars.add(m[1])
  }

  const collectMemberAccess = (receiverRe, allowGlobalData) => {
    // receiver.globalData（或别名变量 gd 本身），后续成员访问 .x / ['x'] / 解构
    const base = allowGlobalData
      ? `${receiverRe}\\s*(?:\\?\\.|\\.)\\s*globalData`
      : receiverRe
    const dotRe = new RegExp(
      `${base}\\s*(?:\\?\\.|\\.)\\s*([A-Za-z_$][\\w$]*)`,
      'g'
    )
    while ((m = dotRe.exec(masked))) {
      refs.push({ field: m[1], index: m.index })
    }
    // receiver.globalData['xxx']：masked 里字符串内容被涂空，按同下标回原串取字段
    const bracketRe = new RegExp(
      `${base}\\s*\\[\\s*(['"])( *)\\1\\s*\\]`,
      'g'
    )
    while ((m = bracketRe.exec(masked))) {
      const quoteIdx = m.index + m[0].indexOf(m[1])
      const field = stripped.slice(quoteIdx + 1, quoteIdx + 1 + m[2].length)
      if (field) {
        refs.push({ field, index: m.index })
      }
    }
    // const { a, b } = receiver.globalData（别名变量则是 = gd）
    const destrRe = new RegExp(
      `(?:const|let|var)\\s*\\{([^{}]*)\\}\\s*=\\s*${base}\\b`,
      'g'
    )
    while ((m = destrRe.exec(masked))) {
      for (const field of fieldsFromPattern(m[1])) {
        refs.push({ field, index: m.index })
      }
    }
  }

  collectMemberAccess(receiverPat, true)
  for (const name of gdVars) {
    collectMemberAccess(`\\b${escapeRe(name)}\\b`, false)
  }

  refs.sort((a, b) => a.index - b.index)
  const fields = []
  const seen = new Set()
  for (const ref of refs) {
    if (!seen.has(ref.field)) {
      seen.add(ref.field)
      fields.push(ref.field)
    }
  }
  return fields
}

// 正向：引用了 app.ts globalData 未声明的字段报错。
function checkAppGlobalRefs(source, declaredFields) {
  const declared =
    declaredFields instanceof Set
      ? declaredFields
      : new Set(declaredFields || [])
  const problems = []
  for (const field of extractGetAppFields(source)) {
    if (!declared.has(field)) {
      problems.push(
        `引用了 app.globalData.${field}，但 app.ts 的 globalData 未声明该字段（拼错或改名漏改时运行时静默读到 undefined）`
      )
    }
  }
  return problems
}

// 反向：globalData 声明后从未被任何文件引用的死字段报错。
function checkUnusedGlobalData(declaredFields, usedFields, allowList = []) {
  const used = new Set(usedFields || [])
  const allow = new Set(allowList || [])
  const problems = []
  for (const field of declaredFields || []) {
    if (used.has(field) || allow.has(field)) {
      continue
    }
    problems.push(
      `globalData.${field} 声明后从未被任何页面通过 getApp() 读写（死字段）`
    )
  }
  return problems
}

module.exports = {
  extractGlobalDataFields,
  extractGetAppFields,
  checkAppGlobalRefs,
  checkUnusedGlobalData
}
