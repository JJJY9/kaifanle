import { test } from 'node:test'
import assert from 'node:assert/strict'

declare const require: any
declare const __dirname: string

const fs = require('fs')
const path = require('path')
const ROOT = path.resolve(__dirname, '..', '..')
const navRefs = require('../../scripts/nav-refs')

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

test('extractNavCalls 只取顶层 url 字面量，跳过注释、变量与回调里的嵌套跳转', () => {
  const source = `
    // wx.navigateTo({ url: '/pages/home/index' })
    /* wx.switchTab({ url: '/pages/cart/index' }) */
    wx.navigateTo({ url: '/pages/cart/index?from=1' })
    wx.navigateTo({ url, fail: () => wx.redirectTo({ url: '/pages/orders/index' }) })
    wx.navigateTo({ url: '/pages/recipe/index?id=' + id })
    wx.navigateTo({ url: \`/pages/recipe/index?id=\${id}\` })
    wx.switchTab({ url: '/pages/orders/index' })
  `
  assert.deepEqual(navRefs.extractNavCalls(source), [
    { method: 'navigateTo', url: '/pages/cart/index?from=1', hasQuery: true },
    { method: 'redirectTo', url: '/pages/orders/index', hasQuery: false },
    { method: 'navigateTo', url: '/pages/recipe/index?id=', hasQuery: true },
    {
      method: 'navigateTo',
      url: '/pages/recipe/index?id=${id}',
      hasQuery: true
    },
    { method: 'switchTab', url: '/pages/orders/index', hasQuery: false }
  ])
})

test('checkNavCalls 拦截 navigateTo/redirectTo 指向 tabBar 页', () => {
  const tabs = ['pages/home/index', 'pages/orders/index', 'pages/profile/index']
  assert.deepEqual(
    navRefs.checkNavCalls(
      `wx.navigateTo({ url: '/pages/recipe/index' })`,
      tabs
    ),
    []
  )
  const nav = navRefs.checkNavCalls(
    `wx.navigateTo({
      url: '/pages/orders/index',
      fail: () => wx.redirectTo({ url: '/pages/login/index' })
    })`,
    tabs
  )
  assert.equal(nav.length, 1)
  assert.ok(nav[0].indexOf('navigateTo') > -1)
  assert.ok(nav[0].indexOf('/pages/orders/index') > -1)
  const redirect = navRefs.checkNavCalls(
    `wx.redirectTo({ url: '/pages/recipe/index?a=1' })`,
    tabs
  )
  assert.equal(redirect.length, 0)
  const redirectTab = navRefs.checkNavCalls(
    `wx.redirectTo({ url: '/pages/profile/index' })`,
    tabs
  )
  assert.equal(redirectTab.length, 1)
  assert.ok(redirectTab[0].indexOf('redirectTo') > -1)
  // reLaunch 可以去 tabBar 页，不报错
  assert.deepEqual(
    navRefs.checkNavCalls(`wx.reLaunch({ url: '/pages/home/index' })`, tabs),
    []
  )
})

test('checkNavCalls 要求 switchTab 指向 tabBar 页且 url 不带 query', () => {
  const tabs = ['/pages/home/index', '/pages/orders/index']
  assert.deepEqual(
    navRefs.checkNavCalls(`wx.switchTab({ url: '/pages/home/index' })`, tabs),
    []
  )
  const notTab = navRefs.checkNavCalls(
    `wx.switchTab({ url: '/pages/cart/index' })`,
    tabs
  )
  assert.equal(notTab.length, 1)
  assert.ok(notTab[0].indexOf('/pages/cart/index') > -1)
  const withQuery = navRefs.checkNavCalls(
    `wx.switchTab({ url: '/pages/orders/index?tab=done' })`,
    tabs
  )
  assert.equal(withQuery.length, 1)
  assert.ok(withQuery[0].indexOf('不能带参数') > -1)
  // 动态路由无法判断是否 tab 页，但带 query 仍报错
  const dynamic = navRefs.checkNavCalls(
    `wx.switchTab({ url: \`/pages/\${name}/index\` })`,
    tabs
  )
  assert.deepEqual(dynamic, [])
})

test('仓库内全部 TS 源码的导航调用与 app.json tabBar 校验通过', () => {
  const appJson = JSON.parse(
    fs.readFileSync(path.join(ROOT, 'miniprogram', 'app.json'), 'utf8')
  )
  const tabs = ((appJson.tabBar && appJson.tabBar.list) || []).map(
    (item: { pagePath: string }) => item.pagePath
  )
  assert.ok(tabs.length >= 2, 'tabBar 配置缺失')
  const files = walk(path.join(ROOT, 'miniprogram')).filter(
    (file: string) => file.endsWith('.ts')
  )
  let navTotal = 0
  files.forEach((file: string) => {
    const source = fs.readFileSync(file, 'utf8')
    navTotal += navRefs.extractNavCalls(source).length
    const problems = navRefs.checkNavCalls(source, tabs)
    assert.deepEqual(
      problems,
      [],
      `${path.relative(ROOT, file)}: ${problems.join('; ')}`
    )
  })
  assert.ok(navTotal >= 50, `静态可解析的导航调用数量异常: ${navTotal}`)
})

test('extractNavCalls 收录 navTo 字面量并按 navigateTo 规则校验 tabBar 页', () => {
  const source = `
    navTo('/pages/cart/index?from=1')
    navTo(\`/pages/recipe/index?id=\${id}\`)
    navTo(url)
    // navTo('/pages/home/index')
    this.navTo('/pages/orders/index')
  `
  assert.deepEqual(navRefs.extractNavCalls(source), [
    { method: 'navigateTo', url: '/pages/cart/index?from=1', hasQuery: true },
    {
      method: 'navigateTo',
      url: '/pages/recipe/index?id=${id}',
      hasQuery: true
    }
  ])
  const tabs = ['pages/home/index', 'pages/orders/index']
  assert.deepEqual(navRefs.checkNavCalls(`navTo('/pages/cart/index')`, tabs), [])
  const tab = navRefs.checkNavCalls(`navTo('/pages/orders/index')`, tabs)
  assert.equal(tab.length, 1)
  assert.ok(tab[0].indexOf('/pages/orders/index') > -1)
  // 变量 url 静态不可解析，跳过
  assert.deepEqual(navRefs.checkNavCalls(`navTo(url)`, tabs), [])
})

test('checkNavigateToFallback 要求 fail 回调里用 redirectTo 兜底', () => {
  // 没有 fail 报错
  const missing = navRefs.checkNavigateToFallback(
    `wx.navigateTo({ url: '/pages/cart/index' })`
  )
  assert.equal(missing.length, 1)
  assert.ok(missing[0].indexOf('第 1 行') > -1)
  assert.ok(missing[0].indexOf('没有 fail 回调') > -1)
  // fail 里没有 redirectTo 报错
  const noRedirect = navRefs.checkNavigateToFallback(
    `wx.navigateTo({ url, fail: () => { this._flag = false } })`
  )
  assert.equal(noRedirect.length, 1)
  assert.ok(noRedirect[0].indexOf('没有用 wx.redirectTo 兜底') > -1)
  // 注释或字符串里的 redirectTo 不算
  const fake = navRefs.checkNavigateToFallback(
    `wx.navigateTo({ url, fail: () => { /* wx.redirectTo({ url }) */ } })`
  )
  assert.equal(fake.length, 1)
  // 动态 fail 引用看不到兜底，按缺失报错
  const dynamicFail = navRefs.checkNavigateToFallback(
    `wx.navigateTo({ url, fail: this.onFail })`
  )
  assert.equal(dynamicFail.length, 1)
  // 带 redirectTo 兜底通过
  assert.deepEqual(
    navRefs.checkNavigateToFallback(
      `wx.navigateTo({
        url,
        fail: () => {
          wx.redirectTo({
            url,
            fail: () => {
              wx.showToast({ title: '页面打开失败', icon: 'none' })
            }
          })
        }
      })`
    ),
    []
  )
  // 回调式嵌套跳转与外层互不干扰：外层 fail 的 redirectTo 不能顶替内层
  const nested = navRefs.checkNavigateToFallback(
    `wx.navigateTo({
      url,
      fail: () => wx.redirectTo({ url })
    })
    wx.navigateTo({ url: '/pages/cart/index' })`
  )
  assert.equal(nested.length, 1)
  // 非对象字面量参数（wx.navigateTo(opts)）跳过
  assert.deepEqual(navRefs.checkNavigateToFallback(`wx.navigateTo(opts)`), [])
})

test('仓库内全部 TS 的 wx.navigateTo 都带页面栈满兜底', () => {
  const files = walk(path.join(ROOT, 'miniprogram')).filter(
    (file: string) => file.endsWith('.ts') && !file.endsWith('.d.ts')
  )
  let total = 0
  files.forEach((file: string) => {
    const source = fs.readFileSync(file, 'utf8')
    total += navRefs.countNavigateToCalls(source)
    const problems = navRefs.checkNavigateToFallback(source)
    assert.deepEqual(
      problems,
      [],
      `${path.relative(ROOT, file)}: ${problems.join('; ')}`
    )
  })
  // 目前仅 utils/nav.ts 的 navTo 与 pages/recipe 的 onEdit 直接写 wx.navigateTo
  assert.ok(total >= 2, `wx.navigateTo 调用数量异常: ${total}`)
})

test('checkNavigateBackFallback 要求 wx.navigateBack 带 fail 回调', () => {
  // 裸调用报错
  const missing = navRefs.checkNavigateBackFallback(
    `wx.navigateBack({ delta: 1 })`
  )
  assert.equal(missing.length, 1)
  assert.ok(missing[0].indexOf('第 1 行') > -1)
  assert.ok(missing[0].indexOf('没有 fail 回调') > -1)
  // 动态 fail 引用静态看不到兜底，按缺失报错
  const dynamicFail = navRefs.checkNavigateBackFallback(
    `wx.navigateBack({ delta: 1, fail: this.onFail })`
  )
  assert.equal(dynamicFail.length, 1)
  // 多行对象也能定位行号
  const multi = navRefs.checkNavigateBackFallback(
    `const a = 1\nwx.navigateBack({\n  delta: 1\n})`
  )
  assert.equal(multi.length, 1)
  assert.ok(multi[0].indexOf('第 2 行') > -1)
  // 注释或字符串里的调用不算
  assert.deepEqual(
    navRefs.checkNavigateBackFallback(
      `// wx.navigateBack({ delta: 1 })\nconst s = 'wx.navigateBack({ delta: 1 })'`
    ),
    []
  )
  // 带 fail 回调通过（无论 fail 里是 switchTab 还是别的恢复逻辑）
  assert.deepEqual(
    navRefs.checkNavigateBackFallback(
      `wx.navigateBack({
        delta: 1,
        fail: () => {
          wx.switchTab({ url: '/pages/home/index' })
        }
      })`
    ),
    []
  )
  // 非对象字面量参数跳过
  assert.deepEqual(navRefs.checkNavigateBackFallback(`wx.navigateBack(opts)`), [])
})

test('仓库内全部 TS 的 wx.navigateBack 都带无上一页兜底', () => {
  const files = walk(path.join(ROOT, 'miniprogram')).filter(
    (file: string) => file.endsWith('.ts') && !file.endsWith('.d.ts')
  )
  let total = 0
  files.forEach((file: string) => {
    const source = fs.readFileSync(file, 'utf8')
    total += navRefs.countNavigateBackCalls(source)
    const problems = navRefs.checkNavigateBackFallback(source)
    assert.deepEqual(
      problems,
      [],
      `${path.relative(ROOT, file)}: ${problems.join('; ')}`
    )
  })
  // 目前仅 utils/nav.ts 的 navBack 与 pages/recipe 的删除提示用 fail 兜底
  assert.ok(total >= 2, `wx.navigateBack 调用数量异常: ${total}`)
})

test('extractNavCalls 收录 navRedirect 字面量并按 redirectTo 规则校验 tabBar 页', () => {
  const source = `
    navRedirect('/pages/recipe/index?id=1')
    navRedirect(url)
    // navRedirect('/pages/home/index')
    this.navRedirect('/pages/orders/index')
  `
  assert.deepEqual(navRefs.extractNavCalls(source), [
    { method: 'redirectTo', url: '/pages/recipe/index?id=1', hasQuery: true }
  ])
  const tabs = ['pages/home/index', 'pages/orders/index']
  const tab = navRefs.checkNavCalls(`navRedirect('/pages/orders/index')`, tabs)
  assert.equal(tab.length, 1)
  assert.ok(tab[0].indexOf('redirectTo') > -1)
  assert.deepEqual(
    navRefs.checkNavCalls(`navRedirect('/pages/recipe/index')`, tabs),
    []
  )
})

test('checkNavigateToFallback 接受 fail 里调用 navRedirect 作为兜底', () => {
  assert.deepEqual(
    navRefs.checkNavigateToFallback(
      `wx.navigateTo({ url, fail: () => navRedirect(url) })`
    ),
    []
  )
  // 仅名字里带 navRedirect 的方法调用（this.navRedirect）不算兜底
  const method = navRefs.checkNavigateToFallback(
    `wx.navigateTo({ url, fail: () => this.navRedirect(url) })`
  )
  assert.equal(method.length, 1)
})

test('checkRedirectToFallback 要求 wx.redirectTo 带内联 fail 且回调体有兜底动作', () => {
  // 裸调用报错
  const missing = navRefs.checkRedirectToFallback(
    `wx.redirectTo({ url: '/pages/order-detail/index?id=1' })`
  )
  assert.equal(missing.length, 1)
  assert.ok(missing[0].indexOf('第 1 行') > -1)
  assert.ok(missing[0].indexOf('没有内联 fail 回调') > -1)
  // 动态 fail 引用静态看不到兜底，按缺失报错
  const dynamicFail = navRefs.checkRedirectToFallback(
    `wx.redirectTo({ url, fail: this.onFail })`
  )
  assert.equal(dynamicFail.length, 1)
  // fail 回调为空或只有赋值不算兜底
  const emptyFail = navRefs.checkRedirectToFallback(
    `wx.redirectTo({ url, fail: () => {} })`
  )
  assert.equal(emptyFail.length, 1)
  assert.ok(emptyFail[0].indexOf('没有兜底动作') > -1)
  const flagFail = navRefs.checkRedirectToFallback(
    `wx.redirectTo({ url, fail: () => { this._flag = false } })`
  )
  assert.equal(flagFail.length, 1)
  // 注释/字符串里的兜底动作不算
  const fake = navRefs.checkRedirectToFallback(
    `wx.redirectTo({ url, fail: () => { /* wx.reLaunch({ url }) */ } })`
  )
  assert.equal(fake.length, 1)
  // 多行对象也能定位行号
  const multi = navRefs.checkRedirectToFallback(
    `const a = 1\nwx.redirectTo({\n  url\n})`
  )
  assert.equal(multi.length, 1)
  assert.ok(multi[0].indexOf('第 2 行') > -1)
  // 内联 fail 带 reLaunch / switchTab / showToast 兜底通过
  assert.deepEqual(
    navRefs.checkRedirectToFallback(
      `wx.redirectTo({
        url,
        fail: () => {
          wx.reLaunch({
            url,
            fail: () => {
              wx.showToast({ title: '页面打开失败', icon: 'none' })
            }
          })
        }
      })`
    ),
    []
  )
  assert.deepEqual(
    navRefs.checkRedirectToFallback(
      `wx.redirectTo({ url, fail: () => wx.switchTab({ url: '/pages/home/index' }) })`
    ),
    []
  )
  // 非对象字面量参数（wx.redirectTo(opts)）跳过
  assert.deepEqual(navRefs.checkRedirectToFallback(`wx.redirectTo(opts)`), [])
})

test('仓库内全部 TS 的 wx.redirectTo 都带失败兜底', () => {
  const files = walk(path.join(ROOT, 'miniprogram')).filter(
    (file: string) => file.endsWith('.ts') && !file.endsWith('.d.ts')
  )
  let total = 0
  files.forEach((file: string) => {
    const source = fs.readFileSync(file, 'utf8')
    total += navRefs.countRedirectToCalls(source)
    const problems = navRefs.checkRedirectToFallback(source)
    assert.deepEqual(
      problems,
      [],
      `${path.relative(ROOT, file)}: ${problems.join('; ')}`
    )
  })
  // 直接 wx.redirectTo 只在 utils/nav.ts 的 navRedirect 里出现，其余走封装
  assert.ok(total >= 1, `wx.redirectTo 调用数量异常: ${total}`)
})
