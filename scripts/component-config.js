/**
 * Page / Component / App 配置结构静态校验纯函数
 * （供 scripts/check-project.js 与单测共用）：
 * typings 把 Page/Component/App 的入参声明为 any，tsc 抓不到配置结构错误，
 * 而小程序框架对写错层级的配置是静默忽略的（运行时不报错、功能悄悄失效）：
 * - Component 顶层字段必须在配置白名单内（自定义方法写到顶层没包在 methods 里、
 *   容器键拼错成 method / observor / lifeTimes 都会被忽略）；
 * - Component 的 lifetimes / pageLifetimes 键必须在合法生命周期白名单内
 *   （attach / detached 拼错等）；
 * - Component 的 options 键与 styleIsolation 取值必须在白名单内；
 * - properties 的 type 必须是内置构造器（String / Number / Boolean / Object / Array / null），
 *   拼成 Stirng 之类属性不会按预期转换；
 * - observers 监听名（逗号分隔、可带 .路径 后缀，`**` 通配放行）必须来自同组件的
 *   properties 或 data；
 * - 同一组件里 properties 与 data 不得重名（属性会覆盖 data 默认值）；
 * - Page / App 不得出现 Component 专属容器键（methods / properties / observers 等）；
 * - Page / App 的生命周期名大小写必须准确（onload / onShow 写成 onsHow 等不会触发）；
 * - 同一配置对象（含 properties / methods 等嵌套容器）里重复键报错（后者静默覆盖前者）。
 * 注释与字符串内容不参与匹配。
 */

const tsDataRefs = require('./ts-data-refs')

// Component 顶层允许的配置字段（官方构造器选项）。
const COMPONENT_CONFIG_KEYS = new Set([
  'properties',
  'data',
  'methods',
  'behaviors',
  'observers',
  'lifetimes',
  'pageLifetimes',
  'externalClasses',
  'relations',
  'options',
  'definitionFilter',
  'export',
  // 顶层直接声明生命周期的写法（Component 新旧写法都支持）
  'created',
  'attached',
  'ready',
  'moved',
  'detached',
  'error'
])

// 写在 lifetimes 里的生命周期 + 写在顶层时的同名简写。
const COMPONENT_LIFETIMES = ['created', 'attached', 'ready', 'moved', 'detached', 'error']
const PAGE_LIFETIMES = ['show', 'hide', 'resize', 'routeDone']

const COMPONENT_OPTIONS_KEYS = new Set([
  'multipleSlots',
  'addGlobalClass',
  'styleIsolation',
  'pureDataPattern',
  'virtualHost',
  'shadowRoot'
])

const STYLE_ISOLATION_VALUES = new Set([
  'isolated',
  'apply-shared',
  'shared',
  'page-isolated',
  'page-apply-shared',
  'page-shared'
])

const PROPERTY_TYPE_NAMES = new Set(['String', 'Number', 'Boolean', 'Object', 'Array', 'null'])

// Page 不支持、写了会被静默忽略的 Component 专属容器键。
const PAGE_COMPONENT_ONLY_KEYS = new Set([
  'methods',
  'properties',
  'observers',
  'lifetimes',
  'pageLifetimes',
  'externalClasses',
  'relations'
])

const PAGE_LIFECYCLE_NAMES = [
  'onLoad',
  'onShow',
  'onReady',
  'onHide',
  'onUnload',
  'onPullDownRefresh',
  'onReachBottom',
  'onShareAppMessage',
  'onShareTimeline',
  'onPageScroll',
  'onResize',
  'onTabItemTap',
  'onAddToFavorites',
  'onSaveExitState',
  'onRouteDone'
]

const APP_LIFECYCLE_NAMES = [
  'onLaunch',
  'onShow',
  'onHide',
  'onError',
  'onPageNotFound',
  'onUnhandledRejection',
  'onThemeChange'
]

function isIdentStart(ch) {
  return !!ch && /[A-Za-z_$]/.test(ch)
}

function isIdentChar(ch) {
  return !!ch && /[A-Za-z0-9_$]/.test(ch)
}

function skipWs(text, i, end) {
  while (i < end && /\s/.test(text[i])) {
    i++
  }
  return i
}

// 从 openIdx 处的开括号找配对的闭括号（跳过字符串字面量），找不到返回 -1。
function findMatching(text, openIdx, end) {
  const open = text[openIdx]
  const close = open === '{' ? '}' : open === '(' ? ')' : open === '[' ? ']' : '}'
  let depth = 0
  let quote = null
  for (let j = openIdx; j < end; j++) {
    const ch = text[j]
    if (quote) {
      if (ch === '\\') {
        j++
        continue
      }
      if (ch === quote) {
        quote = null
      }
      continue
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      quote = ch
      continue
    }
    if (ch === open) {
      depth++
    } else if (ch === close) {
      depth--
      if (depth === 0) {
        return j
      }
    }
  }
  return -1
}

// 解析对象字面量顶层成员（openIdx 指向 '{'），返回 { closeIdx, members }。
// member: { key, kind: 'value' | 'method' | 'shorthand', valueStart }
function parseMembers(text, openIdx, end) {
  const members = []
  let depth = 0
  let quote = null
  let segStart = openIdx + 1
  let closeIdx = -1
  const push = (s, e) => {
    const member = parseMember(text, s, e)
    if (member) {
      members.push(member)
    }
  }
  for (let j = openIdx; j <= end && j < text.length; j++) {
    const ch = text[j]
    if (quote) {
      if (ch === '\\') {
        j++
        continue
      }
      if (ch === quote) {
        quote = null
      }
      continue
    }
    if (j === openIdx) {
      depth = 1
      continue
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      quote = ch
      continue
    }
    if (ch === '{' || ch === '(' || ch === '[') {
      depth++
    } else if (ch === '}' || ch === ')' || ch === ']') {
      depth--
      if (depth === 0) {
        push(segStart, j)
        closeIdx = j
        break
      }
    } else if (ch === ',' && depth === 1) {
      push(segStart, j)
      segStart = j + 1
    }
  }
  return { closeIdx, members }
}

function parseMember(text, start, end) {
  let i = skipWs(text, start, end)
  if (i >= end) {
    return null
  }
  if (text[i] === '.' || text[i] === '[' || text[i] === '}' || text[i] === ')') {
    return null
  }
  // 跳过修饰符
  let guard = 0
  while (guard++ < 4) {
    const m = /^(?:async|get|set|public|private|protected|readonly)\s+/.exec(text.slice(i, end))
    if (m) {
      i += m[0].length
      continue
    }
    if (text[i] === '*') {
      i = skipWs(text, i + 1, end)
      continue
    }
    break
  }
  let key = ''
  const ch = text[i]
  if (ch === "'" || ch === '"') {
    let j = i + 1
    while (j < end && text[j] !== ch) {
      if (text[j] === '\\') {
        key += text[j + 1] || ''
        j += 2
        continue
      }
      key += text[j]
      j++
    }
    i = j + 1
  } else if (isIdentStart(ch)) {
    let j = i
    while (j < end && isIdentChar(text[j])) {
      j++
    }
    key = text.slice(i, j)
    i = j
  } else {
    return null
  }
  if (!key) {
    return null
  }
  i = skipWs(text, i, end)
  if (i < end && text[i] === ':') {
    return { key, kind: 'value', valueStart: skipWs(text, i + 1, end), valueEnd: end }
  }
  if (i < end && (text[i] === '(' || text[i] === '<')) {
    return { key, kind: 'method', valueStart: start, valueEnd: end }
  }
  return { key, kind: 'shorthand', valueStart: start, valueEnd: end }
}

// 定位 `Kind({ ... })` 的配置对象字面量范围；找不到返回 null。
function findConfigObject(stripped, masked, kind) {
  const re = new RegExp(`(?<![.\\w$])${kind}\\s*\\(\\s*\\{`, 'g')
  const m = re.exec(masked)
  if (!m) {
    return null
  }
  const openIdx = m.index + m[0].length - 1
  const closeIdx = findMatching(masked, openIdx, masked.length)
  if (closeIdx < 0) {
    return null
  }
  return { openIdx, closeIdx }
}

// 成员值若直接是对象字面量（`key: { ... }` 或 `key: <Type>{ ... }`），返回内部成员解析结果。
function parseObjectValue(stripped, masked, member, limit) {
  if (member.kind !== 'value') {
    return null
  }
  const brace = masked.indexOf('{', member.valueStart)
  if (brace < 0 || brace > limit) {
    return null
  }
  const between = masked.slice(member.valueStart, brace).trim()
  // 只接受 `key: {` 或带简单类型断言的 `key: xxx as T {` 之外的空隙
  if (between !== '') {
    return null
  }
  const innerClose = findMatching(masked, brace, limit)
  if (innerClose < 0) {
    return null
  }
  const inner = parseMembers(stripped, brace, innerClose)
  return inner
}

function collectDuplicateProblems(members, scope) {
  const problems = []
  const seen = new Set()
  for (const m of members) {
    // 简写成员（`{ a }`）以及被泛型逗号误切的碎片不参与重名判断
    if (m.kind === 'shorthand') {
      continue
    }
    if (seen.has(m.key)) {
      problems.push(`${scope}中重复声明了「${m.key}」（后者会静默覆盖前者）`)
    }
    seen.add(m.key)
  }
  return problems
}

function checkContainerIsObject(member, label) {
  if (member.kind === 'method') {
    return [`${label} 应写成对象字面量，不能写成方法（当前写法会被小程序静默忽略）`]
  }
  return []
}

// 读取成员的简单值文本（到成员结尾），用于 type / styleIsolation 等字面量取值判断。
function memberValueText(stripped, member) {
  if (member.kind !== 'value') {
    return ''
  }
  return stripped.slice(member.valueStart, member.valueEnd).trim()
}

function checkPropertyType(propName, valueText) {
  if (!valueText) {
    return []
  }
  const quoted = /^(['"])(.*?)\1/.exec(valueText)
  if (quoted) {
    return [
      `properties.${propName} 的 type「${quoted[0]}」不是合法构造器（应直接写 String / Number / Boolean / Object / Array / null，不要加引号）`
    ]
  }
  // 简写：`prop: String`
  const simple = /^(null|[A-Za-z_$][\w$]*)\s*(?:[,;]|$)/.exec(valueText)
  if (simple) {
    return PROPERTY_TYPE_NAMES.has(simple[1])
      ? []
      : [
          `properties.${propName} 的 type「${simple[1]}」不是合法构造器（可用：String / Number / Boolean / Object / Array / null）`
        ]
  }
  return []
}

function checkComponentConfig(source) {
  const stripped = tsDataRefs.stripComments(source)
  const masked = tsDataRefs.maskStrings(stripped)
  const config = findConfigObject(stripped, masked, 'Component')
  if (!config) {
    return []
  }
  const problems = []
  const top = parseMembers(stripped, config.openIdx, config.closeIdx)
  problems.push(...collectDuplicateProblems(top.members, 'Component 配置'))

  let propNames = new Set()
  let dataNames = new Set()

  for (const member of top.members) {
    const key = member.key
    if (member.kind === 'shorthand') {
      continue
    }
    if (!COMPONENT_CONFIG_KEYS.has(key)) {
      problems.push(
        `Component 顶层字段「${key}」不是已知配置项（自定义方法应写在 methods 内；拼错的容器键如 method / observor / lifeTimes 会被小程序静默忽略）`
      )
      continue
    }
    if (key === 'properties' || key === 'data' || key === 'methods' || key === 'observers' ||
        key === 'lifetimes' || key === 'pageLifetimes' || key === 'options') {
      if (key === 'properties' || key === 'data' || key === 'methods') {
        problems.push(...checkContainerIsObject(member, `Component 的 ${key}`))
      }
      const inner = parseObjectValue(stripped, masked, member, config.closeIdx)
      if (!inner) {
        continue
      }
      problems.push(...collectDuplicateProblems(inner.members, `${key} `))

      if (key === 'methods') {
        continue
      }
      if (key === 'properties') {
        for (const p of inner.members) {
          propNames.add(p.key)
          if (p.kind === 'value') {
            const valueText = memberValueText(stripped, p)
            if (valueText.charAt(0) === '{') {
              // `prop: { type: String, value: ... }`，检查内部 type
              const brace = stripped.indexOf('{', p.valueStart)
              const innerClose = findMatching(stripped, brace, p.valueEnd)
              if (brace >= 0 && innerClose > brace) {
                const def = parseMembers(stripped, brace, innerClose)
                const typeMember = def.members.find(t => t.key === 'type')
                if (typeMember && typeMember.kind === 'value') {
                  problems.push(...checkPropertyType(p.key, memberValueText(stripped, typeMember)))
                }
              }
            } else {
              problems.push(...checkPropertyType(p.key, valueText))
            }
          }
        }
      } else if (key === 'data') {
        for (const d of inner.members) {
          dataNames.add(d.key)
        }
      } else if (key === 'lifetimes') {
        for (const l of inner.members) {
          if (!COMPONENT_LIFETIMES.includes(l.key)) {
            problems.push(
              `lifetimes 中的「${l.key}」不是合法生命周期（可用：${COMPONENT_LIFETIMES.join(' / ')}；拼错会被静默忽略）`
            )
          }
        }
      } else if (key === 'pageLifetimes') {
        for (const l of inner.members) {
          if (!PAGE_LIFETIMES.includes(l.key)) {
            problems.push(
              `pageLifetimes 中的「${l.key}」不是合法生命周期（可用：${PAGE_LIFETIMES.join(' / ')}；拼错会被静默忽略）`
            )
          }
        }
      } else if (key === 'options') {
        for (const o of inner.members) {
          if (!COMPONENT_OPTIONS_KEYS.has(o.key)) {
            problems.push(
              `options 中的「${o.key}」不是已知选项（可用：${Array.from(COMPONENT_OPTIONS_KEYS).join(' / ')}；拼错会被静默忽略）`
            )
          } else if (o.key === 'styleIsolation') {
            const valueText = memberValueText(stripped, o)
            const strVal = /^['"]([^'"]*)['"]/.exec(valueText)
            if (strVal && !STYLE_ISOLATION_VALUES.has(strVal[1])) {
              problems.push(
                `options.styleIsolation 的值「${strVal[1]}」不合法（可用：${Array.from(STYLE_ISOLATION_VALUES).join(' / ')}）`
              )
            }
          }
        }
      } else if (key === 'observers') {
        // observers 依赖 properties / data，等两者都收集完后再校验（见下）
        continue
      }
    }
  }

  // properties 与 data 重名
  for (const name of propNames) {
    if (dataNames.has(name)) {
      problems.push(`「${name}」同时在 properties 与 data 中声明（属性会覆盖 data 默认值）`)
    }
  }

  // observers 监听名必须来自 properties 或 data
  {
    const observersMember = top.members.find(m => m.key === 'observers')
    const inner = observersMember
      ? parseObjectValue(stripped, masked, observersMember, config.closeIdx)
      : null
    if (inner) {
      for (const obs of inner.members) {
        const tokens = String(obs.key).split(',')
        for (const token of tokens) {
          const path = token.trim()
          if (!path || path.indexOf('**') >= 0) {
            continue
          }
          const first = path.split('.')[0].trim()
          if (!first) {
            continue
          }
          if (!propNames.has(first) && !dataNames.has(first)) {
            problems.push(
              `observers 监听「${path}」引用了未声明的「${first}」（必须在 properties 或 data 中声明，否则永远不会触发）`
            )
          }
        }
      }
    }
  }

  return problems
}

function checkLifecycleCase(keys, names) {
  const problems = []
  const lowerToName = new Map()
  for (const n of names) {
    lowerToName.set(n.toLowerCase(), n)
  }
  for (const key of keys) {
    if (names.includes(key)) {
      continue
    }
    const expected = lowerToName.get(key.toLowerCase())
    if (expected) {
      problems.push(
        `生命周期「${key}」大小写不正确，应为「${expected}」（大小写错误会被小程序静默忽略，钩子不会触发）`
      )
    }
  }
  return problems
}

function checkPageConfig(source) {
  const stripped = tsDataRefs.stripComments(source)
  const masked = tsDataRefs.maskStrings(stripped)
  const config = findConfigObject(stripped, masked, 'Page')
  if (!config) {
    return []
  }
  const problems = []
  const top = parseMembers(stripped, config.openIdx, config.closeIdx)
  problems.push(...collectDuplicateProblems(top.members, 'Page 配置'))
  problems.push(
    ...checkLifecycleCase(
      top.members.map(m => m.key),
      PAGE_LIFECYCLE_NAMES
    )
  )
  for (const member of top.members) {
    if (PAGE_COMPONENT_ONLY_KEYS.has(member.key)) {
      problems.push(
        `Page 不支持 Component 专属配置「${member.key}」，会被小程序静默忽略（页面自定义方法应直接写在顶层，不要包在 methods 里）`
      )
    }
    if (member.key === 'data') {
      problems.push(...checkContainerIsObject(member, 'Page 的 data'))
    }
  }
  return problems
}

function checkAppConfig(source) {
  const stripped = tsDataRefs.stripComments(source)
  const masked = tsDataRefs.maskStrings(stripped)
  const config = findConfigObject(stripped, masked, 'App')
  if (!config) {
    return []
  }
  const problems = []
  const top = parseMembers(stripped, config.openIdx, config.closeIdx)
  problems.push(...collectDuplicateProblems(top.members, 'App 配置'))
  problems.push(
    ...checkLifecycleCase(
      top.members.map(m => m.key),
      APP_LIFECYCLE_NAMES
    )
  )
  for (const member of top.members) {
    if (PAGE_COMPONENT_ONLY_KEYS.has(member.key)) {
      problems.push(
        `App 不支持 Component 专属配置「${member.key}」，会被小程序静默忽略`
      )
    }
  }
  return problems
}

module.exports = {
  COMPONENT_CONFIG_KEYS,
  COMPONENT_LIFETIMES,
  PAGE_LIFETIMES,
  COMPONENT_OPTIONS_KEYS,
  STYLE_ISOLATION_VALUES,
  PROPERTY_TYPE_NAMES,
  PAGE_COMPONENT_ONLY_KEYS,
  PAGE_LIFECYCLE_NAMES,
  APP_LIFECYCLE_NAMES,
  parseMembers,
  findConfigObject,
  checkComponentConfig,
  checkPageConfig,
  checkAppConfig
}
