/**
 * 页面注册、生命周期配置与组件登记的静态校验纯函数
 * （供 scripts/check-project.js 与单测共用）：
 * - 页面 TS 必须且只能调用一次 Page({...})（不能误写成 Component({...})），
 *   否则页面不会注册或注册两次；
 * - 组件 TS 必须且只能调用一次 Component({...})；
 * - 页面 json 的 enablePullDownRefresh 与 TS 的 onPullDownRefresh 必须成对出现：
 *   只开配置没有方法下拉没反应，只写方法不开配置下拉刷新永远不会触发；
 * - pages/ 下存在页面文件却未在 app.json pages 注册（孤儿页面，无法访问）；
 * - 页面/组件 json 的 usingComponents 登记了某个组件但自身 WXML 从未使用（死登记）；
 * - config.ts 的 USE_CLOUD 为 false（演示模式残留，mock UI 回归后忘记改回）给出告警。
 */

// 把注释与字符串内容替换为空白（保留换行与引号），避免注释/字符串里出现
// 的 Page( / onPullDownRefresh 等字样被误判。
function stripCommentsAndStrings(source) {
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
          out += '  '
          i += 2
          continue
        }
        out += text[i] === '\n' ? '\n' : ' '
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

function countMatches(text, re) {
  const matches = text.match(re)
  return matches ? matches.length : 0
}

/**
 * 校验页面 TS 的注册调用：恰好一次 Page(...)，且没有 Component(...)。
 * 返回问题描述数组（空数组表示通过）。
 */
function checkPageRegistration(source) {
  const code = stripCommentsAndStrings(source)
  const pageCalls = countMatches(code, /\bPage\s*\(/g)
  const componentCalls = countMatches(code, /\bComponent\s*\(/g)
  const problems = []
  if (pageCalls === 0) {
    problems.push('页面 TS 未调用 Page({...})，页面不会注册')
  } else if (pageCalls > 1) {
    problems.push(`页面 TS 调用了 ${pageCalls} 次 Page(...)，应只注册一次`)
  }
  if (componentCalls > 0) {
    problems.push('页面 TS 不应调用 Component(...)（应使用 Page({...})）')
  }
  return problems
}

/**
 * 校验组件 TS 的注册调用：恰好一次 Component(...)，且没有 Page(...)。
 */
function checkComponentRegistration(source) {
  const code = stripCommentsAndStrings(source)
  const pageCalls = countMatches(code, /\bPage\s*\(/g)
  const componentCalls = countMatches(code, /\bComponent\s*\(/g)
  const problems = []
  if (componentCalls === 0) {
    problems.push('组件 TS 未调用 Component({...})，组件不会注册')
  } else if (componentCalls > 1) {
    problems.push(`组件 TS 调用了 ${componentCalls} 次 Component(...)，应只注册一次`)
  }
  if (pageCalls > 0) {
    problems.push('组件 TS 不应调用 Page(...)（应使用 Component({...})）')
  }
  return problems
}

// TS 是否定义了 onPullDownRefresh 方法（方法简写 / 属性函数 / async / 箭头属性）。
function hasPullDownHandler(source) {
  const code = stripCommentsAndStrings(source)
  return /(?<![.\w$])(?:async\s+)?onPullDownRefresh\s*(?:\(|:|=(?![=>]))/.test(code)
}

/**
 * 校验页面 json 的 enablePullDownRefresh 与 TS 的 onPullDownRefresh 成对出现。
 */
function checkPullDownConfig(json, source) {
  const problems = []
  const enabled = !!json && json.enablePullDownRefresh === true
  const handler = hasPullDownHandler(source)
  if (enabled && !handler) {
    problems.push(
      '页面配置启用了 enablePullDownRefresh，但 TS 中没有 onPullDownRefresh 方法，下拉不会有任何响应'
    )
  }
  if (!enabled && handler) {
    problems.push(
      'TS 定义了 onPullDownRefresh，但页面 json 未启用 enablePullDownRefresh，下拉刷新永远不会触发'
    )
  }
  return problems
}

/**
 * 找出 pages/ 下有页面文件但未在 app.json pages 注册的孤儿页面。
 * pageEntries: ['pages/foo/index', ...]（带前导/无扩展名的页面路径）
 * appPages: app.json 的 pages 数组
 */
function findOrphanPages(pageEntries, appPages) {
  const registered = new Set((appPages || []).map(String))
  const problems = []
  const seen = {}
  for (const entry of pageEntries || []) {
    const rel = String(entry || '').replace(/\\/g, '/').replace(/^\/+/, '')
    if (!rel || seen[rel] || registered.has(rel)) {
      continue
    }
    seen[rel] = true
    problems.push(`${rel}: 页面文件存在但未在 app.json pages 注册，无法访问`)
  }
  return problems
}

function escapeRegExp(text) {
  return String(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/**
 * 找出 json 里 usingComponents 声明了但自身 WXML 从未使用的组件登记。
 * entries: [{ rel: 'pages/x/index.json', json: {...} | null, wxml: '源码' | null }]
 * wxml 为 null（文件缺失）时跳过，由 check-project 其它小节报告。
 */
function findUnusedUsingComponents(entries) {
  const problems = []
  for (const entry of entries || []) {
    const json = entry && entry.json
    const wxml = entry && entry.wxml
    if (!json || typeof json !== 'object' || typeof wxml !== 'string') {
      continue
    }
    const using = json.usingComponents
    if (!using || typeof using !== 'object') {
      continue
    }
    const text = wxml.replace(/<!--[\s\S]*?-->/g, '')
    for (const tag of Object.keys(using)) {
      const re = new RegExp('<' + escapeRegExp(tag) + '(?=[\\s/>])')
      if (!re.test(text)) {
        problems.push(
          `${entry.rel}: usingComponents 声明了 ${tag}，但对应 WXML 从未使用`
        )
      }
    }
  }
  return problems
}

/**
 * config.ts 的 USE_CLOUD 为 false 时返回告警文案（演示模式残留），否则返回 null。
 */
function checkCloudSwitch(configSource) {
  const code = stripCommentsAndStrings(configSource)
  const match = /\bUSE_CLOUD\s*=\s*(true|false)\b/.exec(code)
  if (match && match[1] === 'false') {
    return 'config.ts 的 USE_CLOUD 为 false（演示模式），mock UI 回归后请改回 true 再提交'
  }
  return null
}

module.exports = {
  checkPageRegistration,
  checkComponentRegistration,
  hasPullDownHandler,
  checkPullDownConfig,
  findOrphanPages,
  findUnusedUsingComponents,
  checkCloudSwitch
}
