/**
 * 自定义 tabBar 与组件声明的静态校验纯函数（供 scripts/check-project.js 与单测共用）：
 * - app.json tabBar.custom 为 true 时，custom-tab-bar/index.ts 里硬编码的 data.list
 *   必须与 app.json tabBar.list 的顺序、pagePath、text 一致（否则 tab 文案/跳转错位，
 *   新增 tab 页漏改自定义 tabBar 时该页没有入口），且 pagePath 必须已在 pages 注册。
 * - components/<name>/index.json 与 custom-tab-bar/index.json 必须声明 `"component": true`，
 *   usingComponents 指向的目标 json 同样必须是组件，否则小程序按页面配置解析、使用处渲染失败。
 */

// 去掉 // 与 /* */ 注释（字符串内的 // 不当注释），保留字符串原文。
function stripComments(source) {
  const text = String(source || '')
  let out = ''
  let i = 0
  while (i < text.length) {
    const ch = text[i]
    const next = text[i + 1]
    if (ch === '"' || ch === "'" || ch === '`') {
      out += ch
      i++
      while (i < text.length && text[i] !== ch) {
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

// 返回从 i（引号位置）开始的字符串字面量的结束引号下标；未闭合返回末尾下标。
function skipString(text, i) {
  const quote = text[i]
  i++
  while (i < text.length && text[i] !== quote) {
    if (text[i] === '\\') {
      i++
    }
    i++
  }
  return Math.min(i, text.length - 1)
}

// 从 start（指向 open 字符）找到匹配的 close 字符下标，跳过字符串。
function findClosing(text, start, open, close) {
  let depth = 0
  for (let i = start; i < text.length; i++) {
    const ch = text[i]
    if (ch === '"' || ch === "'" || ch === '`') {
      i = skipString(text, i)
      continue
    }
    if (ch === open) {
      depth++
    } else if (ch === close) {
      depth--
      if (depth === 0) {
        return i
      }
    }
  }
  return -1
}

// 读取对象字面量文本里某键的字符串值（支持 'x' / "x" / `x`），缺失返回空串。
function readStringProp(objText, key) {
  const re = new RegExp('(?:^|[,{\\s])["\']?' + key + '["\']?\\s*:\\s*')
  const m = re.exec(objText)
  if (!m) {
    return ''
  }
  const quoteIndex = m.index + m[0].length
  const quote = objText[quoteIndex]
  if (quote !== '"' && quote !== "'" && quote !== '`') {
    return ''
  }
  const end = skipString(objText, quoteIndex)
  const raw = objText.slice(quoteIndex + 1, end)
  return quote === '`' ? raw : raw.replace(/\\(.)/g, '$1')
}

/**
 * 从 custom-tab-bar/index.ts 源码的 `data: { list: [...] }` 里解析 tab 列表。
 * 找不到 list 返回 null；每项返回 { pagePath, text }（缺失字段为空串）。
 */
function extractCustomTabList(source) {
  const text = stripComments(source)
  let scope = text
  const dataMatch = /\bdata\s*:\s*\{/.exec(text)
  if (dataMatch) {
    const open = text.indexOf('{', dataMatch.index)
    const close = findClosing(text, open, '{', '}')
    if (close > open) {
      scope = text.slice(open, close + 1)
    }
  }
  const listMatch = /\blist\s*:\s*\[/.exec(scope)
  if (!listMatch) {
    return null
  }
  const start = scope.indexOf('[', listMatch.index)
  const end = findClosing(scope, start, '[', ']')
  if (end < 0) {
    return null
  }
  const body = scope.slice(start + 1, end)
  const items = []
  let i = 0
  while (i < body.length) {
    const ch = body[i]
    if (ch === '{') {
      const close = findClosing(body, i, '{', '}')
      if (close < 0) {
        break
      }
      const objText = body.slice(i + 1, close)
      items.push({
        pagePath: readStringProp(objText, 'pagePath'),
        text: readStringProp(objText, 'text')
      })
      i = close + 1
      continue
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      i = skipString(body, i) + 1
      continue
    }
    i++
  }
  return items
}

// 统一页面路径口径：去空白/query/hash、反斜杠转正斜杠、补前导 '/'、合并重复 '/'。
function normalizeTabPath(pagePath) {
  let s = String(pagePath == null ? '' : pagePath).trim()
  s = s.split('?')[0].split('#')[0]
  s = s.replace(/\\/g, '/')
  if (!s) {
    return ''
  }
  if (!s.startsWith('/')) {
    s = '/' + s
  }
  return s.replace(/\/{2,}/g, '/')
}

/**
 * 校验自定义 tabBar 的 data.list 与 app.json tabBar.list 一致。
 * app.json 未启用 tabBar.custom 时不做校验。
 */
function checkCustomTabBar(appJson, customList) {
  const problems = []
  const tabBar = appJson && appJson.tabBar
  if (!tabBar || tabBar.custom !== true) {
    return problems
  }
  if (customList === null || customList === undefined) {
    problems.push(
      'app.json 启用了自定义 tabBar，但 custom-tab-bar/index.ts 的 data.list 无法解析'
    )
    return problems
  }
  const appList = Array.isArray(tabBar.list) ? tabBar.list : []
  if (customList.length !== appList.length) {
    problems.push(
      `自定义 tabBar 有 ${customList.length} 项，app.json tabBar.list 有 ${appList.length} 项，不一致`
    )
  }
  const pages = new Set((appJson.pages || []).map(normalizeTabPath))
  const seen = {}
  const count = Math.max(customList.length, appList.length)
  for (let i = 0; i < count; i++) {
    const at = `自定义 tabBar 第 ${i + 1} 项`
    const custom = customList[i]
    const app = appList[i]
    if (!custom) {
      problems.push(`${at}在 custom-tab-bar 中缺失（app.json 为「${app && app.pagePath}」）`)
      continue
    }
    const path = normalizeTabPath(custom.pagePath)
    if (!path) {
      problems.push(`${at}缺少 pagePath`)
    } else if (!pages.has(path)) {
      problems.push(`${at}的 pagePath 未在 app.json pages 注册: ${custom.pagePath}`)
    } else if (seen[path]) {
      problems.push(`${at}的 pagePath 重复: ${custom.pagePath}`)
    }
    seen[path] = true
    if (!custom.text) {
      problems.push(`${at}缺少 text`)
    }
    if (!app) {
      problems.push(`${at}（${custom.pagePath} ${custom.text}）在 app.json tabBar.list 中没有对应项`)
      continue
    }
    const appPath = normalizeTabPath(app.pagePath)
    if (path !== appPath) {
      problems.push(
        `${at} pagePath「${custom.pagePath}」与 app.json tabBar.list 的「${app.pagePath}」不一致`
      )
    }
    if (String(custom.text) !== String(app.text == null ? '' : app.text)) {
      problems.push(
        `${at} text「${custom.text}」与 app.json tabBar.list 的「${app.text}」不一致`
      )
    }
  }
  return problems
}

/**
 * 校验组件配置文件声明了 component: true。
 * entries: [{ rel: 'components/dish-card/index.json', json: 解析后的对象或 null }]
 * 只校验 components/<name>/index.json 与 custom-tab-bar/index.json。
 */
function checkComponentJsons(entries) {
  const problems = []
  for (const entry of entries || []) {
    const rel = String((entry && entry.rel) || '').replace(/\\/g, '/')
    if (!/^(components\/[^/]+\/index|custom-tab-bar\/index)\.json$/.test(rel)) {
      continue
    }
    const json = entry.json
    if (!json || typeof json !== 'object') {
      continue // 文件缺失/解析失败由 check-project 其它小节报告
    }
    if (json.component !== true) {
      problems.push(`${rel}: 自定义组件配置缺少 "component": true，使用处会渲染失败`)
    }
  }
  return problems
}

/**
 * 校验 usingComponents 指向的组件 json 声明了 component: true。
 * usages: [{ from: 'app.json', name: 'dish-card', target: '/components/dish-card/index', json: 目标 json 或 null }]
 * 目标 json 缺失/解析失败（json 为 null）时跳过（文件缺失由 check-project 第 3 节报告）。
 */
function checkUsingComponents(usages) {
  const problems = []
  for (const usage of usages || []) {
    if (!usage || !usage.json || typeof usage.json !== 'object') {
      continue
    }
    if (usage.json.component !== true) {
      problems.push(
        `${usage.from}: usingComponents.${usage.name} 指向的 ${usage.target} 未声明 "component": true`
      )
    }
  }
  return problems
}

module.exports = {
  extractCustomTabList,
  normalizeTabPath,
  checkCustomTabBar,
  checkComponentJsons,
  checkUsingComponents
}
