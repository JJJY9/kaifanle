/**
 * 前后端共享枚举与订单状态机口径静态一致性校验纯函数
 * （供 scripts/check-project.js 与单测共用）：
 * 客户端（miniprogram）与云函数（cloudfunctions/api）各自维护了一份订单状态、
 * 餐次、菜品状态、许愿状态、评价标签等枚举，没有共享模块，改一处漏改另一处时
 * 双方都不会报错——只会出现时间线文案对不上、客户端给出的下一个状态被云端
 * 状态机拒绝、传了云端不认的餐次被静默落回默认值等问题：
 * - 客户端 STATUS_STEP_TEXT 与云函数 STEP_TITLES：键集合与文案必须完全一致；
 * - 客户端 NEXT_STATUS 与云函数 ALLOWED_TRANSITIONS：流转起点状态集合一致，
 *   且客户端给出的每个下一步都必须在云端允许的流转里；
 * - 客户端 OrderStatus 联合类型必须与云端状态机出现的全部状态（流转起点 + 目标）一致；
 * - 客户端 MEALS 的 id 顺序与 MealId 联合类型必须与云端 MEALS 一致，云端 MEAL_KEYS 同理；
 * - 客户端 Dish.status 联合类型与云端 DISH_STATUS、WishStatus 与云端 WISH_STATUS 一致；
 * - 下单评价页 RATING_TAGS 与云端 RATING_TAGS 一致（客户端能选的标签云端必须收）。
 * 只做字符串字面量级别的静态比对；某一边的常量不是字面量（或找不到）时跳过该项。
 */

const tsDataRefs = require('./ts-data-refs')
const wxmlData = require('./wxml-data')

// 解码单/双引号字符串字面量（支持常见转义），返回 { value, end }；不是字符串返回 null。
function readStringLiteral(text, start) {
  const quote = text[start]
  if (quote !== "'" && quote !== '"') {
    return null
  }
  let value = ''
  let i = start + 1
  while (i < text.length) {
    const ch = text[i]
    if (ch === '\\' && i + 1 < text.length) {
      const next = text[i + 1]
      value += next === 'n' ? '\n' : next === 't' ? '\t' : next
      i += 2
      continue
    }
    if (ch === quote) {
      return { value, end: i + 1 }
    }
    if (ch === '\n') {
      return null
    }
    value += ch
    i++
  }
  return null
}

function skipWs(text, i) {
  while (i < text.length && /\s/.test(text[i])) {
    i++
  }
  return i
}

// 从 openIdx 处的 { / [ / ( 起找配对的闭合括号（跳过字符串内的括号），找不到返回 -1。
function findBracketEnd(text, openIdx) {
  const open = text[openIdx]
  const close = open === '{' ? '}' : open === '[' ? ']' : open === '(' ? ')' : ''
  if (!close) {
    return -1
  }
  let depth = 0
  let i = openIdx
  while (i < text.length) {
    const ch = text[i]
    if (ch === "'" || ch === '"' || ch === '`') {
      i++
      while (i < text.length && text[i] !== ch) {
        if (text[i] === '\\') {
          i++
        }
        i++
      }
      if (i >= text.length) {
        return -1
      }
      i++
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
    i++
  }
  return -1
}

// 定位 `(export) const NAME ... =` 的值起始下标（跳过空白），找不到返回 -1。
function findConstValueStart(stripped, name) {
  const re = new RegExp(
    `(?:^|\\n)\\s*(?:export\\s+)?const\\s+${name}\\b[^=\\n]*=`
  )
  const m = re.exec(stripped)
  if (!m) {
    return -1
  }
  return skipWs(stripped, m.index + m[0].length)
}

// 取 `const NAME = { ... }` 的类型化顶层片段（已去注释，保留字符串）。
function constObjectSegments(source, name) {
  const stripped = tsDataRefs.stripComments(source)
  const start = findConstValueStart(stripped, name)
  if (start < 0 || stripped[start] !== '{') {
    return null
  }
  const end = findBracketEnd(stripped, start)
  if (end < 0) {
    return null
  }
  const [segs] = wxmlData.parseObjectSegments(stripped, start)
  return segs
}

function readKeyFromSegment(seg) {
  const m = /^\s*(?:'([^']+)'|"([^"]+)"|([A-Za-z_$][\w$]*))\s*:/.exec(seg)
  if (!m) {
    return null
  }
  const key = m[1] !== undefined ? m[1] : m[2] !== undefined ? m[2] : m[3]
  return { key, rest: seg.slice(m[0].length) }
}

// 解析 `const NAME = { key: 'value', ... }` 字符串映射为 [key, value] 数组；
// 值不是字符串字面量的条目跳过；常量不是对象字面量时返回 null。
function parseConstStringMap(source, name) {
  const segs = constObjectSegments(source, name)
  if (!segs) {
    return null
  }
  const entries = []
  for (const seg of segs) {
    const parsed = readKeyFromSegment(seg)
    if (!parsed) {
      continue
    }
    const rest = parsed.rest.trim()
    const lit = readStringLiteral(rest, 0)
    if (!lit) {
      continue
    }
    entries.push([parsed.key, lit.value])
  }
  return entries.length ? entries : null
}

// 解析 `const NAME = { key: ['a', 'b'], ... }` 的字符串数组映射为 [key, string[]]；
// 值不是纯字符串数组的条目跳过；常量不是对象字面量时返回 null。
function parseConstStringArrayMap(source, name) {
  const segs = constObjectSegments(source, name)
  if (!segs) {
    return null
  }
  const entries = []
  for (const seg of segs) {
    const parsed = readKeyFromSegment(seg)
    if (!parsed) {
      continue
    }
    const rest = parsed.rest.trim()
    if (rest[0] !== '[') {
      continue
    }
    const items = parseStringArrayBody(rest, 0)
    if (items) {
      entries.push([parsed.key, items])
    }
  }
  return entries.length ? entries : null
}

// 从 `[...]` 字面量文本解析纯字符串数组；混入非字符串元素返回 null。
function parseStringArrayBody(text, openIdx) {
  const end = findBracketEnd(text, openIdx)
  if (end < 0) {
    return null
  }
  const [segs] = wxmlData.parseObjectSegments(text, openIdx)
  const items = []
  for (const raw of segs) {
    const piece = raw.trim()
    if (!piece) {
      continue
    }
    const lit = readStringLiteral(piece, 0)
    if (!lit || piece.slice(lit.end).trim() !== '') {
      return null
    }
    items.push(lit.value)
  }
  return items
}

// 解析 `const NAME = ['a', 'b']` 纯字符串数组常量，不存在或非字面量返回 null。
function parseConstStringArray(source, name) {
  const stripped = tsDataRefs.stripComments(source)
  const start = findConstValueStart(stripped, name)
  if (start < 0 || stripped[start] !== '[') {
    return null
  }
  return parseStringArrayBody(stripped, start)
}

// 解析 `const NAME = [{ id: 'breakfast', name: '早餐' }, ...]` 里每个对象的 id 字段。
function parseConstObjectIdArray(source, name) {
  const stripped = tsDataRefs.stripComments(source)
  const start = findConstValueStart(stripped, name)
  if (start < 0 || stripped[start] !== '[') {
    return null
  }
  const end = findBracketEnd(stripped, start)
  if (end < 0) {
    return null
  }
  const body = stripped.slice(start + 1, end)
  const ids = []
  const re = /\bid\s*:\s*(['"])([^'"]+)\1/g
  let m
  while ((m = re.exec(body))) {
    ids.push(m[2])
  }
  return ids.length ? ids : null
}

// 从 pos 起解析 `'a' | 'b' | ...` 纯字符串字面量联合；混入标识符/泛型等返回 null。
function parseUnionAt(text, pos) {
  const members = []
  let i = skipWs(text, pos)
  let needMember = true
  while (i < text.length) {
    const ch = text[i]
    if (ch === '|') {
      if (needMember) {
        // 仅允许出现在联合开头的引导竖线（多行写法 `= \n | 'a'`）
        if (members.length === 0) {
          i = skipWs(text, i + 1)
          continue
        }
        return null
      }
      needMember = true
      i = skipWs(text, i + 1)
      continue
    }
    if (ch === "'" || ch === '"') {
      if (!needMember) {
        return null
      }
      const lit = readStringLiteral(text, i)
      if (!lit) {
        return null
      }
      members.push(lit.value)
      needMember = false
      i = skipWs(text, lit.end)
      continue
    }
    if (!needMember) {
      return members.length ? members : null
    }
    return null
  }
  return !needMember && members.length ? members : null
}

// 解析 `(export) type NAME = 'a' | 'b'` 字符串字面量联合类型，找不到返回 null。
function extractTypeUnion(source, typeName) {
  const stripped = tsDataRefs.stripComments(source)
  const re = new RegExp(`(?:^|\\n)\\s*(?:export\\s+)?type\\s+${typeName}\\s*=`)
  const m = re.exec(stripped)
  if (!m) {
    return null
  }
  return parseUnionAt(stripped, m.index + m[0].length)
}

// 解析 `(export) interface NAME { ... prop: 'a' | 'b' ... }` 里某属性联合类型。
function extractInterfacePropUnion(source, interfaceName, propName) {
  const stripped = tsDataRefs.stripComments(source)
  const re = new RegExp(
    `(?:^|\\n)\\s*(?:export\\s+)?interface\\s+${interfaceName}\\b[^{]*\\{`
  )
  const m = re.exec(stripped)
  if (!m) {
    return null
  }
  const openIdx = m.index + m[0].length - 1
  const closeIdx = findBracketEnd(stripped, openIdx)
  if (closeIdx < 0) {
    return null
  }
  const body = stripped.slice(openIdx + 1, closeIdx)
  const propRe = new RegExp(`(?:^|[;\\n])\\s*${propName}\\s*\\??\\s*:`)
  const pm = propRe.exec(body)
  if (!pm) {
    return null
  }
  return parseUnionAt(body, pm.index + pm[0].length)
}

function mapToSet(entries) {
  return new Set(entries.map(([key]) => key))
}

function compareStringMaps(label, clientEntries, cloudEntries) {
  const problems = []
  const client = new Map(clientEntries)
  const cloud = new Map(cloudEntries)
  for (const [key, cloudValue] of cloud) {
    if (!client.has(key)) {
      problems.push(`${label}：云函数有 "${key}"，客户端缺少`)
    } else if (client.get(key) !== cloudValue) {
      problems.push(
        `${label}：${key} 文案不一致（客户端「${client.get(key)}」≠ 云函数「${cloudValue}」）`
      )
    }
  }
  for (const key of client.keys()) {
    if (!cloud.has(key)) {
      problems.push(`${label}：客户端有 "${key}"，云函数缺少`)
    }
  }
  return problems
}

function compareStringSets(label, clientValues, cloudValues) {
  const problems = []
  const client = new Set(clientValues)
  const cloud = new Set(cloudValues)
  for (const value of cloud) {
    if (!client.has(value)) {
      problems.push(`${label}：云函数有 "${value}"，客户端缺少`)
    }
  }
  for (const value of client) {
    if (!cloud.has(value)) {
      problems.push(`${label}：客户端有 "${value}"，云函数缺少`)
    }
  }
  return problems
}

function compareStringArrays(label, clientValues, cloudValues) {
  const problems = []
  if (
    clientValues.length === cloudValues.length &&
    clientValues.every((value, index) => value === cloudValues[index])
  ) {
    return problems
  }
  problems.push(
    `${label}不一致（客户端 [${clientValues.join(', ')}] ≠ 云函数 [${cloudValues.join(', ')}]）`
  )
  return problems
}

// input: { constantsSource, typesSource, cloudSource, orderDetailSource? }
// 任一侧无法静态解析的项跳过（不误报），返回问题描述数组。
function checkSharedEnums(input) {
  const {
    constantsSource = '',
    typesSource = '',
    cloudSource = '',
    orderDetailSource = ''
  } = input || {}
  const problems = []

  // 1. 订单状态时间线文案
  const clientSteps = parseConstStringMap(constantsSource, 'STATUS_STEP_TEXT')
  const cloudSteps = parseConstStringMap(cloudSource, 'STEP_TITLES')
  if (clientSteps && cloudSteps) {
    problems.push(
      ...compareStringMaps(
        '订单状态时间线文案（STATUS_STEP_TEXT vs STEP_TITLES）',
        clientSteps,
        cloudSteps
      )
    )
  }

  // 2. 订单状态流转
  const clientNext = parseConstStringMap(constantsSource, 'NEXT_STATUS')
  const cloudTransitions = parseConstStringArrayMap(
    cloudSource,
    'ALLOWED_TRANSITIONS'
  )
  if (clientNext && cloudTransitions) {
    const cloudMap = new Map(cloudTransitions)
    const clientKeys = mapToSet(clientNext)
    const cloudKeys = new Set(cloudMap.keys())
    for (const key of cloudKeys) {
      if (!clientKeys.has(key)) {
        problems.push(
          `订单状态流转：云函数 ALLOWED_TRANSITIONS 有起始状态 "${key}"，客户端 NEXT_STATUS 缺少`
        )
      }
    }
    for (const key of clientKeys) {
      if (!cloudKeys.has(key)) {
        problems.push(
          `订单状态流转：客户端 NEXT_STATUS 有起始状态 "${key}"，云函数 ALLOWED_TRANSITIONS 缺少`
        )
      }
    }
    for (const [from, to] of clientNext) {
      const allowed = cloudMap.get(from)
      if (allowed && allowed.indexOf(to) === -1) {
        problems.push(
          `订单状态流转：客户端 NEXT_STATUS 给出 ${from} → ${to}，但云函数 ALLOWED_TRANSITIONS[${from}] 只允许 [${allowed.join(', ')}]`
        )
      }
    }
  }

  // 3. OrderStatus 联合类型 vs 云端状态机全部状态
  const clientOrderStatus = extractTypeUnion(typesSource, 'OrderStatus')
  if (clientOrderStatus && cloudTransitions) {
    const cloudStatuses = new Set()
    for (const [from, targets] of cloudTransitions) {
      cloudStatuses.add(from)
      for (const to of targets) {
        cloudStatuses.add(to)
      }
    }
    problems.push(
      ...compareStringSets(
        '订单状态枚举（客户端 OrderStatus vs 云函数状态机）',
        clientOrderStatus,
        Array.from(cloudStatuses)
      )
    )
  }

  // 4. 餐次：客户端 MEALS 顺序、MealId 联合类型 vs 云端 MEALS / MEAL_KEYS
  const cloudMeals = parseConstStringArray(cloudSource, 'MEALS')
  const cloudMealKeys = parseConstStringArray(cloudSource, 'MEAL_KEYS')
  if (cloudMeals && cloudMealKeys) {
    problems.push(
      ...compareStringArrays('云函数餐次列表（MEALS vs MEAL_KEYS）', cloudMealKeys, cloudMeals)
    )
  }
  const clientMealIds = parseConstObjectIdArray(constantsSource, 'MEALS')
  if (clientMealIds && cloudMeals) {
    problems.push(
      ...compareStringArrays('餐次列表（客户端 MEALS vs 云函数 MEALS）', clientMealIds, cloudMeals)
    )
  }
  const clientMealType = extractTypeUnion(typesSource, 'MealId')
  if (clientMealType && cloudMeals) {
    problems.push(
      ...compareStringSets(
        '餐次枚举（客户端 MealId vs 云函数 MEALS）',
        clientMealType,
        cloudMeals
      )
    )
  }

  // 5. 菜品状态
  const clientDishStatus = extractInterfacePropUnion(typesSource, 'Dish', 'status')
  const cloudDishStatus = parseConstStringArray(cloudSource, 'DISH_STATUS')
  if (clientDishStatus && cloudDishStatus) {
    problems.push(
      ...compareStringSets(
        '菜品状态枚举（客户端 Dish.status vs 云函数 DISH_STATUS）',
        clientDishStatus,
        cloudDishStatus
      )
    )
  }

  // 6. 许愿状态
  const clientWishStatus = extractTypeUnion(typesSource, 'WishStatus')
  const cloudWishStatus = parseConstStringArray(cloudSource, 'WISH_STATUS')
  if (clientWishStatus && cloudWishStatus) {
    problems.push(
      ...compareStringSets(
        '许愿状态枚举（客户端 WishStatus vs 云函数 WISH_STATUS）',
        clientWishStatus,
        cloudWishStatus
      )
    )
  }

  // 7. 评价标签
  const clientRatingTags = orderDetailSource
    ? parseConstStringArray(orderDetailSource, 'RATING_TAGS')
    : null
  const cloudRatingTags = parseConstStringArray(cloudSource, 'RATING_TAGS')
  if (clientRatingTags && cloudRatingTags) {
    problems.push(
      ...compareStringSets(
        '评价标签（客户端 RATING_TAGS vs 云函数 RATING_TAGS）',
        clientRatingTags,
        cloudRatingTags
      )
    )
  }

  return problems
}

module.exports = {
  readStringLiteral,
  parseConstStringMap,
  parseConstStringArrayMap,
  parseConstStringArray,
  parseConstObjectIdArray,
  parseUnionAt,
  extractTypeUnion,
  extractInterfacePropUnion,
  checkSharedEnums
}
