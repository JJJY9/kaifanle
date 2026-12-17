/**
 * 小程序 JSON 配置（app.json / 页面 json / 组件 json / sitemap.json）的静态校验纯函数
 * （供 scripts/check-project.js 与单测共用）：
 * - 配置键必须在已知白名单内：拼错的键（如 enablePullDownrefresh、
 *   navigationBarTitletext）会被小程序静默忽略，下拉刷新/标题等配置直接失效且
 *   运行时不报任何错；
 * - 常见枚举与布尔/颜色取值按微信文档校验（如 navigationStyle 只有 default/custom、
 *   backgroundColor 必须是 #RRGGBB、enablePullDownRefresh 必须是布尔值）。
 * 白名单刻意保留宽松：只收录确定合法的键，宁可漏报未知新键也不误报已有配置。
 */

const HEX_COLOR = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/

const WINDOW_KEYS = [
  'navigationBarTitleText',
  'navigationBarBackgroundColor',
  'navigationBarTextStyle',
  'backgroundColor',
  'backgroundTextStyle',
  'backgroundColorTop',
  'backgroundColorBottom',
  'enablePullDownRefresh',
  'onReachBottomDistance',
  'pageOrientation',
  'navigationStyle',
  'restartStrategy',
  'initialRenderingCache',
  'visualEffectInBackground',
  'handleWebviewPreload',
  'enableOverScroll',
  'enableFlex',
  'scrollView',
  'scrollViewSize',
  'rendererOptions'
]

const PAGE_KEYS = WINDOW_KEYS.concat([
  'usingComponents',
  'disableScroll',
  'enableShareAppMessage',
  'enableShareTimeline',
  'independent',
  'componentFramework',
  'renderer',
  'animationType',
  'animationDuration',
  'allowsBounceVertical',
  'routeType',
  'singlePage',
  'autoGC',
  'navigationBarForceEnable',
  'mergeVirtualHostAttributes'
])

const APP_KEYS = [
  'pages',
  'window',
  'tabBar',
  'usingComponents',
  'style',
  'sitemapLocation',
  'lazyCodeLoading',
  'entryPagePath',
  'networkTimeout',
  'permission',
  'requiredPrivateInfos',
  'subpackages',
  'subPackages',
  'preloadRule',
  'plugins',
  'workers',
  'darkmode',
  'themeLocation',
  'resizable',
  'renderer',
  'rendererOptions',
  'componentFramework',
  'requiredBackgroundModes',
  'functionalPages',
  'debug',
  'packOptions',
  'appLaunchWithSubpackage',
  'embeddedAppIdList',
  'halfPage',
  'supportedMaterials',
  'openDataContext',
  'navigateToMiniProgramAppIdList',
  'useExtendedLib',
  'usePrivacyCheck',
  '__usePrivacyCheck__',
  'convertRpxToVw',
  'globalClass',
  'mergeVirtualHostAttributes',
  'miniApp'
]

const TABBAR_KEYS = [
  'custom',
  'color',
  'selectedColor',
  'backgroundColor',
  'borderStyle',
  'list',
  'position'
]

const TABBAR_ITEM_KEYS = ['pagePath', 'text', 'iconPath', 'selectedIconPath']

const COMPONENT_KEYS = [
  'component',
  'usingComponents',
  'styleIsolation',
  'componentGenerics',
  'componentPlaceholder',
  'componentFramework',
  'renderer',
  'options',
  'virtualHost'
]

const SITEMAP_KEYS = ['desc', 'rules']
const SITEMAP_RULE_KEYS = ['action', 'page', 'params', 'matching']

const ENUM_RULES = {
  navigationStyle: ['default', 'custom'],
  navigationBarTextStyle: ['black', 'white'],
  backgroundTextStyle: ['dark', 'light'],
  pageOrientation: ['auto', 'portrait', 'landscape'],
  restartStrategy: ['homePage', 'homePageAndLatestPage'],
  handleWebviewPreload: ['static', 'lazy', 'auto'],
  initialRenderingCache: ['static', 'dynamic']
}

const COLOR_KEYS = [
  'navigationBarBackgroundColor',
  'backgroundColor',
  'backgroundColorTop',
  'backgroundColorBottom'
]

const BOOLEAN_KEYS = [
  'enablePullDownRefresh',
  'disableScroll',
  'enableShareAppMessage',
  'enableShareTimeline',
  'independent',
  'allowsBounceVertical',
  'singlePage',
  'autoGC',
  'enableOverScroll',
  'enableFlex',
  'navigationBarForceEnable',
  'visualEffectInBackground',
  'mergeVirtualHostAttributes'
]

function isPlainObject(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function checkUnknownKeys(obj, allowed, at, problems) {
  const allowedSet = new Set(allowed)
  for (const key of Object.keys(obj)) {
    if (!allowedSet.has(key)) {
      problems.push(`${at} 存在未知配置键（拼错会被小程序静默忽略）: ${key}`)
    }
  }
}

function checkColor(value, at, problems) {
  if (typeof value !== 'string' || !HEX_COLOR.test(value)) {
    problems.push(`${at} 必须是 #RRGGBB 十六进制颜色: ${String(value)}`)
  }
}

function checkUsingComponents(value, at, problems) {
  if (!isPlainObject(value)) {
    problems.push(`${at} 必须是对象`)
    return
  }
  for (const name of Object.keys(value)) {
    if (typeof value[name] !== 'string' || !value[name]) {
      problems.push(`${at}.${name} 必须是非空路径字符串`)
    }
  }
}

function checkWindowFields(json, allowedKeys, at, problems) {
  checkUnknownKeys(json, allowedKeys, at, problems)
  for (const key of Object.keys(ENUM_RULES)) {
    if (key in json && ENUM_RULES[key].indexOf(json[key]) === -1) {
      problems.push(
        `${at}.${key} 取值非法: ${String(json[key])}（可选 ${ENUM_RULES[key].join('/')}）`
      )
    }
  }
  for (const key of COLOR_KEYS) {
    if (key in json) {
      checkColor(json[key], `${at}.${key}`, problems)
    }
  }
  for (const key of BOOLEAN_KEYS) {
    if (key in json && typeof json[key] !== 'boolean') {
      problems.push(`${at}.${key} 必须是布尔值`)
    }
  }
  if ('navigationBarTitleText' in json && typeof json.navigationBarTitleText !== 'string') {
    problems.push(`${at}.navigationBarTitleText 必须是字符串`)
  }
  if (
    'onReachBottomDistance' in json &&
    !(typeof json.onReachBottomDistance === 'number' && isFinite(json.onReachBottomDistance))
  ) {
    problems.push(`${at}.onReachBottomDistance 必须是数字`)
  }
}

function checkPageConfig(json, label) {
  const problems = []
  const at = label || '页面配置'
  if (!isPlainObject(json)) {
    problems.push(`${at} 必须是 JSON 对象`)
    return problems
  }
  checkWindowFields(json, PAGE_KEYS, at, problems)
  if ('usingComponents' in json) {
    checkUsingComponents(json.usingComponents, `${at}.usingComponents`, problems)
  }
  if ('animationDuration' in json && typeof json.animationDuration !== 'number') {
    problems.push(`${at}.animationDuration 必须是数字`)
  }
  return problems
}

function checkTabBarConfig(tabBar, problems) {
  const at = 'app.json tabBar'
  if (!isPlainObject(tabBar)) {
    problems.push(`${at} 必须是对象`)
    return
  }
  checkUnknownKeys(tabBar, TABBAR_KEYS, at, problems)
  for (const key of ['color', 'selectedColor', 'backgroundColor']) {
    if (key in tabBar) {
      checkColor(tabBar[key], `${at}.${key}`, problems)
    }
  }
  if ('borderStyle' in tabBar && ['black', 'white'].indexOf(tabBar.borderStyle) === -1) {
    problems.push(`${at}.borderStyle 取值非法: ${String(tabBar.borderStyle)}（可选 black/white）`)
  }
  if ('position' in tabBar && ['bottom', 'top'].indexOf(tabBar.position) === -1) {
    problems.push(`${at}.position 取值非法: ${String(tabBar.position)}（可选 bottom/top）`)
  }
  if ('custom' in tabBar && typeof tabBar.custom !== 'boolean') {
    problems.push(`${at}.custom 必须是布尔值`)
  }
  if (Array.isArray(tabBar.list)) {
    tabBar.list.forEach((item, index) => {
      const itemAt = `${at}.list[${index}]`
      if (!isPlainObject(item)) {
        problems.push(`${itemAt} 配置不合法`)
        return
      }
      checkUnknownKeys(item, TABBAR_ITEM_KEYS, itemAt, problems)
      for (const key of ['pagePath', 'text']) {
        if (key in item && typeof item[key] !== 'string') {
          problems.push(`${itemAt}.${key} 必须是字符串`)
        }
      }
      for (const key of ['iconPath', 'selectedIconPath']) {
        if (key in item && typeof item[key] !== 'string') {
          problems.push(`${itemAt}.${key} 必须是字符串`)
        }
      }
    })
  }
}

function checkAppConfig(json) {
  const problems = []
  const at = 'app.json'
  if (!isPlainObject(json)) {
    problems.push(`${at} 必须是 JSON 对象`)
    return problems
  }
  checkUnknownKeys(json, APP_KEYS, at, problems)
  if ('style' in json && ['v1', 'v2'].indexOf(json.style) === -1) {
    problems.push(`${at}.style 取值非法: ${String(json.style)}（可选 v1/v2）`)
  }
  if ('lazyCodeLoading' in json && json.lazyCodeLoading !== 'requiredComponents') {
    problems.push(
      `${at}.lazyCodeLoading 取值非法: ${String(json.lazyCodeLoading)}（仅支持 requiredComponents）`
    )
  }
  if ('sitemapLocation' in json && (typeof json.sitemapLocation !== 'string' || !json.sitemapLocation)) {
    problems.push(`${at}.sitemapLocation 必须是非空字符串`)
  }
  if ('window' in json) {
    if (!isPlainObject(json.window)) {
      problems.push(`${at}.window 必须是对象`)
    } else {
      checkWindowFields(json.window, WINDOW_KEYS, `${at}.window`, problems)
    }
  }
  if ('tabBar' in json) {
    checkTabBarConfig(json.tabBar, problems)
  }
  if ('usingComponents' in json) {
    checkUsingComponents(json.usingComponents, `${at}.usingComponents`, problems)
  }
  if ('pages' in json) {
    if (!Array.isArray(json.pages) || !json.pages.length) {
      problems.push(`${at}.pages 必须是非空数组`)
    } else if (json.pages.some(page => typeof page !== 'string' || !page)) {
      problems.push(`${at}.pages 存在非字符串条目`)
    }
  }
  return problems
}

function checkComponentConfig(json, label) {
  const problems = []
  const at = label || '组件配置'
  if (!isPlainObject(json)) {
    problems.push(`${at} 必须是 JSON 对象`)
    return problems
  }
  checkUnknownKeys(json, COMPONENT_KEYS, at, problems)
  if ('component' in json && typeof json.component !== 'boolean') {
    problems.push(`${at}.component 必须是布尔值`)
  }
  if (
    'styleIsolation' in json &&
    ['isolated', 'apply-shared', 'shared'].indexOf(json.styleIsolation) === -1
  ) {
    problems.push(
      `${at}.styleIsolation 取值非法: ${String(json.styleIsolation)}（可选 isolated/apply-shared/shared）`
    )
  }
  if ('usingComponents' in json) {
    checkUsingComponents(json.usingComponents, `${at}.usingComponents`, problems)
  }
  return problems
}

function checkSitemapConfig(json) {
  const problems = []
  const at = 'sitemap.json'
  if (!isPlainObject(json)) {
    problems.push(`${at} 必须是 JSON 对象`)
    return problems
  }
  checkUnknownKeys(json, SITEMAP_KEYS, at, problems)
  if (!Array.isArray(json.rules)) {
    problems.push(`${at}.rules 必须是数组`)
    return problems
  }
  json.rules.forEach((rule, index) => {
    const ruleAt = `${at}.rules[${index}]`
    if (!isPlainObject(rule)) {
      problems.push(`${ruleAt} 配置不合法`)
      return
    }
    checkUnknownKeys(rule, SITEMAP_RULE_KEYS, ruleAt, problems)
    if (
      'matching' in rule &&
      ['exact', 'inclusive', 'exclusive', 'partial'].indexOf(rule.matching) === -1
    ) {
      problems.push(
        `${ruleAt}.matching 取值非法: ${String(rule.matching)}（可选 exact/inclusive/exclusive/partial）`
      )
    }
    if (
      'params' in rule &&
      (!Array.isArray(rule.params) ||
        rule.params.some(p => typeof p !== 'string' || !p))
    ) {
      problems.push(`${ruleAt}.params 必须是非空字符串数组`)
    }
  })
  return problems
}

module.exports = {
  APP_KEYS,
  PAGE_KEYS,
  WINDOW_KEYS,
  TABBAR_KEYS,
  TABBAR_ITEM_KEYS,
  COMPONENT_KEYS,
  SITEMAP_KEYS,
  SITEMAP_RULE_KEYS,
  checkAppConfig,
  checkPageConfig,
  checkComponentConfig,
  checkSitemapConfig
}
