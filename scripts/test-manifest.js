/**
 * 测试清单与运行入口一致性校验纯函数（供 scripts/check-project.js 与单测共用）：
 * 仓库每轮迭代都会新增 tests/*.test.ts 并手工把它加进 package.json 的 test 脚本
 * （node --test .test-build/tests/xxx.test.js）。漏加或写错时 npm test / CI 不会报错，
 * 新测试只是默默不跑，回归形同虚设。校验四件事：
 * - package.json scripts.test 必须先 `tsc -p tsconfig.test.json` 编译出 .test-build；
 * - tests 目录下每个 *.test.ts 都必须在 test 脚本里有对应的
 *   .test-build/tests/...test.js 条目（tsc rootDir "."、outDir ".test-build"，结构原样保留）；
 * - test 脚本里的 .test-build/tests/...test.js 条目必须能找到源测试文件，且不重复；
 * - tsconfig.test.json 的 include 必须覆盖 tests/**\/*.ts（否则测试不会被编译进产物）。
 */

// 从 test 脚本字符串里提取 node 要跑的编译产物路径（.test-build/...js）。
function extractTestScriptEntries(testScript) {
  const source = String(testScript || '')
  const found = []
  const re = /['"]?([^\s'"]*\.test-build[\\/][^\s'"]+\.js)['"]?/g
  let match
  while ((match = re.exec(source)) !== null) {
    found.push(match[1].replace(/\\/g, '/'))
  }
  return found
}

// 源测试文件（tests/foo.test.ts）→ 期望的编译产物条目路径。
function sourceToEntry(sourceRel) {
  return '.test-build/' + String(sourceRel).replace(/\\/g, '/').replace(/\.ts$/, '.js')
}

// 极简 glob → 正则：支持 * （不跨 /）、**/ 与 **。用于判断 include 是否覆盖测试文件。
function globToRegExp(pattern) {
  const text = String(pattern || '').replace(/\\/g, '/')
  let out = ''
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (c === '*') {
      if (text[i + 1] === '*') {
        if (text[i + 2] === '/') {
          out += '(?:.*/)?'
          i += 2
        } else {
          out += '.*'
          i += 1
        }
      } else {
        out += '[^/]*'
      }
      continue
    }
    if ('\\^$.|+()[]{}?'.indexOf(c) > -1) {
      out += '\\' + c
    } else {
      out += c
    }
  }
  return new RegExp('^' + out + '$')
}

function isCoveredByInclude(sourceRel, include) {
  const rel = String(sourceRel).replace(/\\/g, '/')
  const list = Array.isArray(include) ? include : []
  for (const pattern of list) {
    if (typeof pattern !== 'string' || !pattern.trim()) {
      continue
    }
    const clean = pattern.trim().replace(/\\/g, '/').replace(/\/+$/, '')
    if (clean.indexOf('*') === -1) {
      if (rel === clean || rel.indexOf(clean + '/') === 0) {
        return true
      }
      continue
    }
    if (globToRegExp(clean).test(rel)) {
      return true
    }
  }
  return false
}

// testFiles: 相对仓库根的源测试文件路径数组，如 ['tests/format.test.ts']。
// 返回问题列表（空数组为通过）。
function checkTestManifest(opts) {
  const options = opts && typeof opts === 'object' ? opts : {}
  const testFiles = Array.isArray(options.testFiles) ? options.testFiles : []
  const testScript = typeof options.testScript === 'string' ? options.testScript : ''
  const tsconfigTest =
    options.tsconfigTest && typeof options.tsconfigTest === 'object'
      ? options.tsconfigTest
      : {}
  const problems = []

  if (!/\btsc\b[^&|;]*\s-p\s+tsconfig\.test\.json\b/.test(testScript)) {
    problems.push(
      'package.json 的 test 脚本未用 `tsc -p tsconfig.test.json` 编译测试，.test-build 可能缺失或过期'
    )
  }

  const entries = extractTestScriptEntries(testScript)
  const entrySet = {}
  entries.forEach(entry => {
    if (entrySet[entry]) {
      problems.push(`package.json 的 test 脚本重复列出 ${entry}`)
      return
    }
    entrySet[entry] = true
  })

  const expected = {}
  testFiles.forEach(file => {
    const rel = String(file).replace(/\\/g, '/')
    const entry = sourceToEntry(rel)
    expected[entry] = rel
    if (!entrySet[entry]) {
      problems.push(`${rel} 未接入 npm test（缺少条目 ${entry}）`)
    }
    if (!isCoveredByInclude(rel, tsconfigTest.include)) {
      problems.push(`${rel} 未被 tsconfig.test.json 的 include 覆盖，不会被编译`)
    }
  })

  entries.forEach(entry => {
    const rel = entry.replace(/^\.test-build\//, '').replace(/\.js$/, '.ts')
    const isTestEntry = entry.indexOf('.test-build/tests/') === 0
    if (isTestEntry && !expected[entry]) {
      problems.push(`package.json 的 test 脚本条目 ${entry} 找不到对应源测试文件 ${rel}`)
    }
  })

  return problems
}

module.exports = {
  extractTestScriptEntries,
  sourceToEntry,
  globToRegExp,
  isCoveredByInclude,
  checkTestManifest
}
