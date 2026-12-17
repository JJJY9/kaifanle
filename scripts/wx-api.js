/**
 * 微信小程序 wx.* API 名称校验的纯函数
 * （供 scripts/check-project.js 与单测共用）：
 * 项目 typings/global.d.ts 把 wx 声明为 any，tsc 不会发现 `wx.showTost(` /
 * `wx.navigateTO(` 这类拼写错误或被废弃的接口名——运行时要么直接 TypeError，
 * 要么静默无效果。这里把源码里的 `wx.xxx` 引用按「函数 API / 命名空间对象及其成员」
 * 白名单校验：
 * - `wx.api(...)`：api 必须是已知的微信小程序 API；
 * - `wx.cloud.xxx` / `wx.env.xxx`：第一层必须是命名空间对象，第二层必须是该对象的
 *   已知成员（wx.cloud 的方法与常量、wx.env 的常量）；
 * - 仅引用不调用（如 `if (!wx.cloud)`、`if (wx.getUpdateManager)`）时，名字必须
 *   属于命名空间对象或已知 API。
 * 注释、字符串与模板字符串文本不参与匹配（模板字符串 `${...}` 表达式照常参与）。
 */

// 已知的wx.* 函数 API 白名单（按微信官方文档分类整理，覆盖项目常用接口及常见扩展）。
const WX_API_LIST = [
  // 基础 / 系统信息 / 更新 / 日志
  'canIUse', 'getSystemInfoSync', 'getSystemInfo', 'getSystemInfoAsync',
  'getWindowInfo', 'getDeviceInfo', 'getAppBaseInfo', 'getAppAuthorizeSetting',
  'getLaunchOptionsSync', 'getEnterOptionsSync', 'getAccountInfoSync',
  'getUpdateManager', 'getSystemSetting', 'openAppAuthorizeSetting',
  'getExtConfig', 'getExtConfigSync', 'setEnableDebug',
  'onAppShow', 'offAppShow', 'onAppHide', 'offAppHide',
  'onError', 'offError', 'onPageNotFound', 'offPageNotFound',
  'onUnhandledRejection', 'offUnhandledRejection',
  'onThemeChange', 'offThemeChange',
  'onMemoryWarning', 'offMemoryWarning', 'triggerGC',
  'onNetworkStatusChange', 'offNetworkStatusChange',
  'onNetworkWeakChange', 'offNetworkWeakChange', 'getNetworkType',
  'getBatteryInfo', 'getBatteryInfoSync',
  'exitMiniProgram', 'restartMiniProgram', 'checkIsAddedToMyMiniProgram',
  'getPerformance', 'reportAnalytics', 'reportEvent', 'reportMonitor',
  'getRealtimeLogManager', 'getLogManager',
  'getMenuButtonBoundingClientRect', 'onWindowResize', 'offWindowResize',
  'nextTick',
  // 路由与跳转
  'navigateTo', 'redirectTo', 'switchTab', 'navigateBack', 'reLaunch',
  'navigateToMiniProgram', 'navigateBackMiniProgram', 'openEmbeddedMiniProgram',
  // 交互反馈 / 分享
  'showToast', 'hideToast', 'showLoading', 'hideLoading', 'showModal',
  'showActionSheet', 'showShareMenu', 'hideShareMenu', 'updateShareMenu',
  'showShareImageMenu', 'authPrivateMessage',
  // 导航栏 / 窗口 / tabBar
  'setNavigationBarTitle', 'setNavigationBarColor',
  'showNavigationBarLoading', 'hideNavigationBarLoading',
  'setBackgroundColor', 'setBackgroundTextStyle',
  'setTabBarBadge', 'removeTabBarBadge', 'showTabBarRedDot',
  'hideTabBarRedDot', 'setTabBarItem', 'setTabBarStyle',
  'showTabBar', 'hideTabBar',
  'pageScrollTo', 'setTopBarText', 'setWindowSize', 'setKeepScreenOn',
  'startPullDownRefresh', 'stopPullDownRefresh',
  'enableAlertBeforeUnload', 'disableAlertBeforeUnload',
  'setVisualEffectOnCapture', 'onCopyUrl', 'offCopyUrl',
  // 动画
  'createAnimation',
  // 剪贴板
  'setClipboardData', 'getClipboardData',
  // 图片 / 视频 / 媒体选择
  'chooseImage', 'previewImage', 'getImageInfo', 'compressImage',
  'editImage', 'cropImage', 'getVideoInfo',
  'chooseMedia', 'chooseVideo', 'chooseMessageFile',
  'chooseLocation', 'openLocation', 'getLocation', 'choosePoi',
  'chooseAddress', 'chooseInvoiceTitle', 'chooseInvoice', 'chooseLicensePlate',
  'previewMedia', 'saveImageToPhotosAlbum', 'saveVideoToPhotosAlbum',
  'openVideoEditor',
  // 文件 / 文档
  'getFileSystemManager', 'saveFile', 'saveFileToDisk', 'getSavedFileList',
  'getSavedFileInfo', 'removeSavedFile', 'getFileInfo', 'openDocument',
  // 存储
  'setStorage', 'setStorageSync', 'getStorage', 'getStorageSync',
  'getStorageInfo', 'getStorageInfoSync', 'removeStorage', 'removeStorageSync',
  'clearStorage', 'clearStorageSync',
  'batchSetStorage', 'batchGetStorage', 'batchSetStorageSync', 'batchGetStorageSync',
  // 网络 / 连接
  'request', 'uploadFile', 'downloadFile',
  'connectSocket', 'sendSocketMessage', 'closeSocket',
  'onSocketOpen', 'offSocketOpen', 'onSocketClose', 'offSocketClose',
  'onSocketError', 'offSocketError', 'onSocketMessage', 'offSocketMessage',
  'createTCPSocket', 'createUDPSocket',
  'startLocalServiceDiscovery', 'stopLocalServiceDiscovery',
  'onLocalServiceDiscoveryStop', 'offLocalServiceDiscoveryStop',
  // 登录 / 授权 / 账号
  'login', 'checkSession', 'authorize', 'getSetting', 'openSetting',
  'getUserInfo', 'getUserProfile', 'getWeRunData', 'getFuzzyLocation',
  'requestPayment', 'requestOrderPayment', 'requestVirtualPayment',
  'requestSubscribeMessage', 'requestDeviceVoip',
  'addCard', 'openCard',
  'openChannelsLive', 'openChannelsActivity', 'openChannelsUserProfile',
  'openChannelsEvent', 'getChannelsLiveInfo', 'getChannelsLiveNoticeInfo',
  'reserveChannelsLive',
  'showCustomerService', 'openCustomerServiceChat',
  'getUserCryptoManager',
  'checkIsSupportSoterAuthentication', 'checkIsSoterEnrolledInDevice',
  'startSoterAuthentication',
  // 设备 / 系统
  'vibrateShort', 'vibrateLong', 'makePhoneCall', 'addPhoneContact', 'scanCode',
  'startLocationUpdate', 'stopLocationUpdate', 'startLocationUpdateBackground',
  'onLocationChange', 'offLocationChange',
  'onLocationChangeError', 'offLocationChangeError',
  'addPhoneCalendar', 'addPhoneRepeatCalendar',
  'getScreenBrightness', 'setScreenBrightness',
  'onKeyboardHeightChange', 'offKeyboardHeightChange', 'hideKeyboard',
  'getSelectedTextRange',
  'onUserCaptureScreen', 'offUserCaptureScreen',
  'onUserScreenRecord', 'offUserScreenRecord',
  // 蓝牙 / 信标
  'openBluetoothAdapter', 'closeBluetoothAdapter', 'getBluetoothAdapterState',
  'onBluetoothAdapterStateChange', 'offBluetoothAdapterStateChange',
  'startBluetoothDevicesDiscovery', 'stopBluetoothDevicesDiscovery',
  'getBluetoothDevices', 'getConnectedBluetoothDevices',
  'onBluetoothDeviceFound', 'offBluetoothDeviceFound',
  'createBLEConnection', 'closeBLEConnection', 'getBLEDeviceServices',
  'getBLEDeviceRSSI', 'getBLEDeviceCharacteristics',
  'readBLECharacteristicValue', 'writeBLECharacteristicValue',
  'notifyBLECharacteristicValueChange',
  'onBLEConnectionStateChange', 'offBLEConnectionStateChange',
  'onBLECharacteristicValueChange', 'offBLECharacteristicValueChange',
  'onBLEMTUChange', 'offBLEMTUChange', 'setBLEMTU',
  'createBLEPeripheralServer', 'onBLEPeripheralConnectionStateChanged',
  'offBLEPeripheralConnectionStateChanged',
  'getBeacons', 'startBeaconDiscovery', 'stopBeaconDiscovery',
  'onBeaconServiceChange', 'offBeaconServiceChange',
  'onBeaconUpdate', 'offBeaconUpdate',
  // 传感器
  'startAccelerometer', 'stopAccelerometer',
  'onAccelerometerChange', 'offAccelerometerChange',
  'startCompass', 'stopCompass', 'onCompassChange', 'offCompassChange',
  'startDeviceMotionListening', 'stopDeviceMotionListening',
  'onDeviceMotionChange', 'offDeviceMotionChange',
  'startGyroscope', 'stopGyroscope', 'onGyroscopeChange', 'offGyroscopeChange',
  // 音频
  'createInnerAudioContext', 'getInnerAudioOption', 'setInnerAudioOption',
  'createWebAudioContext', 'createAudioContext', 'createMediaAudioPlayer',
  'getRecorderManager', 'getBackgroundAudioManager',
  'getBackgroundAudioPlayerState', 'playBackgroundAudio', 'pauseBackgroundAudio',
  'stopBackgroundAudio', 'seekBackgroundAudio',
  'onBackgroundAudioPlay', 'onBackgroundAudioPause', 'onBackgroundAudioStop',
  // 相机 / 视频 / 直播 / 地图
  'createCameraContext', 'createVideoContext', 'createLivePlayerContext',
  'createLivePusherContext', 'createMapContext',
  // 画布 / 节点 / Worker
  'createCanvasContext', 'canvasToTempFilePath', 'canvasGetImageData',
  'canvasPutImageData', 'createOffscreenCanvas', 'createSelectorQuery',
  'createIntersectionObserver', 'createWorker',
  // 广告 / 字体 / 云存储（开放数据域）
  'createRewardedVideoAd', 'createInterstitialAd', 'createBannerAd',
  'createCustomAd', 'createGridAd', 'loadFontFace',
  'getUserCloudStorage', 'setUserCloudStorage', 'removeUserCloudStorage',
  'getGroupCloudStorage', 'getFriendCloudStorage', 'getSharedCanvas',
  // Wi-Fi
  'startWifi', 'stopWifi', 'connectWifi', 'getWifiList',
  'onGetWifiList', 'offGetWifiList', 'setWifiList',
  'getConnectedWifi', 'onWifiConnected', 'offWifiConnected',
  'onWifiConnectedWithPartialInfo', 'offWifiConnectedWithPartialInfo',
  // NFC
  'getHCEState', 'startHCE', 'stopHCE', 'sendHCEMessage',
  'onHCEMessage', 'offHCEMessage', 'getNFCAdapter'
]

const WX_API_NAMES = new Set(WX_API_LIST)

// 命名空间对象：只能作为 wx 的属性访问，其下成员再做一层白名单。
// wx.cloud 的名称若被当作函数调用（wx.cloud(...)）是不合法的，因此单独建模。
const WX_NAMESPACES = {
  cloud: new Set([
    'init', 'callFunction', 'uploadFile', 'downloadFile', 'deleteFile',
    'getTempFileURL', 'database', 'Cloud', 'DYNAMIC_CURRENT_ENV'
  ]),
  env: new Set(['USER_DATA_PATH'])
}

// 把注释、字符串字面量、模板字符串的文本部分替换为等长空白（保留换行），
// 模板字符串 `${...}` 内的代码保留（内部还可嵌套字符串/模板，递归处理）。
function maskNonCode(source) {
  const text = String(source || '')
  let out = ''
  let i = 0
  const blank = ch => (ch === '\n' ? '\n' : ' ')

  function skipLineComment() {
    while (i < text.length && text[i] !== '\n') {
      out += ' '
      i++
    }
  }

  function skipBlockComment() {
    out += '  '
    i += 2
    while (i < text.length && !(text[i] === '*' && text[i + 1] === '/')) {
      out += blank(text[i])
      i++
    }
    if (i < text.length) {
      out += '  '
      i += 2
    }
  }

  function skipQuoted(quote) {
    out += ' '
    i++
    while (i < text.length) {
      const ch = text[i]
      if (ch === '\\' && i + 1 < text.length) {
        out += ' ' + blank(text[i + 1])
        i += 2
        continue
      }
      out += blank(ch)
      i++
      if (ch === quote) {
        return
      }
    }
  }

  function scanTemplate() {
    out += ' '
    i++
    while (i < text.length) {
      const ch = text[i]
      if (ch === '\\' && i + 1 < text.length) {
        out += ' ' + blank(text[i + 1])
        i += 2
        continue
      }
      if (ch === '`') {
        out += ' '
        i++
        return
      }
      if (ch === '$' && text[i + 1] === '{') {
        out += '  '
        i += 2
        scanCode(true)
        if (i < text.length && text[i] === '}') {
          out += ' '
          i++
        }
        continue
      }
      out += blank(ch)
      i++
    }
  }

  function scanCode(endOnCloseBrace) {
    let depth = 0
    while (i < text.length) {
      const ch = text[i]
      if (endOnCloseBrace && ch === '}' && depth === 0) {
        return
      }
      if (ch === '/' && text[i + 1] === '/') {
        skipLineComment()
        continue
      }
      if (ch === '/' && text[i + 1] === '*') {
        skipBlockComment()
        continue
      }
      if (ch === "'" || ch === '"') {
        skipQuoted(ch)
        continue
      }
      if (ch === '`') {
        scanTemplate()
        continue
      }
      if (endOnCloseBrace) {
        if (ch === '{') {
          depth++
        } else if (ch === '}') {
          depth--
        }
      }
      out += ch
      i++
    }
  }

  scanCode(false)
  return out
}

function lineAt(text, index) {
  let line = 1
  for (let i = 0; i < index && i < text.length; i++) {
    if (text[i] === '\n') {
      line++
    }
  }
  return line
}

// 提取源码里全部 wx.<name> / wx.<name>.<member> 引用：
// { name, member, called, index, line }。
// called 表示引用后面紧跟 `(`（允许空白），非调用的引用如 `wx.cloud`、`wx.env.USER_DATA_PATH`。
function extractWxRefs(source) {
  const code = maskNonCode(source)
  const refs = []
  const pattern = /\bwx\s*\.\s*([A-Za-z_$][\w$]*)(?:\s*\.\s*([A-Za-z_$][\w$]*))?/g
  let m
  while ((m = pattern.exec(code))) {
    let j = m.index + m[0].length
    while (j < code.length && /\s/.test(code[j])) {
      j++
    }
    const called = code[j] === '(' || (code[j] === '?' && code[j + 1] === '.' && code[j + 2] === '(')
    refs.push({
      name: m[1],
      member: m[2] || null,
      called,
      index: m.index,
      line: lineAt(code, m.index)
    })
  }
  return refs
}

// 校验单个源码文件，返回问题描述数组（带 1 起始行号）。
function checkWxApiRefs(source) {
  const problems = []
  for (const ref of extractWxRefs(source)) {
    const prefix = `第 ${ref.line} 行`
    if (ref.member) {
      if (!Object.prototype.hasOwnProperty.call(WX_NAMESPACES, ref.name)) {
        if (WX_API_NAMES.has(ref.name)) {
          problems.push(
            `${prefix}：wx.${ref.name}.${ref.member} 不合法——wx.${ref.name} 是函数，不能读取成员 .${ref.member}`
          )
        } else {
          problems.push(
            `${prefix}：wx.${ref.name}.${ref.member} 中的 wx.${ref.name} 不是已知 wx API 或命名空间对象`
          )
        }
        continue
      }
      const members = WX_NAMESPACES[ref.name]
      if (!members.has(ref.member)) {
        problems.push(
          `${prefix}：wx.${ref.name}.${ref.member} 不是已知的 wx.${ref.name} 成员`
        )
      }
      continue
    }
    if (ref.called) {
      if (!WX_API_NAMES.has(ref.name)) {
        if (Object.prototype.hasOwnProperty.call(WX_NAMESPACES, ref.name)) {
          problems.push(
            `${prefix}：wx.${ref.name} 是命名空间对象，不能直接调用（应为 wx.${ref.name}.xxx(...)）`
          )
        } else {
          problems.push(`${prefix}：wx.${ref.name} 不是已知的微信小程序 API`)
        }
      }
      continue
    }
    // 仅引用不调用：允许命名空间对象或已知 API（如特性探测 if (wx.xxx)）。
    if (
      !WX_API_NAMES.has(ref.name) &&
      !Object.prototype.hasOwnProperty.call(WX_NAMESPACES, ref.name)
    ) {
      problems.push(`${prefix}：wx.${ref.name} 不是已知的微信小程序 API`)
    }
  }
  return problems
}

function countWxRefs(source) {
  return extractWxRefs(source).length
}

module.exports = {
  WX_API_NAMES,
  WX_NAMESPACES,
  maskNonCode,
  extractWxRefs,
  checkWxApiRefs,
  countWxRefs
}
