/**
 * 微信 API 调用参数名白名单静态一致性校验纯函数
 * （供 scripts/check-project.js 与单测共用）：
 * 微信小程序的 wx.xxx({ ... }) 选项对象对拼错的键名是静默忽略的——比如把
 * wx.showToast 的 `title` 写成 `titles`、wx.navigateTo 的 `url` 写成 `uri`，
 * 调用照常执行但什么也不发生，编译（typings 里 wx 是 any）和运行时都不报错。
 * 这里校验：
 * - `wx.<api>({ ... })` / `wx.cloud.<api>({ ... })` 对象字面量的顶层键名必须是
 *   该接口已知的参数名或通用回调 success / fail / complete；
 * - `wx.showToast` 的 `icon` 静态取值须为 success / error / loading / none。
 * 只校验对象字面量直接作为第一个实参的调用：实参为变量、展开属性（...x）、
 * 计算属性名跳过；未收录的接口整体跳过，宁漏不误报。
 * 解析复用 scripts/ui-dialog-limits.js 的词法掩码与对象字面量解析。
 */

const {
  maskSource,
  extractConstInitializers,
  parseStringLiteral,
  lineAt,
  parseObjectProps
} = require('./ui-dialog-limits')

const COMMON_CALLBACK_KEYS = ['success', 'fail', 'complete']

const TOAST_ICON_VALUES = ['success', 'error', 'loading', 'none']

// 各接口允许的选项键（不含通用的 success / fail / complete）。
const API_PARAM_KEYS = {
  // 交互反馈
  showToast: ['title', 'icon', 'image', 'duration', 'mask'],
  hideToast: [],
  showLoading: ['title', 'mask'],
  hideLoading: ['noConflict'],
  showModal: [
    'title', 'content', 'showCancel', 'cancelText', 'cancelColor',
    'confirmText', 'confirmColor', 'editable', 'placeholderText'
  ],
  showActionSheet: ['alertText', 'itemList', 'itemColor'],
  // 路由与跳转
  navigateTo: ['url', 'events', 'routeType'],
  redirectTo: ['url'],
  switchTab: ['url'],
  reLaunch: ['url'],
  navigateBack: ['delta'],
  // 剪贴板
  setClipboardData: ['data'],
  getClipboardData: [],
  // 图片 / 媒体
  previewImage: ['urls', 'current', 'showmenu', 'referrerPolicy'],
  chooseMedia: ['count', 'mediaType', 'sourceType', 'maxDuration', 'sizeType', 'camera'],
  chooseImage: ['count', 'sizeType', 'sourceType'],
  getImageInfo: ['src'],
  compressImage: ['src', 'quality', 'compressedWidth', 'compressedHeight'],
  saveImageToPhotosAlbum: ['filePath'],
  canvasToTempFilePath: [
    'canvasId', 'canvas', 'x', 'y', 'width', 'height', 'destWidth',
    'destHeight', 'fileType', 'quality', 'filePath'
  ],
  // 订阅消息
  requestSubscribeMessage: ['tmplIds'],
  // 导航栏 / 窗口 / tabBar
  setNavigationBarTitle: ['title'],
  showShareMenu: ['menus', 'withShareTicket', 'showShareItems'],
  hideShareMenu: [],
  setKeepScreenOn: ['keepScreenOn'],
  showTabBar: ['animation'],
  hideTabBar: ['animation'],
  setTabBarBadge: ['index', 'text'],
  removeTabBarBadge: ['index'],
  setTabBarItem: ['index', 'text', 'iconPath', 'selectedIconPath'],
  setTabBarStyle: ['color', 'selectedColor', 'backgroundColor', 'borderStyle', 'borderColor'],
  // 滚动 / 弹层
  pageScrollTo: ['scrollTop', 'duration', 'selector', 'offsetTop'],
  enableAlertBeforeUnload: ['message'],
  // 设备 / 系统
  vibrateShort: ['type'],
  vibrateLong: [],
  loadFontFace: ['family', 'source', 'desc', 'global', 'scopes'],
  openSetting: [],
  getSetting: [],
  getLocation: ['type', 'altitude', 'isHighAccuracy', 'highAccuracyExpireTime', 'isPrecise'],
  openLocation: ['latitude', 'longitude', 'scale', 'name', 'address'],
  scanCode: ['onlyFromCamera', 'scanType'],
  makePhoneCall: ['phoneNumber'],
  setEnableDebug: ['enableDebug'],
  // 网络
  request: ['url', 'data', 'header', 'timeout', 'method', 'dataType', 'responseType'],
  downloadFile: ['url', 'header', 'timeout', 'filePath'],
  uploadFile: ['url', 'filePath', 'name', 'header', 'formData', 'timeout'],
  // 云开发
  'cloud.init': ['env', 'traceUser'],
  'cloud.callFunction': ['name', 'data'],
  'cloud.uploadFile': ['cloudPath', 'filePath'],
  'cloud.downloadFile': ['fileID'],
  'cloud.deleteFile': ['fileList'],
  'cloud.getTempFileURL': ['fileList'],
  'cloud.database': ['env', 'throwOnNotFound']
}

const ALLOWED_KEY_SETS = {}
for (const api of Object.keys(API_PARAM_KEYS)) {
  ALLOWED_KEY_SETS[api] = new Set(API_PARAM_KEYS[api].concat(COMMON_CALLBACK_KEYS))
}

function parseObjectPropsSafely(masked, raw, brace) {
  const parsed = parseObjectProps(masked, raw, brace)
  return parsed && parsed.props ? parsed.props : {}
}

// 扫出源码里所有 `wx.<api>({ ... })` / `wx.cloud.<api>({ ... })` 调用。
function extractWxOptionCalls(source) {
  const raw = String(source || '')
  const masked = maskSource(raw)
  const hits = []
  const cloudRe = /\bwx\s*\.\s*cloud\s*\.\s*([A-Za-z_$][\w$]*)\s*\(\s*\{/g
  let m
  while ((m = cloudRe.exec(masked))) {
    hits.push({ api: 'cloud.' + m[1], index: m.index, brace: m.index + m[0].length - 1 })
  }
  const apiRe = /\bwx\s*\.\s*(?!cloud\s*\.)([A-Za-z_$][\w$]*)\s*\(\s*\{/g
  while ((m = apiRe.exec(masked))) {
    hits.push({ api: m[1], index: m.index, brace: m.index + m[0].length - 1 })
  }
  hits.sort((a, b) => a.index - b.index)
  const calls = []
  for (const hit of hits) {
    const props = parseObjectPropsSafely(masked, raw, hit.brace)
    calls.push({ api: hit.api, line: lineAt(raw, hit.index), props })
  }
  return calls
}

function countWxOptionCalls(source) {
  return extractWxOptionCalls(source).length
}

// 静态可确定的字符串枚举值：字符串字面量，或同文件唯一 const 初始化的字面量。
function resolveStaticString(expr, consts) {
  let s = String(expr || '').trim()
  s = s.replace(/\s+as\s+(?:const|any|[A-Za-z_$][\w$<>,.\s|[\]]*)$/, '').trim()
  for (;;) {
    if (s.length >= 2 && s[0] === '(' && s[s.length - 1] === ')') {
      s = s.slice(1, -1).trim()
      continue
    }
    break
  }
  const lit = parseStringLiteral(s)
  if (lit !== null) {
    return lit
  }
  if (/^[A-Za-z_$][\w$]*$/.test(s) && consts && consts.has(s)) {
    const inits = consts.get(s)
    if (inits.length === 1) {
      const inner = parseStringLiteral(
        String(inits[0])
          .replace(/\s+as\s+(?:const|any|[A-Za-z_$][\w$<>,.\s|[\]]*)$/, '')
          .trim()
      )
      return inner
    }
  }
  return null
}

// 校验同文件里所有 wx.* 对象字面量调用的参数名与静态枚举取值。
// 返回问题描述数组（含行号），无问题时为空数组。
function checkWxApiParams(source) {
  const raw = String(source || '')
  const calls = extractWxOptionCalls(raw)
  if (!calls.length) {
    return []
  }
  const consts = extractConstInitializers(raw)
  const problems = []
  for (const call of calls) {
    const allowed = ALLOWED_KEY_SETS[call.api]
    if (!allowed) {
      continue
    }
    const at = `第 ${call.line} 行`
    for (const key of Object.keys(call.props)) {
      if (!allowed.has(key)) {
        problems.push(
          `${at} wx.${call.api} 传了未知参数 ${key}（微信会静默忽略；可用参数: ${Array.from(allowed).join('/')}）`
        )
      }
    }
    if (call.api === 'showToast' && call.props.icon) {
      const value = resolveStaticString(call.props.icon.text, consts)
      if (value !== null && TOAST_ICON_VALUES.indexOf(value) === -1) {
        problems.push(
          `${at} wx.showToast 的 icon "${value}" 不是合法取值（只能是 ${TOAST_ICON_VALUES.join('/')}）`
        )
      }
    }
  }
  return problems
}

module.exports = {
  COMMON_CALLBACK_KEYS,
  TOAST_ICON_VALUES,
  API_PARAM_KEYS,
  extractWxOptionCalls,
  countWxOptionCalls,
  checkWxApiParams
}
