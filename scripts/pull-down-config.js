/**
 * 下拉刷新配置与生命周期处理函数一致性静态校验纯函数
 * （供 scripts/check-project.js 与单测共用）：
 * 微信小程序的下拉刷新要生效需要「配置 + 生命周期」两侧同时就位，缺一侧时
 * 编译和运行时都不报任何错：
 * - 规则 A（有处理函数没开配置）：页面 TS 定义了 onPullDownRefresh，但页面 json
 *   没有 enablePullDownRefresh: true（且未从 app.json window 继承）——下拉手势
 *   永远不会触发该生命周期，刷新逻辑形同虚设；
 * - 规则 B（开了配置没处理函数）：页面 json 打开了 enablePullDownRefresh（含从
 *   app.json window 继承），但 TS 没有 onPullDownRefresh——用户下拉后刷新转圈
 *   没人调用 wx.stopPullDownRefresh 收起，页面看起来卡住。
 * 页面 json 显式配置优先于 app.json window 的继承值。
 * 处理函数识别复用 wxml-dataset.findHandlerBody（支持简写方法 / 属性函数 /
 * 箭头函数 / async），注释与字符串内容已掩码，不会误把 wx.stopPullDownRefresh
 * 或注释里的字样当成处理函数定义。
 */

const lifecycleCleanup = require('./lifecycle-cleanup')
const wxmlDataset = require('./wxml-dataset')

function maskSource(source) {
  return lifecycleCleanup.maskSource(source)
}

// 页面/组件 TS 是否定义了 onPullDownRefresh 处理函数。
function hasPullDownRefreshHandler(source) {
  const masked = maskSource(source)
  const body = wxmlDataset.findHandlerBody(masked, 'onPullDownRefresh')
  return body !== null && body !== undefined
}

// 按页面 json 优先、app.json window 兜底的规则计算指定页面是否开启了下拉刷新。
function isPullDownEnabled(pageConfig, appWindow) {
  const json = pageConfig && typeof pageConfig === 'object' && !Array.isArray(pageConfig)
    ? pageConfig
    : {}
  if (Object.prototype.hasOwnProperty.call(json, 'enablePullDownRefresh')) {
    return json.enablePullDownRefresh === true
  }
  return Boolean(
    appWindow &&
      typeof appWindow === 'object' &&
      appWindow.enablePullDownRefresh === true
  )
}

/**
 * 校验所有已注册页面的下拉刷新配置与处理函数是否配套。
 * options:
 * - pages: app.json pages 数组（页面路由，如 pages/home/index）
 * - pageSources: { [page]: TS 源码字符串 }（缺失/空串按无处理函数处理）
 * - pageConfigs: { [page]: 页面 json 解析对象 }（缺失按未配置处理）
 * - appWindow: app.json 的 window 对象
 * 返回问题描述数组（空数组表示全部通过）。
 */
function checkPullDownConfig(options) {
  const opts = options || {}
  const pages = Array.isArray(opts.pages) ? opts.pages : []
  const pageSources = opts.pageSources || {}
  const pageConfigs = opts.pageConfigs || {}
  const appWindow = opts.appWindow || {}
  const problems = []
  for (const page of pages) {
    if (typeof page !== 'string' || !page) {
      continue
    }
    const source = typeof pageSources[page] === 'string' ? pageSources[page] : ''
    const hasHandler = hasPullDownRefreshHandler(source)
    const enabled = isPullDownEnabled(pageConfigs[page], appWindow)
    if (hasHandler && !enabled) {
      problems.push(
        `${page}: 定义了 onPullDownRefresh 但未开启下拉刷新（页面 json 需 enablePullDownRefresh: true），下拉手势永远不会触发该生命周期`
      )
    }
    if (enabled && !hasHandler) {
      problems.push(
        `${page}: 开启了 enablePullDownRefresh 但 TS 未定义 onPullDownRefresh，下拉后刷新转圈无人收起（需调用 wx.stopPullDownRefresh）`
      )
    }
  }
  return problems
}

// 统计参与校验的已注册页面数（字符串路由去重）。
function countCheckedPages(pages) {
  const list = Array.isArray(pages) ? pages : []
  const seen = new Set()
  for (const page of list) {
    if (typeof page === 'string' && page) {
      seen.add(page)
    }
  }
  return seen.size
}

module.exports = {
  hasPullDownRefreshHandler,
  isPullDownEnabled,
  checkPullDownConfig,
  countCheckedPages
}
