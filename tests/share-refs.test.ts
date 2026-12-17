import { test } from 'node:test'
import assert from 'node:assert/strict'

declare const require: any
declare const __dirname: string

const fs = require('fs')
const path = require('path')
const ROOT = path.resolve(__dirname, '..', '..')
const MINI = path.join(ROOT, 'miniprogram')
const shareRefs = require('../../scripts/share-refs')
const componentRefs = require('../../scripts/component-refs')

const PAGES = ['pages/home/index', 'pages/recipe/index', 'pages/blank/index', 'pages/own/index']
const READERS = {
  '/pages/home/index': [],
  '/pages/recipe/index': ['id', 'date'],
  '/pages/blank/index': []
}

function check(source: string, wxml = '', extra: any = {}) {
  return shareRefs.checkSharePage({
    pageKey: 'pages/own/index',
    source,
    wxml,
    pages: PAGES,
    readers: READERS,
    fileExists: (rel: string) => rel === '/assets/share-cover.png',
    ...extra
  })
}

test('findMethodBodies 只认方法定义，不被调用点干扰', () => {
  const src = `
    Page({
      copy() {
        this.onShareAppMessage()
      },
      onShareAppMessage() {
        return { title: 'x', path: '/pages/home/index' }
      },
      onShareTimeline: function () {
        return { title: 'y', query: 'id=1' }
      }
    })
  `
  const bodies = shareRefs.findMethodBodies(src, require('../../scripts/ui-dialog-limits').maskSource(src), 'onShareAppMessage')
  assert.equal(bodies.length, 1)
  const timeline = shareRefs.findMethodBodies(src, require('../../scripts/ui-dialog-limits').maskSource(src), 'onShareTimeline')
  assert.equal(timeline.length, 1)
})

test('onShareAppMessage path：已注册页面通过，未注册/缺前导斜杠/动态页名报错', () => {
  assert.deepEqual(check(`Page({ onShareAppMessage() { return { title: 't', path: '/pages/home/index' } } })`), [])

  const bad = check(`
    Page({
      onShareAppMessage() {
        return {
          title: 't',
          path: '/pages/not-exist/index'
        }
      }
    })
  `)
  assert.equal(bad.length, 1)
  assert.ok(bad[0].includes('第 6 行'))
  assert.ok(bad[0].includes('指向未注册页面'))
  assert.ok(bad[0].includes('/pages/not-exist/index'))

  const relative = check(`Page({ onShareAppMessage() { return { path: 'pages/home/index' } } })`)
  assert.equal(relative.length, 1)
  assert.ok(relative[0].includes('必须以 / 开头'))

  // 页名带插值无法静态确定，整条跳过不误报
  const dynamic = check('Page({ onShareAppMessage() { return { path: `/pages/${name}/index` } } })')
  assert.deepEqual(dynamic, [])
})

test('onShareAppMessage path 的 query 参数必须被目标页 onLoad 读取', () => {
  const ok = check(`Page({ onShareAppMessage() { return { path: '/pages/recipe/index?id=1' } } })`)
  assert.deepEqual(ok, [])

  const okTemplate = check('Page({ onShareAppMessage() { return { path: `/pages/recipe/index?id=${this.dishId}&date=2026-12-17` } } })')
  assert.deepEqual(okTemplate, [])

  const bad = check(`Page({ onShareAppMessage() { return { path: '/pages/recipe/index?id=1&dte=2' } } })`)
  assert.equal(bad.length, 1)
  assert.ok(bad[0].includes('"dte"'))
  assert.ok(bad[0].includes('/pages/recipe/index'))

  const blank = check(`Page({ onShareAppMessage() { return { path: '/pages/blank/index?id=1' } } })`)
  assert.equal(blank.length, 1)
  assert.ok(blank[0].includes('onLoad'))

  // 整段 query 是插值（键名无法静态确定）时跳过
  const dynamicQuery = check('Page({ onShareAppMessage() { return { path: `/pages/recipe/index?${this.qs}` } } })')
  assert.deepEqual(dynamicQuery, [])
})

test('三目分支与同文件唯一 const 解析，重复 const 跳过', () => {
  const branch = check(`
    Page({
      onShareAppMessage() {
        return this.ready
          ? { path: '/pages/recipe/index?id=1' }
          : { path: '/pages/nowhere/index' }
      }
    })
  `)
  assert.equal(branch.length, 1)
  assert.ok(branch[0].includes('/pages/nowhere/index'))

  const withConst = check(`
    const SHARE_PATH = '/pages/recipe/index?id=1' as const
    Page({
      onShareAppMessage() {
        return { path: SHARE_PATH }
      }
    })
  `)
  assert.deepEqual(withConst, [])

  const badConst = check(`
    const SHARE_PATH = '/pages/missing/index'
    Page({
      onShareAppMessage() {
        return { path: SHARE_PATH }
      }
    })
  `)
  assert.equal(badConst.length, 1)
  assert.ok(badConst[0].includes('/pages/missing/index'))

  // 同名 const 出现两份时无法确定绑定哪一份，跳过
  const shadowed = check(`
    const SHARE_PATH = '/pages/missing/index'
    function a() { const SHARE_PATH = '/pages/home/index'; return SHARE_PATH }
    Page({
      onShareAppMessage() {
        return { path: SHARE_PATH }
      }
    })
  `)
  assert.deepEqual(shadowed, [])
})

test('onShareTimeline 的 query 参数按本页 onLoad 校验', () => {
  const ok = check(
    'Page({ onShareTimeline() { return { title: \'t\', query: \'id=1\' } } })',
    '',
    { readers: { '/pages/own/index': ['id'] } }
  )
  assert.deepEqual(ok, [])

  const bad = check(
    `Page({ onShareTimeline() { return { title: 't', query: 'id=1&bogus=2' } } })`,
    '',
    { readers: { '/pages/own/index': ['id'] } }
  )
  assert.equal(bad.length, 1)
  assert.ok(bad[0].includes('onShareTimeline'))
  assert.ok(bad[0].includes('"bogus"'))

  // 三目分支：动态分支解析出 key，空分支不报
  const ternary = check(
    `Page({ onShareTimeline() { return { title: 't', query: this.id ? \`id=\${this.id}\` : '' } } })`,
    '',
    { readers: { '/pages/own/index': ['id'] } }
  )
  assert.deepEqual(ternary, [])

  const noQuery = check(`Page({ onShareTimeline() { return { title: 't' } } })`)
  assert.deepEqual(noQuery, [])
})

test('imageUrl：静态本地路径文件必须存在，网络地址与动态值跳过', () => {
  const ok = check(`Page({ onShareAppMessage() { return { path: '/pages/home/index', imageUrl: '/assets/share-cover.png' } } })`)
  assert.deepEqual(ok, [])

  const missing = check(`Page({ onShareAppMessage() { return { imageUrl: '/assets/none.png' } } })`)
  assert.equal(missing.length, 1)
  assert.ok(missing[0].includes('imageUrl'))
  assert.ok(missing[0].includes('/assets/none.png'))

  const remote = check(`Page({ onShareTimeline() { return { imageUrl: 'https://example.com/a.png' } } })`)
  assert.deepEqual(remote, [])

  const dynamic = check('Page({ onShareAppMessage() { return { imageUrl: this.cover } } })')
  assert.deepEqual(dynamic, [])
})

test('open-type="share" 按钮的页面必须定义 onShareAppMessage', () => {
  const wxml = `<view>
    <!-- <button open-type="share">注释里的不算</button> -->
    <button class="a">普通</button>
    <button
      class="foot-btn share"
      open-type="share"
    >分享</button>
  </view>`
  const missing = check(`Page({ data: {} })`, wxml)
  assert.equal(missing.length, 1)
  assert.ok(missing[0].startsWith('WXML 第 '))
  assert.ok(missing[0].includes('open-type="share"'))

  const ok = check(`Page({ onShareAppMessage() { return { title: 't' } } })`, wxml)
  assert.deepEqual(ok, [])

  // 注释里的 open-type 不算；动态属性不判断
  assert.deepEqual(check(`Page({})`, '<!-- <button open-type="share"></button> -->'), [])
  assert.deepEqual(check(`Page({})`, '<button open-type="{{type}}"></button>'), [])
  assert.equal(shareRefs.findShareButtons('<button open-type="share"></button>').length, 1)
})

test('parseQueryKeys 容错', () => {
  assert.deepEqual(shareRefs.parseQueryKeys(''), [])
  assert.deepEqual(shareRefs.parseQueryKeys('?id=1&date=2'), ['id', 'date'])
  assert.deepEqual(shareRefs.parseQueryKeys('id=${x}&flag'), ['id', 'flag'])
  assert.deepEqual(shareRefs.parseQueryKeys('${whole}'), [])
  assert.deepEqual(shareRefs.parseQueryKeys('a-b=1&2x=3'), [])
})

test('全仓库集成：所有页面的分享配置一致', () => {
  const appJson = JSON.parse(fs.readFileSync(path.join(MINI, 'app.json'), 'utf8'))
  const pageKeys = (appJson.pages || []).map((p: string) => String(p).replace(/^\/+/, ''))
  const readers: Record<string, string[]> = {}
  for (const page of pageKeys) {
    const tsFile = path.join(MINI, page + '.ts')
    if (fs.existsSync(tsFile)) {
      readers['/' + page] = componentRefs.extractPageReadParams(
        fs.readFileSync(tsFile, 'utf8')
      )
    }
  }
  let handlers = 0
  let buttons = 0
  for (const page of pageKeys) {
    const tsFile = path.join(MINI, page + '.ts')
    const wxmlFile = path.join(MINI, page + '.wxml')
    const source = fs.existsSync(tsFile) ? fs.readFileSync(tsFile, 'utf8') : ''
    const wxml = fs.existsSync(wxmlFile) ? fs.readFileSync(wxmlFile, 'utf8') : ''
    handlers += shareRefs.countShareHandlers(source)
    buttons += shareRefs.findShareButtons(wxml).length
    assert.deepEqual(
      shareRefs.checkSharePage({
        pageKey: page,
        source,
        wxml,
        pages: pageKeys,
        readers,
        fileExists: (rel: string) => fs.existsSync(path.join(MINI, rel))
      }),
      [],
      page
    )
  }
  assert.ok(handlers >= 15, `期望扫描到分享回调定义，实际 ${handlers}`)
  assert.ok(buttons >= 3, `期望扫描到 open-type="share" 按钮，实际 ${buttons}`)
})
