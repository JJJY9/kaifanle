import { test } from 'node:test'
import assert from 'node:assert/strict'

declare const require: any
declare const __dirname: string

const fs = require('fs')
const path = require('path')
const ROOT = path.resolve(__dirname, '..', '..')
const cloudAuth = require('../../scripts/cloud-auth')

const SAMPLE = `
async function requireAdmin(openid) {
  const ok = await isAdminOpenid(openid)
  if (!ok) {
    throw new Error('仅管理员可用')
  }
}

async function isAdminOpenid(openid) {
  return openid === 'boss'
}

async function guardHelper(openid) {
  await requireAdmin(openid)
}

async function publicAction(payload) {
  return payload.id
}

async function userAction(payload, openid) {
  return { id: payload.id, owner: openid }
}

async function adminDirect(payload, openid) {
  await requireAdmin(openid)
  return payload
}

async function adminViaHelper(payload, openid) {
  await guardHelper(openid)
  return payload
}

async function ungatedAdmin(payload, openid) {
  return { payload, openid }
}

async function route(action, payload, openid) {
  switch (action) {
    case 'publicAction':
      return publicAction(payload)
    case 'userAction':
      return userAction(payload, openid)
    case 'adminDirect':
      return adminDirect(payload, openid)
    case 'adminViaHelper':
      return adminViaHelper(payload, openid)
    default:
      throw new Error('未知操作: ' + action)
  }
}
`

const SAMPLE_ROLES = {
  publicAction: 'public',
  userAction: 'user',
  adminDirect: 'admin',
  adminViaHelper: 'admin'
}

test('maskSource 把注释与字符串内容换成等长空白，保留引号与行号', () => {
  const src = [
    "// case 'fake': return fake()",
    "/* async function fake() {} */",
    "const s = 'requireAdmin(x)'",
    'const t = `userAction(${openid})`',
    'requireAdmin(openid)'
  ].join('\n')
  const masked = cloudAuth.maskSource(src)
  assert.equal(masked.length, src.length)
  assert.equal(masked.split('\n').length, src.split('\n').length)
  assert.ok(!masked.includes('fake'))
  assert.ok(!masked.includes('requireAdmin(x)'))
  assert.ok(!masked.includes('userAction'))
  assert.ok(masked.includes('requireAdmin(openid)'))
  assert.ok(masked.includes("'"))
})

test('extractRouteCases 解析每个 case 的动作名、处理函数、实参与行号', () => {
  const parsed = cloudAuth.extractRouteCases(SAMPLE)
  assert.ok(parsed)
  assert.equal(parsed.hasDefaultThrow, true)
  assert.deepEqual(
    parsed.cases.map((c: any) => [c.action, c.handler, c.args]),
    [
      ['publicAction', 'publicAction', ['payload']],
      ['userAction', 'userAction', ['payload', 'openid']],
      ['adminDirect', 'adminDirect', ['payload', 'openid']],
      ['adminViaHelper', 'adminViaHelper', ['payload', 'openid']]
    ]
  )
  const userLine = SAMPLE.split('\n').findIndex(l => l.includes("case 'userAction'")) + 1
  assert.equal(parsed.cases[1].line, userLine)
})

test('transitivelyCalls 沿同文件辅助函数追踪，属性调用不算', () => {
  const masked = cloudAuth.maskSource(SAMPLE)
  const fnMap = cloudAuth.extractFunctions(SAMPLE, masked)
  assert.equal(cloudAuth.transitivelyCalls(fnMap, 'adminViaHelper', 'requireAdmin'), true)
  assert.equal(cloudAuth.transitivelyCalls(fnMap, 'userAction', 'requireAdmin'), false)

  const fake = `function a(openid) {
  db.requireAdmin(openid)
  return openid
}
function requireAdmin(openid) { return openid }
`
  const fakeMap = cloudAuth.extractFunctions(fake)
  assert.equal(cloudAuth.transitivelyCalls(fakeMap, 'a', 'requireAdmin'), false)
})

test('合法路由样本通过权限闸门检查', () => {
  assert.deepEqual(cloudAuth.checkCloudAuth(SAMPLE, SAMPLE_ROLES), [])
})

test('管理员动作未调用 requireAdmin 报错，经辅助函数间接调用放行', () => {
  const noGuard = SAMPLE.replace(
    'async function adminDirect(payload, openid) {\n  await requireAdmin(openid)',
    'async function adminDirect(payload, openid) {\n  await Promise.resolve(openid)'
  )
  const problems = cloudAuth.checkCloudAuth(noGuard, SAMPLE_ROLES)
  assert.equal(problems.length, 1)
  assert.ok(problems[0].includes('adminDirect') && problems[0].includes('requireAdmin'))

  // 辅助函数里的 requireAdmin 被删掉后，经辅助函数校验的动作也要报错
  const brokenHelper = SAMPLE.replace('  await requireAdmin(openid)\n}\n\nasync function publicAction', '  await Promise.resolve(openid)\n}\n\nasync function publicAction')
  const problems2 = cloudAuth.checkCloudAuth(brokenHelper, SAMPLE_ROLES)
  assert.equal(problems2.length, 1)
  assert.ok(problems2[0].includes('adminViaHelper'))
})

test('用户动作未使用 openid 或未接收 openid 报错；公开动作传 openid 报错', () => {
  const userNoUse = SAMPLE.replace(
    'return { id: payload.id, owner: openid }',
    'return { id: payload.id }'
  )
  const p1 = cloudAuth.checkCloudAuth(userNoUse, SAMPLE_ROLES)
  assert.ok(p1.some((p: string) => p.includes('userAction') && p.includes('未使用 openid')))

  const publicWithOpenid = SAMPLE
    .replace('async function publicAction(payload) {', 'async function publicAction(payload, openid) {')
    .replace('return publicAction(payload)', 'return publicAction(payload, openid)')
  const p2 = cloudAuth.checkCloudAuth(publicWithOpenid, SAMPLE_ROLES)
  assert.ok(p2.some((p: string) => p.includes('publicAction') && p.includes('不应向处理函数传入 openid')))

  const roles = Object.assign({}, SAMPLE_ROLES, { publicAction: 'user' })
  const p3 = cloudAuth.checkCloudAuth(SAMPLE, roles)
  assert.ok(p3.some((p: string) => p.includes('publicAction') && p.includes('未接收 openid')))
})

test('登记表与路由不一致、分类不符、非法分类都报错', () => {
  const unregistered = SAMPLE.replace(
    "    case 'adminViaHelper':\n      return adminViaHelper(payload, openid)",
    "    case 'adminViaHelper':\n      return adminViaHelper(payload, openid)\n    case 'sneakyAction':\n      return ungatedAdmin(payload, openid)"
  )
  const p1 = cloudAuth.checkCloudAuth(unregistered, SAMPLE_ROLES)
  assert.ok(p1.some((p: string) => p.includes('sneakyAction') && p.includes('未登记权限分类')))

  const stale = Object.assign({}, SAMPLE_ROLES, { ghostAction: 'admin' })
  const p2 = cloudAuth.checkCloudAuth(SAMPLE, stale)
  assert.ok(p2.some((p: string) => p.includes('ghostAction') && p.includes('路由中不存在')))

  const wrongRole = Object.assign({}, SAMPLE_ROLES, { adminDirect: 'user' })
  const p3 = cloudAuth.checkCloudAuth(SAMPLE, wrongRole)
  assert.ok(p3.some((p: string) => p.includes('adminDirect') && p.includes('分类不符')))

  const badRole = Object.assign({}, SAMPLE_ROLES, { publicAction: 'guest' })
  const p4 = cloudAuth.checkCloudAuth(SAMPLE, badRole)
  assert.ok(p4.some((p: string) => p.includes('不合法')))
})

test('路由漏传 openid、处理函数缺失、requireAdmin 假实现、缺 default 抛错都报错', () => {
  const noPass = SAMPLE.replace('return userAction(payload, openid)', 'return userAction(payload)')
  const p1 = cloudAuth.checkCloudAuth(noPass, SAMPLE_ROLES)
  assert.ok(p1.some((p: string) => p.includes('userAction') && p.includes('路由未传入')))

  const missingFn = SAMPLE.replace('return adminDirect(payload, openid)', 'return adminMissing(payload, openid)')
  const p2 = cloudAuth.checkCloudAuth(missingFn, SAMPLE_ROLES)
  assert.ok(p2.some((p: string) => p.includes('adminMissing') && p.includes('不存在')))

  const fakeRequire = SAMPLE.replace('const ok = await isAdminOpenid(openid)', 'const ok = Boolean(openid)')
  const p3 = cloudAuth.checkCloudAuth(fakeRequire, SAMPLE_ROLES)
  assert.ok(p3.some((p: string) => p.includes('requireAdmin') && p.includes('isAdminOpenid')))

  const noDefault = SAMPLE.replace("    default:\n      throw new Error('未知操作: ' + action)", '    default:\n      return null')
  const p4 = cloudAuth.checkCloudAuth(noDefault, SAMPLE_ROLES)
  assert.ok(p4.some((p: string) => p.includes('default')))
})

test('全仓库云函数 api/index.js 路由权限闸门 0 问题，注入未加闸门的动作探针即报错', () => {
  const file = path.join(ROOT, 'cloudfunctions', 'api', 'index.js')
  const source = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n')
  const problems = cloudAuth.checkCloudAuth(source)
  assert.deepEqual(problems, [], problems.join('; '))

  const analysis = cloudAuth.analyzeCloudSource(source)
  assert.equal(analysis.actions.length, 68)
  assert.equal(Object.keys(cloudAuth.ACTION_ROLES).length, 68)
  const counts: Record<string, number> = { admin: 0, user: 0, public: 0 }
  for (const item of analysis.actions) {
    counts[cloudAuth.ACTION_ROLES[item.action]] += 1
  }
  assert.ok(counts.admin > 0 && counts.user > 0 && counts.public > 0)

  // 探针：把一个管理员动作的 requireAdmin 调用替换成空操作，必须被检出
  const probed = source.replace(
    'async function toggleDishStatus(payload, openid) {\n  await requireAdmin(openid)',
    'async function toggleDishStatus(payload, openid) {\n  await Promise.resolve(openid)'
  )
  assert.notEqual(probed, source)
  const probedProblems = cloudAuth.checkCloudAuth(probed)
  assert.ok(
    probedProblems.some(
      (p: string) => p.includes('toggleDishStatus') && p.includes('requireAdmin')
    )
  )
})
