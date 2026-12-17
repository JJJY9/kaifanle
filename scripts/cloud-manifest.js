/**
 * 云函数清单与配置静态一致性校验纯函数
 * （供 scripts/check-project.js 与单测共用）：
 * - 每个云函数目录必须有可解析的 package.json 与入口文件（package.json 的 main，
 *   默认 index.js），入口文件必须导出 exports.main——缺 main 时部署成功但调用
 *   直接报错，云函数是纯 JS，tsc 检查不到；
 * - 所有 .js/.cjs 文件必须能通过 vm.Script 语法解析（tsconfig 只含 miniprogram，
 *   云端 JS 语法错误要等部署/调用时才会暴露）；
 * - 相对路径 require('./x') / require('../x') 的目标文件必须存在；
 * - 非内置包的 require('pkg') 必须在同目录 package.json 的 dependencies 里声明，
 *   否则云端运行时 Cannot find module；
 * - config.json 的 permissions.openapi 条目必须是 "命名空间.方法" 形式；源码里
 *   通过 cloud.openapi.<命名空间>.<方法>(...) 调用的接口必须在 permissions.openapi
 *   中声明（未声明时部署成功但调用报权限错误）；声明了却从未调用的给 warning
 *   （最小权限原则）；
 * - triggers 必须是对象数组，name 非空不重复、type 为 timer、config 为 7 段 cron；
 *   timeout 若存在须为正整数秒。
 */

const vm = require('vm')
const moduleBuiltin = require('module')

const BUILTIN_MODULES = new Set(moduleBuiltin.builtinModules || [])

const REGEX_PRECEDING_CHARS = new Set([
  '(', ',', '=', ':', '[', '!', '&', '|', '?', '{', '}', ';',
  '+', '-', '*', '%', '^', '~', '<', '>', '\n'
])
const REGEX_PRECEDING_WORDS = new Set([
  'return', 'typeof', 'case', 'in', 'of', 'new', 'delete', 'void',
  'throw', 'else', 'do', 'yield', 'await'
])

function lineAt(text, index) {
  let line = 1
  for (let i = 0; i < index && i < text.length; i++) {
    if (text[i] === '\n') {
      line++
    }
  }
  return line
}

// 把行/块注释替换成等长空白（保留换行与行号），字符串/模板/正则原样保留，
// 避免注释里被注释掉的 require / cloud.openapi 调用被误算。
function maskComments(source, blankStrings) {
  const text = String(source || '')
  const n = text.length
  const blank = Boolean(blankStrings)
  let out = ''
  let i = 0
  let prevChar = ''
  let prevWord = ''

  const isRegexStart = () => {
    if (!prevChar) {
      return true
    }
    if (REGEX_PRECEDING_WORDS.has(prevWord)) {
      return true
    }
    return REGEX_PRECEDING_CHARS.has(prevChar)
  }

  while (i < n) {
    const ch = text[i]
    const next = text[i + 1]
    if (ch === '/' && next === '/') {
      while (i < n && text[i] !== '\n') {
        out += ' '
        i++
      }
      continue
    }
    if (ch === '/' && next === '*') {
      out += '  '
      i += 2
      while (i < n && !(text[i] === '*' && text[i + 1] === '/')) {
        out += text[i] === '\n' ? '\n' : ' '
        i++
      }
      if (i < n) {
        out += '  '
        i += 2
      }
      continue
    }
    if (ch === "'" || ch === '"') {
      const quote = ch
      out += ch
      i++
      while (i < n && text[i] !== quote && text[i] !== '\n') {
        if (text[i] === '\\' && i + 1 < n) {
          out += blank ? '  ' : text[i] + text[i + 1]
          i += 2
          continue
        }
        out += blank ? ' ' : text[i]
        i++
      }
      if (i < n && text[i] === quote) {
        out += quote
        i++
      }
      prevChar = quote
      prevWord = ''
      continue
    }
    if (ch === '`') {
      out += ch
      i++
      while (i < n && text[i] !== '`') {
        if (text[i] === '\\' && i + 1 < n) {
          out += blank ? (text[i + 1] === '\n' ? ' \n' : '  ') : text[i] + text[i + 1]
          i += 2
          continue
        }
        out += blank ? (text[i] === '\n' ? '\n' : ' ') : text[i]
        i++
      }
      if (i < n) {
        out += '`'
        i++
      }
      prevChar = '`'
      prevWord = ''
      continue
    }
    if (ch === '/' && isRegexStart()) {
      out += ch
      i++
      let inClass = false
      while (i < n) {
        const c = text[i]
        if (c === '\\' && i + 1 < n) {
          out += c + text[i + 1]
          i += 2
          continue
        }
        if (c === '\n') {
          break
        }
        out += c
        i++
        if (c === '[') {
          inClass = true
        } else if (c === ']') {
          inClass = false
        } else if (c === '/' && !inClass) {
          while (i < n && /[a-z]/i.test(text[i])) {
            out += text[i]
            i++
          }
          break
        }
      }
      prevChar = '/'
      prevWord = ''
      continue
    }
    if (/[A-Za-z_$]/.test(ch)) {
      const start = i
      while (i < n && /[\w$]/.test(text[i])) {
        i++
      }
      const word = text.slice(start, i)
      out += word
      prevChar = 'a'
      prevWord = word
      continue
    }
    out += ch
    if (!/\s/.test(ch)) {
      prevChar = ch
      prevWord = ''
    }
    i++
  }
  return out
}

function extractRequires(source) {
  const text = String(source || '')
  // 字符串内容掩成空白后再匹配，跳过字符串/模板文本里字面量写法（如提示文案里的 require('./x')）；
  // 掩码与原文等长，捕获到的 specifier 位置可从原文取回真实内容。
  const masked = maskComments(text, true)
  const re = /\brequire\s*\(\s*(['"])([^'"]*)\1\s*\)/g
  const out = []
  let m
  while ((m = re.exec(masked))) {
    const openQuote = m.index + m[0].indexOf(m[1])
    out.push({ specifier: text.slice(openQuote + 1, openQuote + 1 + m[2].length), line: lineAt(masked, m.index) })
  }
  return out
}

function extractOpenapiCalls(source) {
  const masked = maskComments(source, true)
  const re = /\bcloud\s*\.\s*openapi\s*\.\s*([A-Za-z_$][\w$]*)\s*\.\s*([A-Za-z_$][\w$]*)\s*\(/g
  const out = []
  let m
  while ((m = re.exec(masked))) {
    out.push({ namespace: m[1], method: m[2], key: `${m[1]}.${m[2]}`, line: lineAt(masked, m.index) })
  }
  return out
}

function hasMainExport(source) {
  const masked = maskComments(source, true)
  if (/\bexports\s*\.\s*main\s*=/.test(masked)) {
    return true
  }
  if (/\bmodule\s*\.\s*exports\s*\.\s*main\s*=/.test(masked)) {
    return true
  }
  if (/\bexports\s*\[\s*(['"])main\1\s*\]\s*=/.test(masked)) {
    return true
  }
  if (/\bmodule\s*\.\s*exports\s*\[\s*(['"])main\1\s*\]\s*=/.test(masked)) {
    return true
  }
  if (/\bmodule\s*\.\s*exports\s*=\s*\{[\s\S]*?\bmain\s*(?::|,|\})/.test(masked)) {
    return true
  }
  return false
}

function checkSyntax(source, filename) {
  try {
    // vm.Script 只解析不执行，能抓出云端 JS 的语法错误
    new vm.Script(String(source || ''), { filename: String(filename || 'cloud.js') })
    return ''
  } catch (err) {
    return err && err.message ? String(err.message) : String(err)
  }
}

function isBuiltinModule(specifier) {
  if (specifier.startsWith('node:')) {
    return true
  }
  return BUILTIN_MODULES.has(specifier)
}

function packageNameOf(specifier) {
  if (specifier.startsWith('@')) {
    const parts = specifier.split('/')
    return parts.slice(0, 2).join('/')
  }
  return specifier.split('/')[0]
}

function resolveLocalRequire(fromFile, specifier, fileSet) {
  const dir = fromFile.includes('/') ? fromFile.slice(0, fromFile.lastIndexOf('/')) : ''
  const joined = dir ? `${dir}/${specifier}` : specifier
  const base = normalizePosix(joined)
  const candidates = [
    base,
    `${base}.js`,
    `${base}.cjs`,
    `${base}.json`,
    `${base}/index.js`,
    `${base}/index.cjs`,
    `${base}/index.json`
  ]
  for (const candidate of candidates) {
    if (fileSet.has(candidate)) {
      return candidate
    }
  }
  return ''
}

function normalizePosix(p) {
  const parts = String(p || '').split('/')
  const out = []
  for (const part of parts) {
    if (!part || part === '.') {
      continue
    }
    if (part === '..') {
      if (out.length) {
        out.pop()
      }
      continue
    }
    out.push(part)
  }
  return out.join('/')
}

function validateConfig(cfg, problems, warnings) {
  if (cfg === null || typeof cfg !== 'object' || Array.isArray(cfg)) {
    problems.push('config.json 顶层必须是对象')
    return { permissions: [] }
  }
  let permissions = []
  const perm = cfg.permissions
  if (perm !== undefined) {
    if (perm === null || typeof perm !== 'object' || Array.isArray(perm)) {
      problems.push('config.json 的 permissions 必须是对象')
    } else if (perm.openapi !== undefined) {
      if (!Array.isArray(perm.openapi)) {
        problems.push('config.json 的 permissions.openapi 必须是数组')
      } else {
        const seen = new Set()
        for (const item of perm.openapi) {
          if (typeof item !== 'string' || !/^[A-Za-z_$][\w$]*\.[A-Za-z_$][\w$]*$/.test(item)) {
            problems.push(`config.json 的 permissions.openapi 条目 ${JSON.stringify(item)} 应为 "命名空间.方法" 形式`)
          } else if (seen.has(item)) {
            warnings.push(`config.json 的 permissions.openapi 重复声明 "${item}"`)
          } else {
            seen.add(item)
          }
        }
        permissions = Array.from(seen)
      }
    }
  }
  if (cfg.triggers !== undefined) {
    if (!Array.isArray(cfg.triggers)) {
      problems.push('config.json 的 triggers 必须是数组')
    } else {
      const names = new Set()
      cfg.triggers.forEach((trigger, idx) => {
        const label = `config.json triggers[${idx}]`
        if (!trigger || typeof trigger !== 'object' || Array.isArray(trigger)) {
          problems.push(`${label} 必须是对象`)
          return
        }
        if (typeof trigger.name !== 'string' || !trigger.name.trim()) {
          problems.push(`${label} 缺少 name`)
        } else if (names.has(trigger.name)) {
          problems.push(`${label} 的 name "${trigger.name}" 重复`)
        } else {
          names.add(trigger.name)
        }
        if (trigger.type !== 'timer') {
          problems.push(`${label} 的 type 应为 timer`)
        }
        if (typeof trigger.config !== 'string' || !trigger.config.trim()) {
          problems.push(`${label} 缺少 config（cron 表达式）`)
        } else if (trigger.config.trim().split(/\s+/).length !== 7) {
          problems.push(`${label} 的 cron "${trigger.config.trim()}" 应为 7 段（秒 分 时 日 月 周 年）`)
        }
      })
    }
  }
  if (cfg.timeout !== undefined && (!Number.isInteger(cfg.timeout) || cfg.timeout <= 0)) {
    problems.push('config.json 的 timeout 应为正整数秒')
  }
  return { permissions }
}

// files: { [相对云函数目录的 posix 路径]: 文件内容字符串 }
function checkCloudFunction(name, files) {
  const problems = []
  const warnings = []
  const stats = { jsFiles: 0, requires: 0, openapiCalls: 0, permissions: 0 }
  const source = {}
  for (const key of Object.keys(files || {})) {
    source[key.replace(/\\/g, '/')] = String(files[key] || '')
  }
  const fileSet = new Set(Object.keys(source))

  let pkg = null
  if (!fileSet.has('package.json')) {
    problems.push('缺少 package.json')
  } else {
    try {
      pkg = JSON.parse(source['package.json'])
    } catch (err) {
      problems.push(`package.json 不是合法 JSON：${err && err.message ? err.message : err}`)
    }
    if (pkg !== null && (typeof pkg !== 'object' || Array.isArray(pkg))) {
      problems.push('package.json 顶层必须是对象')
      pkg = null
    }
  }
  const deps =
    pkg && pkg.dependencies && typeof pkg.dependencies === 'object' && !Array.isArray(pkg.dependencies)
      ? pkg.dependencies
      : {}
  if (pkg) {
    const rawMain = pkg.main
    let mainEntry = 'index.js'
    if (rawMain !== undefined) {
      if (typeof rawMain !== 'string' || !rawMain.trim()) {
        problems.push('package.json 的 main 必须是非空字符串')
      } else {
        mainEntry = rawMain.trim().replace(/^\.\//, '')
      }
    }
    const mainResolved = fileSet.has(mainEntry)
      ? mainEntry
      : fileSet.has(`${mainEntry}.js`)
        ? `${mainEntry}.js`
        : ''
    if (!mainResolved) {
      problems.push(`入口文件 ${mainEntry} 不存在（package.json main / 默认 index.js）`)
    } else if (!hasMainExport(source[mainResolved])) {
      problems.push(`${mainResolved} 未导出 exports.main（云函数入口必须有 exports.main）`)
    }
  }

  let permissions = []
  if (fileSet.has('config.json')) {
    let cfg = null
    let parsed = true
    try {
      cfg = JSON.parse(source['config.json'])
    } catch (err) {
      parsed = false
      problems.push(`config.json 不是合法 JSON：${err && err.message ? err.message : err}`)
    }
    if (parsed) {
      permissions = validateConfig(cfg, problems, warnings).permissions
    }
  } else {
    warnings.push('缺少 config.json（无权限声明与触发器配置）')
  }

  const jsFiles = Object.keys(source)
    .filter(f => f.endsWith('.js') || f.endsWith('.cjs'))
    .sort()
  const usedOpenapi = new Set()
  for (const rel of jsFiles) {
    const text = source[rel]
    stats.jsFiles++
    const syntaxError = checkSyntax(text, rel)
    if (syntaxError) {
      problems.push(`${rel} 语法错误：${syntaxError}`)
      continue
    }
    for (const req of extractRequires(text)) {
      stats.requires++
      const spec = req.specifier
      if (spec.startsWith('./') || spec.startsWith('../')) {
        if (!resolveLocalRequire(rel, spec, fileSet)) {
          problems.push(`${rel} 第 ${req.line} 行 require('${spec}') 对应的本地文件不存在`)
        }
      } else if (spec.startsWith('/')) {
        problems.push(`${rel} 第 ${req.line} 行 require('${spec}') 应使用相对路径（./ 或 ../）`)
      } else if (!isBuiltinModule(spec)) {
        const pkgName = packageNameOf(spec)
        if (!Object.prototype.hasOwnProperty.call(deps, pkgName)) {
          problems.push(
            `${rel} 第 ${req.line} 行 require('${spec}') 的包 "${pkgName}" 未在 package.json dependencies 中声明`
          )
        }
      }
    }
    for (const call of extractOpenapiCalls(text)) {
      stats.openapiCalls++
      usedOpenapi.add(call.key)
      if (!permissions.includes(call.key)) {
        problems.push(
          `${rel} 第 ${call.line} 行调用了 cloud.openapi.${call.key}，但 config.json 的 permissions.openapi 未声明 "${call.key}"`
        )
      }
    }
  }
  stats.permissions = permissions.length
  for (const key of permissions) {
    if (!usedOpenapi.has(key)) {
      warnings.push(`config.json 的 permissions.openapi 声明了 "${key}" 但源码里从未调用（最小权限原则）`)
    }
  }

  return { name, problems, warnings, stats }
}

module.exports = {
  maskComments,
  extractRequires,
  extractOpenapiCalls,
  hasMainExport,
  checkSyntax,
  isBuiltinModule,
  packageNameOf,
  resolveLocalRequire,
  validateConfig,
  checkCloudFunction
}
