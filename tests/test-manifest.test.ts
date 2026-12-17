import { test } from 'node:test'
import assert from 'node:assert/strict'

declare const require: any
declare const __dirname: string

const fs = require('fs')
const path = require('path')
const ROOT = path.resolve(__dirname, '..', '..')
const manifest = require('../../scripts/test-manifest')

const OK_SCRIPT =
  'tsc -p tsconfig.test.json && node --test .test-build/tests/a.test.js .test-build/tests/b.test.js'
const OK_TSCONFIG = { include: ['tests/**/*.ts'] }

function walkTests(dir: string, base: string, out: string[]) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    const rel = base ? base + '/' + entry.name : entry.name
    if (entry.isDirectory()) {
      walkTests(full, rel, out)
    } else if (entry.name.endsWith('.test.ts')) {
      out.push(rel)
    }
  }
  return out
}

test('extractTestScriptEntries 提取编译产物路径并统一斜杠', () => {
  const entries = manifest.extractTestScriptEntries(
    'tsc -p tsconfig.test.json && node --test ".test-build/tests/a.test.js" .test-build\\tests\\b.test.js'
  )
  assert.deepEqual(entries, ['.test-build/tests/a.test.js', '.test-build/tests/b.test.js'])
  assert.deepEqual(manifest.extractTestScriptEntries('node --test'), [])
  assert.deepEqual(manifest.extractTestScriptEntries(null), [])
})

test('globToRegExp 与 include 覆盖判断支持 *、**/ 与目录结尾', () => {
  assert.equal(manifest.globToRegExp('tests/**/*.ts').test('tests/a.test.ts'), true)
  assert.equal(manifest.globToRegExp('tests/**/*.ts').test('tests/e2e/a.test.ts'), true)
  assert.equal(manifest.globToRegExp('tests/**/*.ts').test('tests/a.js'), false)
  assert.equal(manifest.globToRegExp('tests/*.ts').test('tests/e2e/a.test.ts'), false)
  assert.equal(manifest.isCoveredByInclude('tests/a.test.ts', ['tests/**/*.ts']), true)
  assert.equal(manifest.isCoveredByInclude('tests/e2e/a.test.ts', ['tests/'] as any), true)
  assert.equal(manifest.isCoveredByInclude('tests/a.test.ts', ['miniprogram/**/*.ts']), false)
  assert.equal(manifest.isCoveredByInclude('tests/a.test.ts', null as any), false)
})

test('checkTestManifest 对齐时无问题，嵌套测试文件映射保留目录结构', () => {
  const problems = manifest.checkTestManifest({
    testFiles: ['tests/a.test.ts', 'tests/b.test.ts'],
    testScript: OK_SCRIPT,
    tsconfigTest: OK_TSCONFIG
  })
  assert.deepEqual(problems, [])
  assert.equal(
    manifest.sourceToEntry('tests\\e2e\\nested.test.ts'),
    '.test-build/tests/e2e/nested.test.js'
  )
})

test('checkTestManifest 报告漏接的测试文件与找不到源的孤儿条目', () => {
  const problems = manifest.checkTestManifest({
    testFiles: ['tests/a.test.ts', 'tests/c.test.ts'],
    testScript: OK_SCRIPT,
    tsconfigTest: OK_TSCONFIG
  })
  assert.equal(problems.length, 2)
  assert.ok(/tests\/c\.test\.ts 未接入 npm test/.test(problems[0]))
  assert.ok(/b\.test\.js 找不到对应源测试文件 tests\/b\.test\.ts/.test(problems[1]))
})

test('checkTestManifest 报告重复条目与缺少 tsc 编译步骤', () => {
  const problems = manifest.checkTestManifest({
    testFiles: ['tests/a.test.ts'],
    testScript: 'node --test .test-build/tests/a.test.js .test-build/tests/a.test.js',
    tsconfigTest: OK_TSCONFIG
  })
  assert.ok(problems.some((p: string) => /未用 `tsc -p tsconfig\.test\.json`/.test(p)))
  assert.ok(problems.some((p: string) => /重复列出 \.test-build\/tests\/a\.test\.js/.test(p)))
})

test('checkTestManifest 报告 tsconfig.test.json 未覆盖测试文件', () => {
  const problems = manifest.checkTestManifest({
    testFiles: ['tests/a.test.ts'],
    testScript: OK_SCRIPT,
    tsconfigTest: { include: ['miniprogram/utils/format.ts'] }
  })
  assert.ok(
    problems.some((p: string) => /tests\/a\.test\.ts 未被 tsconfig\.test\.json 的 include 覆盖/.test(p))
  )
})

test('真实仓库：tests 下所有 *.test.ts 都接入 npm test 且编排一致', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'))
  const tsconfigTest = JSON.parse(
    fs.readFileSync(path.join(ROOT, 'tsconfig.test.json'), 'utf8')
  )
  const testDir = path.join(ROOT, 'tests')
  const testFiles = walkTests(testDir, 'tests', []).map(file => file)
  assert.ok(testFiles.length > 0)
  const problems = manifest.checkTestManifest({
    testFiles,
    testScript: String((pkg.scripts && pkg.scripts.test) || ''),
    tsconfigTest
  })
  assert.deepEqual(problems, [])
})
