/**
 * TS 读取 this.data.X / this.properties.X 字段的静态校验纯函数
 * （供 scripts/check-project.js 与单测共用）：
 * - 从 TS 源码里收集「静态可确认的数据字段」：data / properties 对象字面量的顶层键、
 *   this.setData({...}) 字面量键（'a.b' 取路径首段）、this.setData(IDENT) 中 IDENT
 *   为同文件对象字面量时的键、以及 this.data.X = / this.data['X'] = 赋值；
 * - 扫描 TS 里读取 this.data.X / this.data?.X / this.data['X'] /
 *   const { a, b } = this.data 与 this.properties.X 的位置（跳过注释与字符串字面量，
 *   模板字符串里的 ${...} 表达式按代码处理；赋值目标不算读取）；
 * - 读取的字段不在静态字段集合里时报错——常见于拼错字段名或删字段漏改 TS 读取处，
 *   this.data.xxx 静默得到 undefined 且小程序不报任何错（wxml-data 只校验模板 → TS
 *   方向，发现不了 TS 里读错字段）；
 * - 反向 checkSetDataDeclarations：this.setData({...}) 字面量键、this.setData(IDENT)
 *   的命名对象字面量键与 this.data.X = 赋值写出的字段必须在同文件 data / properties
 *   对象字面量里声明过（只认 this.setData，其它实例的 setData 不算）。
 */

const wxmlData = require('./wxml-data')

// 扫描源码并把注释替换为等量空白（保留换行、保留字符串原样）。
// 模板字符串内追踪 ${...} 嵌套：表达式里的代码照常处理，模板文本里的 // 或 /* 不当注释。
function stripComments(source) {
  const text = String(source || '')
  let out = ''
  let i = 0
  // 帧栈：{ type: 'template' } 或 { type: 'interp', depth }
  const frames = []
  const inTemplate = () =>
    frames.length > 0 && frames[frames.length - 1].type === 'template'
  while (i < text.length) {
    const ch = text[i]
    const next = text[i + 1]
    if (inTemplate()) {
      if (ch === '\\') {
        out += ch + (next || '')
        i += 2
        continue
      }
      if (ch === '`') {
        out += ch
        frames.pop()
        i++
        continue
      }
      if (ch === '$' && next === '{') {
        out += '${'
        frames.push({ type: 'interp', depth: 0 })
        i += 2
        continue
      }
      out += ch
      i++
      continue
    }
    if (ch === "'" || ch === '"') {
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
    if (ch === '`') {
      out += ch
      i++
      frames.push({ type: 'template' })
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
    if (frames.length && ch === '{') {
      const top = frames[frames.length - 1]
      if (top.type === 'interp') {
        top.depth++
      }
      out += ch
      i++
      continue
    }
    if (frames.length && ch === '}') {
      const top = frames[frames.length - 1]
      if (top.type === 'interp') {
        if (top.depth === 0) {
          frames.pop()
          out += ch
          i++
          continue
        }
        top.depth--
      }
      out += ch
      i++
      continue
    }
    out += ch
    i++
  }
  return out
}

// 与 stripComments 结果等长：把 '...' / "..." 的字符串内容与模板字符串的文本替换为空格
// （引号、反引号、换行保留），模板里的 ${...} 表达式保持原样。
// 这样按位置从本串找到的引用一定不在字符串里，且下标可与 stripComments 结果对齐取回字面量。
function maskStrings(stripped) {
  const text = String(stripped || '')
  let out = ''
  let i = 0
  const frames = []
  const inTemplate = () =>
    frames.length > 0 && frames[frames.length - 1].type === 'template'
  while (i < text.length) {
    const ch = text[i]
    const next = text[i + 1]
    if (inTemplate()) {
      if (ch === '\\') {
        out += '  '
        i += 2
        continue
      }
      if (ch === '`') {
        out += ch
        frames.pop()
        i++
        continue
      }
      if (ch === '$' && next === '{') {
        out += '${'
        frames.push({ type: 'interp', depth: 0 })
        i += 2
        continue
      }
      out += ch === '\n' ? '\n' : ' '
      i++
      continue
    }
    if (ch === "'" || ch === '"') {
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
    if (ch === '`') {
      out += ch
      i++
      frames.push({ type: 'template' })
      continue
    }
    if (frames.length && ch === '{') {
      const top = frames[frames.length - 1]
      if (top.type === 'interp') {
        top.depth++
      }
      out += ch
      i++
      continue
    }
    if (frames.length && ch === '}') {
      const top = frames[frames.length - 1]
      if (top.type === 'interp') {
        if (top.depth === 0) {
          frames.pop()
          out += ch
          i++
          continue
        }
        top.depth--
      }
      out += ch
      i++
      continue
    }
    out += ch
    i++
  }
  return out
}

// 在去注释的源码里按深度取对象字面量（openIdx 指向 '{'）的顶层键名。
function literalKeysAt(ts, openIdx, target) {
  const [segs, end] = wxmlData.parseObjectSegments(ts, openIdx)
  segs.forEach(seg => wxmlData.addKeyFromSegment(seg, target))
  return end
}

// 同文件里 const/let/var 标识符 = { ... } 的对象字面量键。
function collectNamedLiteralKeys(ts, name, target) {
  const re = new RegExp(
    `\\b(?:const|let|var)\\s+${name.replace(/\$/g, '\\$')}[^=\\n]*=\\s*\\{`,
    'g'
  )
  let match
  while ((match = re.exec(ts))) {
    const openIdx = match.index + match[0].length - 1
    const end = literalKeysAt(ts, openIdx, target)
    re.lastIndex = end
  }
}

/**
 * 收集 TS 里静态可确认的数据字段。
 * 返回 { all: Set, properties: Set }：all 为 this.data 可用字段（data / properties /
 * setData / 赋值），properties 仅 properties 声明的键。
 */
function collectDataFields(source) {
  const ts = wxmlData.blankOutLineComments(source)
  const all = new Set()
  const properties = new Set()
  let match
  for (const field of ['data', 'properties']) {
    const re = new RegExp(`\\b${field}\\s*:\\s*\\{`, 'g')
    while ((match = re.exec(ts))) {
      const openIdx = match.index + match[0].length - 1
      const target = new Set()
      const end = literalKeysAt(ts, openIdx, target)
      target.forEach(key => {
        all.add(key)
        if (field === 'properties') {
          properties.add(key)
        }
      })
      re.lastIndex = end
    }
  }
  const setDataRe = /setData\s*\(\s*/g
  while ((match = setDataRe.exec(ts))) {
    const j = match.index + match[0].length
    if (ts[j] === '{') {
      setDataRe.lastIndex = literalKeysAt(ts, j, all)
    } else {
      const idMatch = /^([A-Za-z_$][\w$]*)\s*[,)]/.exec(ts.slice(j))
      if (idMatch) {
        collectNamedLiteralKeys(ts, idMatch[1], all)
      }
    }
  }
  const assignRe = /this\.data\s*\.\s*([A-Za-z_$][\w$]*)\s*=(?!=)|this\.data\s*\[\s*['"]([^'"]+)['"]\s*\]\s*=(?!=)/g
  while ((match = assignRe.exec(ts))) {
    all.add((match[1] || match[2]).split('.')[0])
  }
  return { all, properties }
}

/**
 * 提取 TS 里对 this.data.X / this.properties.X 的字段读取。
 * 返回 [{ kind: 'data' | 'properties', field, index }]，index 为在源码中的近似位置。
 */
function extractDataReads(source) {
  const stripped = stripComments(source)
  const masked = maskStrings(stripped)
  const reads = []
  let match
  for (const kind of ['data', 'properties']) {
    const re = new RegExp(
      `\\bthis\\s*(?:\\.|\\?\\.)\\s*${kind}\\s*(?:\\.|\\?\\.)\\s*([A-Za-z_$][\\w$]*)`,
      'g'
    )
    while ((match = re.exec(masked))) {
      const after = masked.slice(re.lastIndex)
      if (/^\s*=(?!=)/.test(after)) {
        continue
      }
      reads.push({ kind, field: match[1], index: match.index })
    }
  }
  const dataBracketRe = /this\s*(?:\.|\?\.)\s*data\s*\[\s*(['"])(\s*)\1\s*\]/g
  while ((match = dataBracketRe.exec(masked))) {
    const quoteIdx = match.index + match[0].indexOf(match[1])
    const key = stripped.slice(quoteIdx + 1, quoteIdx + 1 + match[2].length)
    const after = masked.slice(match.index + match[0].length)
    if (/^\s*=(?!=)/.test(after)) {
      continue
    }
    reads.push({ kind: 'data', field: key.split('.')[0], index: match.index })
  }
  const destrRe = /(?:const|let|var)\s*\{([^{}]*)\}\s*=\s*this\s*(?:\.|\?\.)\s*data\b/g
  while ((match = destrRe.exec(masked))) {
    for (const raw of match[1].split(',')) {
      const piece = raw.trim()
      if (!piece || piece.indexOf('...') === 0) {
        continue
      }
      const key = piece.split(/[:=]/)[0].trim()
      if (/^[A-Za-z_$][\w$]*$/.test(key)) {
        reads.push({ kind: 'data', field: key, index: match.index })
      }
    }
  }
  return reads
}

// 收集 data / properties 对象字面量的顶层键（只算声明，setData / 赋值不算）。
function collectDeclaredDataKeys(stripped, masked) {
  const keys = new Set()
  let match
  for (const field of ['data', 'properties']) {
    const re = new RegExp(`\\b${field}\\s*:\\s*\\{`, 'g')
    while ((match = re.exec(masked))) {
      const openIdx = match.index + match[0].length - 1
      const end = literalKeysAt(stripped, openIdx, keys)
      re.lastIndex = end
    }
  }
  return keys
}

// 在 masked 里定位 const/let/var NAME = { ... } 并在 stripped 里解析其顶层键。
function collectNamedLiteralKeysIn(stripped, masked, name, target) {
  const escaped = name.replace(/\$/g, '\\$')
  const re = new RegExp(
    `\\b(?:const|let|var)\\s+${escaped}[^=\\n]*=\\s*\\{`,
    'g'
  )
  let match
  while ((match = re.exec(masked))) {
    const openIdx = match.index + match[0].length - 1
    const end = literalKeysAt(stripped, openIdx, target)
    re.lastIndex = end
  }
}

// 提取 TS 里向 this.data 写入字段的位置：this.setData({...}) 字面量键、
// this.setData(IDENT)（IDENT 为同文件命名对象字面量）、this.data.X = 赋值。
// 只认 this.setData，不把 tabBar.setData / 其它实例的 setData 算进来。
function extractDataWrites(source) {
  const stripped = stripComments(source)
  const masked = maskStrings(stripped)
  const writes = []
  let match
  const setDataRe = /\bthis\s*(?:\.|\?\.)\s*setData\s*\(\s*/g
  while ((match = setDataRe.exec(masked))) {
    const j = match.index + match[0].length
    if (masked[j] === '{') {
      const target = new Set()
      const end = literalKeysAt(stripped, j, target)
      target.forEach(field => writes.push({ field, index: match.index }))
      setDataRe.lastIndex = end
      continue
    }
    const idMatch = /^([A-Za-z_$][\w$]*)\s*[,)]/.exec(masked.slice(j))
    if (idMatch) {
      const target = new Set()
      // 先在 masked 里枚举，再回到原位置解析，这里用同一 stripped 文本解析即可
      collectNamedLiteralKeysIn(stripped, masked, idMatch[1], target)
      target.forEach(field => writes.push({ field, index: match.index }))
    }
  }
  const assignDotRe = /this\.data\s*\.\s*([A-Za-z_$][\w$]*)\s*=(?!=)/g
  while ((match = assignDotRe.exec(masked))) {
    writes.push({ field: match[1].split('.')[0], index: match.index })
  }
  const assignBracketRe = /this\.data\s*\[\s*(['"])(\s*)\1\s*\]\s*=(?!=)/g
  while ((match = assignBracketRe.exec(masked))) {
    const quoteIdx = match.index + match[0].indexOf(match[1])
    const key = stripped.slice(quoteIdx + 1, quoteIdx + 1 + match[2].length)
    const field = key.split('.')[0].trim()
    if (field) {
      writes.push({ field, index: match.index })
    }
  }
  return writes
}

// 反向校验：this.setData 字面量键与 this.data.X = 赋值的字段必须在同文件
// data / properties 对象字面量里声明过。拼错字段名（写 loadding、data 里是
// loading）或新增字段漏写进 data 时，模板与 this.data.X 读到的始终是旧值/undefined，
// 小程序不报任何错（正向的 checkTsDataRefs 把 setData 键当成已定义，查不出这类问题）。
function checkSetDataDeclarations(source) {
  const stripped = stripComments(source)
  const masked = maskStrings(stripped)
  const declared = collectDeclaredDataKeys(stripped, masked)
  const problems = []
  const seen = new Set()
  for (const write of extractDataWrites(source)) {
    if (declared.has(write.field) || seen.has(write.field)) {
      continue
    }
    seen.add(write.field)
    problems.push(
      `setData / this.data 写入了未在 data / properties 中声明的字段「${write.field}」，模板读到的仍是未声明字段（拼错字段名或漏写进 data）`
    )
  }
  return problems
}

// 返回问题描述数组（空数组表示通过）。
function checkTsDataRefs(source) {
  const fields = collectDataFields(source)
  const problems = []
  const seen = new Set()
  for (const read of extractDataReads(source)) {
    const dedupeKey = read.kind + '.' + read.field
    if (seen.has(dedupeKey)) {
      continue
    }
    seen.add(dedupeKey)
    const ok =
      read.kind === 'properties'
        ? fields.properties.has(read.field)
        : fields.all.has(read.field)
    if (ok) {
      continue
    }
    problems.push(
      read.kind === 'properties'
        ? `读取了 this.properties.${read.field}，但同文件 properties 里没有声明该属性`
        : `读取了 this.data.${read.field}，但同文件 data / properties / setData 字面量 / 赋值里都没有定义该字段`
    )
  }
  return problems
}

module.exports = {
  stripComments,
  maskStrings,
  collectDataFields,
  extractDataReads,
  checkTsDataRefs,
  extractDataWrites,
  checkSetDataDeclarations
}
