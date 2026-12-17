import { test } from 'node:test'
import assert from 'node:assert/strict'

declare const require: any
declare const __dirname: string

const fs = require('fs')
const path = require('path')
const ROOT = path.resolve(__dirname, '..', '..')
const cloudManifest = require('../../scripts/cloud-manifest')

function baseFiles(overrides: Record<string, string> = {}): Record<string, string> {
  return {
    'package.json': JSON.stringify({
      name: 'demo-fn',
      main: 'index.js',
      dependencies: { 'wx-server-sdk': '^4.0.2' }
    }),
    'config.json': JSON.stringify({
      permissions: { openapi: ['subscribeMessage.send', 'security.msgSecCheck'] },
      triggers: [{ name: 'daily', type: 'timer', config: '0 0 4 * * * *' }],
      timeout: 20
    }),
    'index.js': [
      "const cloud = require('wx-server-sdk')",
      "const seed = require('./seed')",
      'cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })',
      'async function send() {',
      '  await cloud.openapi.subscribeMessage.send({})',
      '  await cloud.openapi.security.msgSecCheck({})',
      '}',
      'exports.main = async (event) => send(seed)',
      ''
    ].join('\n'),
    'seed.js': 'module.exports = { ok: true }\n',
    ...overrides
  }
}

test('checkCloudFunction 正常云函数通过并统计 require / openapi 数量', () => {
  const result = cloudManifest.checkCloudFunction('demo', baseFiles())
  assert.deepEqual(result.problems, [])
  assert.deepEqual(result.warnings, [])
  assert.equal(result.stats.jsFiles, 2)
  assert.equal(result.stats.requires, 2)
  assert.equal(result.stats.openapiCalls, 2)
  assert.equal(result.stats.permissions, 2)
})

test('extractRequires / extractOpenapiCalls 忽略注释与字符串里的假调用，识别内置与子路径包', () => {
  const source = `
    // require('./missing')
    /* cloud.openapi.security.msgSecCheck({}) */
    const tip = "require('./fake')"
    const fs = require('fs')
    const path = require('node:path')
    const sdk = require('wx-server-sdk')
    const sub = require('@scope/pkg/sub')
    const local = require('./lib/util')
    await cloud.openapi.security.msgSecCheck({})
  `
  const specs = cloudManifest.extractRequires(source).map((r: any) => r.specifier)
  assert.deepEqual(specs, ['fs', 'node:path', 'wx-server-sdk', '@scope/pkg/sub', './lib/util'])
  assert.equal(cloudManifest.isBuiltinModule('fs'), true)
  assert.equal(cloudManifest.isBuiltinModule('node:path'), true)
  assert.equal(cloudManifest.isBuiltinModule('wx-server-sdk'), false)
  assert.equal(cloudManifest.packageNameOf('@scope/pkg/sub'), '@scope/pkg')
  assert.equal(cloudManifest.packageNameOf('wx-server-sdk/lib/x'), 'wx-server-sdk')
  const calls = cloudManifest.extractOpenapiCalls(source)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].key, 'security.msgSecCheck')
})

test('checkCloudFunction 检出缺失的本地 require 与未声明的依赖', () => {
  const result = cloudManifest.checkCloudFunction(
    'demo',
    baseFiles({
      'index.js': [
        "const cloud = require('wx-server-sdk')",
        "const seed = require('./seed')",
        "const missing = require('./no-such-file')",
        "const dayjs = require('dayjs')",
        "const scoped = require('@scope/missing/sub')",
        'exports.main = async () => seed'
      ].join('\n'),
      'lib/a.js': "const b = require('./b')\nconst up = require('../seed')\nmodule.exports = [b, up]\n",
      'lib/b.js': 'module.exports = 1\n'
    })
  )
  assert.ok(result.problems.some((p: string) => p.includes("require('./no-such-file')") && p.includes('本地文件不存在')))
  assert.ok(result.problems.some((p: string) => p.includes('dayjs') && p.includes('dependencies')))
  assert.ok(result.problems.some((p: string) => p.includes('@scope/missing') && p.includes('dependencies')))
  assert.equal(result.problems.length, 3)
})

test('checkCloudFunction 检出 openapi 调用缺少权限声明与声明未用', () => {
  const result = cloudManifest.checkCloudFunction(
    'demo',
    baseFiles({
      'config.json': JSON.stringify({
        permissions: { openapi: ['security.msgSecCheck', 'security.imgSecCheck'] }
      }),
      'index.js': [
        "const cloud = require('wx-server-sdk')",
        'exports.main = async () => {',
        '  await cloud.openapi.subscribeMessage.send({})',
        '  await cloud.openapi.security.msgSecCheck({})',
        '}'
      ].join('\n')
    })
  )
  assert.ok(
    result.problems.some(
      (p: string) => p.includes('cloud.openapi.subscribeMessage.send') && p.includes('未声明')
    )
  )
  assert.ok(result.warnings.some((w: string) => w.includes('security.imgSecCheck') && w.includes('从未调用')))
  assert.equal(result.problems.length, 1)
})

test('checkCloudFunction 检出入口文件与 exports.main 缺失及语法错误', () => {
  const noExport = cloudManifest.checkCloudFunction(
    'demo',
    baseFiles({ 'index.js': "const cloud = require('wx-server-sdk')\nmodule.exports = {}\n" })
  )
  assert.ok(noExport.problems.some((p: string) => p.includes('exports.main')))

  const noMain = cloudManifest.checkCloudFunction(
    'demo',
    baseFiles({
      'package.json': JSON.stringify({ main: 'server.js', dependencies: { 'wx-server-sdk': '^4.0.2' } })
    })
  )
  assert.ok(noMain.problems.some((p: string) => p.includes('server.js') && p.includes('不存在')))

  const badSyntax = cloudManifest.checkCloudFunction(
    'demo',
    baseFiles({ 'seed.js': 'module.exports = {\n' })
  )
  assert.ok(badSyntax.problems.some((p: string) => p.includes('seed.js') && p.includes('语法错误')))

  const moduleExportsForm = cloudManifest.checkCloudFunction(
    'demo',
    baseFiles({ 'index.js': "const cloud = require('wx-server-sdk')\nmodule.exports = { main: async () => 1 }\n" })
  )
  assert.deepEqual(moduleExportsForm.problems, [])
})

test('checkCloudFunction 校验 triggers / timeout / permissions 结构', () => {
  const badConfig = cloudManifest.checkCloudFunction(
    'demo',
    baseFiles({
      'config.json': JSON.stringify({
        permissions: { openapi: ['security.msgSecCheck', 'security.msgSecCheck', 'bad', 42] },
        triggers: [
          { name: 't1', type: 'timer', config: '0 0 4 * * *' },
          { name: 't1', type: 'http', config: '0 0 4 * * * *' },
          { type: 'timer', config: '' }
        ],
        timeout: 0
      }),
      'index.js': [
        "const cloud = require('wx-server-sdk')",
        'exports.main = async () => cloud.openapi.security.msgSecCheck({})'
      ].join('\n')
    })
  )
  assert.ok(badConfig.problems.some((p: string) => p.includes('"bad"') && p.includes('命名空间.方法')))
  assert.ok(badConfig.problems.some((p: string) => p.includes('42')))
  assert.ok(badConfig.problems.some((p: string) => p.includes('应为 7 段')))
  assert.ok(badConfig.problems.some((p: string) => p.includes('name "t1" 重复')))
  assert.ok(badConfig.problems.some((p: string) => p.includes('type 应为 timer')))
  assert.ok(badConfig.problems.some((p: string) => p.includes('缺少 name')))
  assert.ok(badConfig.problems.some((p: string) => p.includes('缺少 config')))
  assert.ok(badConfig.problems.some((p: string) => p.includes('timeout')))
  assert.ok(badConfig.warnings.some((w: string) => w.includes('重复声明')))

  const badJson = cloudManifest.checkCloudFunction(
    'demo',
    baseFiles({ 'config.json': '{ not json' })
  )
  assert.ok(badJson.problems.some((p: string) => p.includes('config.json 不是合法 JSON')))

  const noPkg = cloudManifest.checkCloudFunction('demo', { 'index.js': 'exports.main = async () => 1' })
  assert.ok(noPkg.problems.some((p: string) => p.includes('缺少 package.json')))
})

test('全仓库集成：所有云函数清单与配置一致，并检出探针改动', () => {
  const cloudRoot = path.join(ROOT, 'cloudfunctions')
  const fnDirs = fs
    .readdirSync(cloudRoot, { withFileTypes: true })
    .filter((d: any) => d.isDirectory() && d.name !== 'node_modules')
  assert.ok(fnDirs.length >= 1, '应至少有一个云函数目录')
  let requireCount = 0
  let openapiCount = 0
  for (const dir of fnDirs) {
    const fnDir = path.join(cloudRoot, dir.name)
    const files: Record<string, string> = {}
    const walk = (cur: string) => {
      for (const item of fs.readdirSync(cur, { withFileTypes: true })) {
        if (item.name === 'node_modules') {
          continue
        }
        const full = path.join(cur, item.name)
        if (item.isDirectory()) {
          walk(full)
          continue
        }
        if (!/\.(js|cjs|json)$/.test(item.name)) {
          continue
        }
        const rel = path.relative(fnDir, full).replace(/\\/g, '/')
        files[rel] = fs.readFileSync(full, 'utf8')
      }
    }
    walk(fnDir)
    const result = cloudManifest.checkCloudFunction(dir.name, files)
    assert.deepEqual(result.problems, [], `cloudfunctions/${dir.name}`)
    assert.deepEqual(result.warnings, [], `cloudfunctions/${dir.name}`)
    requireCount += result.stats.requires
    openapiCount += result.stats.openapiCalls
  }
  assert.ok(requireCount >= 4, `require 计数 ${requireCount}`)
  assert.ok(openapiCount >= 3, `openapi 调用计数 ${openapiCount}`)

  // 探针：删掉 subscribeMessage.send 权限声明应被检出
  const apiDir = path.join(cloudRoot, 'api')
  const files: Record<string, string> = {}
  for (const name of fs.readdirSync(apiDir)) {
    if (/\.(js|json)$/.test(name)) {
      files[name] = fs.readFileSync(path.join(apiDir, name), 'utf8')
    }
  }
  const cfg = JSON.parse(files['config.json'])
  cfg.permissions.openapi = cfg.permissions.openapi.filter((p: string) => p !== 'subscribeMessage.send')
  files['config.json'] = JSON.stringify(cfg)
  const probe = cloudManifest.checkCloudFunction('api', files)
  assert.ok(
    probe.problems.some(
      (p: string) => p.includes('cloud.openapi.subscribeMessage.send') && p.includes('未声明')
    )
  )
})
