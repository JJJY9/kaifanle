import { test } from 'node:test'
import assert from 'node:assert/strict'

declare const require: any
declare const __dirname: string

const fs = require('fs')
const path = require('path')
const ROOT = path.resolve(__dirname, '..', '..')
const wxApi = require('../../scripts/wx-api')

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      walk(full, out)
    } else {
      out.push(full)
    }
  }
  return out
}

test('maskNonCode 跳过注释与字符串，保留模板字符串 ${} 表达式，行号不变', () => {
  const source = [
    "// wx.fakeInLineComment()",
    "/* wx.fakeInBlock('x')",
    '   wx.fakeOnSecondLine() */',
    "const s = 'wx.fakeInString()'",
    'const t = `wx.fakeInTemplate() ${wx.showToast({})} tail`',
    'const n = "escaped \\" wx.fakeAfterEscape()"',
    'wx.showModal({})'
  ].join('\n')
  const masked = wxApi.maskNonCode(source)
  assert.equal(masked.length, source.length)
  assert.ok(!masked.includes('fakeInLineComment'))
  assert.ok(!masked.includes('fakeInBlock'))
  assert.ok(!masked.includes('fakeOnSecondLine'))
  assert.ok(!masked.includes('fakeInString'))
  assert.ok(!masked.includes('fakeInTemplate'))
  assert.ok(!masked.includes('fakeAfterEscape'))
  assert.ok(masked.includes('wx.showToast'))
  assert.equal(masked.split('\n').length, source.split('\n').length)

  const refs = wxApi.extractWxRefs(source)
  assert.deepEqual(
    refs.map(r => [r.name, r.line, r.called]),
    [
      ['showToast', 5, true],
      ['showModal', 7, true]
    ]
  )
})

test('extractWxRefs 识别调用、命名空间成员与非调用引用并给出行号', () => {
  const source = [
    'if (!wx.cloud) { return }',
    'wx.cloud.init({ env: "x" })',
    'wx.cloud.uploadFile({ filePath: `${wx.env.USER_DATA_PATH}/a.png` })',
    'const mod = wx.getFileSystemManager()',
    'if (wx.getUpdateManager) { wx.showToast({ title: "ok" }) }'
  ].join('\n')
  const refs = wxApi.extractWxRefs(source)
  assert.deepEqual(
    refs.map(r => [r.name, r.member, r.called]),
    [
      ['cloud', null, false],
      ['cloud', 'init', true],
      ['cloud', 'uploadFile', true],
      ['env', 'USER_DATA_PATH', false],
      ['getFileSystemManager', null, true],
      ['getUpdateManager', null, false],
      ['showToast', null, true]
    ]
  )
  assert.equal(refs[4].line, 4)
  assert.equal(refs[5].line, 5)
})

test('已知 wx API 与命名空间成员全部放行', () => {
  const source = `
    wx.showToast({ title: 'hi', icon: 'none' })
    wx.navigateTo({ url: '/pages/home/index' })
    wx.getStorageSync('kfl_x')
    wx.cloud.callFunction({ name: 'api' })
    wx.cloud.database()
    wx.env.USER_DATA_PATH
    const fs = wx.getFileSystemManager()
    if (wx.cloud && wx.env && wx.request) {}
    wx?.showModal({})
  `
  assert.deepEqual(wxApi.checkWxApiRefs(source), [])
})

test('拼错的 API 名、命名空间误用与未知成员均报错并带行号', () => {
  const source = [
    'wx.showTost({ title: "x" })',
    'wx.navigateTO({ url: "/pages/home/index" })',
    'wx.cloud({})',
    'wx.cloud.uploadFiles({})',
    'wx.env.DATA_PATH',
    'wx.getStorageSync.key',
    'if (wx.fakeProbe) {}'
  ].join('\n')
  const problems = wxApi.checkWxApiRefs(source)
  assert.equal(problems.length, 7)
  assert.ok(problems[0].includes('第 1 行') && problems[0].includes('wx.showTost'))
  assert.ok(problems[1].includes('第 2 行') && problems[1].includes('wx.navigateTO'))
  assert.ok(problems[2].includes('第 3 行') && problems[2].includes('命名空间对象'))
  assert.ok(problems[3].includes('第 4 行') && problems[3].includes('wx.cloud.uploadFiles'))
  assert.ok(problems[4].includes('第 5 行') && problems[4].includes('wx.env.DATA_PATH'))
  assert.ok(problems[5].includes('第 6 行') && problems[5].includes('是函数'))
  assert.ok(problems[6].includes('第 7 行') && problems[6].includes('wx.fakeProbe'))
})

test('注释、字符串与模板文本里的假 wx 引用不报错，模板表达式里的错拼仍报错', () => {
  const source = [
    '// wx.notReal()',
    "/* wx.alsoNotReal() */",
    "const doc = 'wx.showTost()'",
    'const msg = `wx.navigateTO()`',
    'const p = `${wx.notRealMember()}x`'
  ].join('\n')
  const problems = wxApi.checkWxApiRefs(source)
  assert.equal(problems.length, 1)
  assert.ok(problems[0].includes('第 5 行') && problems[0].includes('wx.notRealMember'))
})

test('全仓库 miniprogram TS/JS 的 wx.* 引用全部通过白名单校验', () => {
  const files = walk(path.join(ROOT, 'miniprogram')).filter(f =>
    /\.(ts|js)$/.test(f)
  )
  assert.ok(files.length > 0)
  let total = 0
  for (const file of files) {
    const source = fs.readFileSync(file, 'utf8')
    const problems = wxApi.checkWxApiRefs(source)
    assert.deepEqual(problems, [], `${path.relative(ROOT, file)}: ${problems.join('; ')}`)
    total += wxApi.countWxRefs(source)
  }
  assert.ok(total > 100, `expected >100 wx refs, got ${total}`)
  // 探针：向真实源码追加一个拼错的调用必须被检出
  const firstSource = fs.readFileSync(files[0], 'utf8')
  const probed = wxApi.checkWxApiRefs(`${firstSource}\nwx.showTost({})\n`)
  assert.equal(probed.length, 1)
  assert.ok(probed[0].includes('wx.showTost'))
})
