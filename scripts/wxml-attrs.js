/**
 * WXML 内置组件属性名、事件名与枚举取值的静态校验纯函数
 * （供 scripts/check-project.js 与单测共用）：
 * - 内置组件标签上的属性名必须命中：全局属性（id/class/style/hidden/slot）、
 *   wx: 指令白名单、data-* / generic:*、事件绑定（bind / catch / bind: / catch: /
 *   capture-bind: / capture-catch: / mut-bind: 前缀 + 内置事件名）或该标签自己的
 *   属性白名单。拼错的属性名（如 classs、max-length、wx:iff）会被小程序静默忽略，
 *   没有任何报错。
 * - 绑定的事件名必须小写且在内置事件白名单内：`bindTap="onTap"`（大写 T，事件名
 *   大小写敏感）与 `bind:tapp` 这类拼写错误都不会触发，静默失效。
 * - 封闭枚举属性（image 的 mode、input 的 type/confirm-type、picker 的 mode、
 *   button 的 open-type/form-type/size/type 等）在取值不含 {{}} 时按合法值校验。
 * - 自定义组件标签不走本校验（属性在组件 properties 中声明的情况由
 *   component-props.js 校验，bind:/catch: 事件由组件 triggerEvent 校验）。
 */

const wxmlTags = require('./wxml-tags')

// 内置组件通用非指令属性
const GLOBAL_ATTRS = new Set(['id', 'class', 'style', 'hidden', 'slot'])

// wx: 指令白名单
const WX_DIRECTIVES = new Set([
  'wx:if',
  'wx:elif',
  'wx:else',
  'wx:for',
  'wx:for-items',
  'wx:for-item',
  'wx:for-index',
  'wx:key',
  'wx:ref'
])

// 内置事件名白名单（小写，覆盖视图/表单/滚动/轮播/图片/媒体/地图等常见事件）
const BUILTIN_EVENTS = new Set([
  'tap',
  'longpress',
  'longtap',
  'touchstart',
  'touchmove',
  'touchend',
  'touchcancel',
  'touchforcechange',
  'input',
  'focus',
  'blur',
  'confirm',
  'submit',
  'reset',
  'change',
  'changing',
  'columnchange',
  'cancel',
  'pickstart',
  'pickend',
  'scroll',
  'scrolltolower',
  'scrolltoupper',
  'scrolltouchend',
  'scrollstart',
  'scrollend',
  'dragstart',
  'dragging',
  'dragend',
  'refresherpulling',
  'refresherrefresh',
  'refresherrestore',
  'refresherabort',
  'load',
  'error',
  'play',
  'pause',
  'ended',
  'timeupdate',
  'fullscreenchange',
  'waiting',
  'progress',
  'loadedmetadata',
  'controltoggle',
  'enterpictureinpicture',
  'leavepictureinpicture',
  'getuserinfo',
  'getphonenumber',
  'getrealtimephonenumber',
  'opensetting',
  'launchapp',
  'contact',
  'chooseavatar',
  'agreeprivacyauthorization',
  'animationfinish',
  'transition',
  'keyboardheightchange',
  'linechange',
  'nicknamereview',
  'markertap',
  'regionchange',
  'callouttap',
  'labeltap',
  'controltap',
  'anchorpointtap',
  'poitap',
  'updated',
  'activeend'
])

// 各内置组件的属性白名单（宽松收录官方文档属性，宁可漏报未知新属性不误报）。
// 未列出的内置标签只校验全局属性 / wx: 指令 / 事件绑定，不校验专属属性。
const TAG_ATTRS = {
  view: [
    'hover-class',
    'hover-stop-propagation',
    'hover-start-time',
    'hover-stay-time',
    'disable-scroll',
    'animation',
    'bindtransitionend',
    'bindanimationstart',
    'bindanimationiteration',
    'bindanimationend'
  ],
  text: ['selectable', 'user-select', 'space', 'decode'],
  image: [
    'src',
    'mode',
    'webp',
    'lazy-load',
    'show-menu-by-longpress',
    'fade-in',
    'interpolation',
    'referrer-policy'
  ],
  button: [
    'size',
    'type',
    'plain',
    'disabled',
    'loading',
    'form-type',
    'open-type',
    'hover-class',
    'hover-stop-propagation',
    'hover-start-time',
    'hover-stay-time',
    'lang',
    'session-from',
    'send-message-title',
    'send-message-path',
    'send-message-img',
    'show-message-card',
    'app-parameter'
  ],
  input: [
    'value',
    'type',
    'password',
    'placeholder',
    'placeholder-style',
    'placeholder-class',
    'disabled',
    'maxlength',
    'cursor-spacing',
    'auto-focus',
    'focus',
    'confirm-type',
    'confirm-hold',
    'cursor',
    'selection-start',
    'selection-end',
    'adjust-position',
    'hold-keyboard',
    'always-embed',
    'inputmode',
    'name',
    'enable-native',
    'bindnicknamereview'
  ],
  textarea: [
    'value',
    'placeholder',
    'placeholder-style',
    'placeholder-class',
    'disabled',
    'maxlength',
    'auto-focus',
    'focus',
    'auto-height',
    'fixed',
    'cursor-spacing',
    'cursor',
    'selection-start',
    'selection-end',
    'adjust-position',
    'hold-keyboard',
    'show-confirm-bar',
    'confirm-type',
    'confirm-hold',
    'disable-default-padding',
    'name',
    'enable-native'
  ],
  picker: [
    'mode',
    'disabled',
    'range',
    'range-key',
    'value',
    'start',
    'end',
    'fields',
    'custom-item'
  ],
  'picker-view': [
    'value',
    'indicator-style',
    'indicator-class',
    'mask-style',
    'mask-class',
    'immediate-change'
  ],
  'picker-view-column': [],
  switch: ['checked', 'disabled', 'type', 'color'],
  'scroll-view': [
    'scroll-x',
    'scroll-y',
    'enhanced',
    'show-scrollbar',
    'paging-enabled',
    'fast-deceleration',
    'upper-threshold',
    'lower-threshold',
    'scroll-top',
    'scroll-left',
    'scroll-into-view',
    'scroll-with-animation',
    'scroll-anchoring',
    'enable-back-to-top',
    'enable-flex',
    'bounces',
    'using-sticky',
    'refresher-enabled',
    'refresher-threshold',
    'refresher-default-style',
    'refresher-background',
    'refresher-triggered',
    'type',
    'associative-container',
    'scroll-inertia'
  ],
  swiper: [
    'indicator-dots',
    'indicator-color',
    'indicator-active-color',
    'indicator-size',
    'indicator-type',
    'autoplay',
    'current',
    'interval',
    'duration',
    'circular',
    'vertical',
    'previous-margin',
    'next-margin',
    'display-multiple-items',
    'skip-hidden-item-layout',
    'easing-function',
    'snap-to-edge',
    'grid'
  ],
  'swiper-item': ['item-id', 'skip-hidden-item-layout'],
  navigator: [
    'target',
    'url',
    'open-type',
    'delta',
    'app-id',
    'path',
    'extra-data',
    'version',
    'hover-class',
    'hover-stop-propagation',
    'hover-start-time',
    'hover-stay-time'
  ],
  canvas: ['type', 'canvas-id', 'disable-scroll'],
  icon: ['type', 'size', 'color'],
  label: ['for'],
  form: ['report-submit', 'report-submit-timeout'],
  'checkbox-group': ['name'],
  checkbox: ['value', 'disabled', 'checked', 'color', 'name'],
  'radio-group': ['name'],
  radio: ['value', 'checked', 'disabled', 'color', 'name'],
  slider: [
    'min',
    'max',
    'step',
    'disabled',
    'value',
    'color',
    'selected-color',
    'active-color',
    'background-color',
    'block-size',
    'block-color',
    'show-value'
  ],
  progress: [
    'percent',
    'show-info',
    'border-radius',
    'font-size',
    'stroke-width',
    'color',
    'active-color',
    'background-color',
    'active',
    'active-mode',
    'duration'
  ],
  'rich-text': ['nodes', 'space', 'user-select'],
  block: [],
  template: ['name', 'is', 'data'],
  import: ['src'],
  include: ['src'],
  wxs: ['module', 'src'],
  slot: ['name']
}

// 封闭枚举属性的合法静态取值（不含 {{}} 时校验）
const ATTR_VALUE_ENUMS = {
  image: {
    mode: [
      'scaleToFill',
      'aspectFit',
      'aspectFill',
      'widthFix',
      'heightFix',
      'top',
      'bottom',
      'center',
      'left',
      'right',
      'top left',
      'top right',
      'bottom left',
      'bottom right',
      'center left',
      'center right'
    ]
  },
  input: {
    type: ['text', 'number', 'idcard', 'digit', 'safe-password', 'nickname'],
    'confirm-type': ['send', 'search', 'next', 'go', 'done'],
    inputmode: [
      'none',
      'text',
      'decimal',
      'numeric',
      'search',
      'email',
      'tel',
      'url'
    ]
  },
  textarea: {
    'confirm-type': ['send', 'search', 'next', 'go', 'done']
  },
  picker: {
    mode: ['selector', 'multiSelector', 'time', 'date', 'region'],
    fields: ['year', 'month', 'day']
  },
  switch: {
    type: ['switch', 'checkbox']
  },
  button: {
    size: ['default', 'mini'],
    type: ['default', 'primary', 'warn'],
    'form-type': ['submit', 'reset'],
    'open-type': [
      'contact',
      'share',
      'getPhoneNumber',
      'getRealtimePhoneNumber',
      'getUserInfo',
      'launchApp',
      'openSetting',
      'feedback',
      'chooseAvatar',
      'agreePrivacyAuthorization',
      'privateMessage'
    ]
  },
  canvas: {
    type: ['2d', 'webgl']
  },
  icon: {
    type: [
      'success',
      'success_no_circle',
      'info',
      'warn',
      'waiting',
      'cancel',
      'download',
      'search',
      'clear',
      'circle'
    ]
  },
  'rich-text': {
    space: ['ensp', 'emsp', 'nbsp']
  },
  'swiper': {
    'easing-function': ['default', 'linear', 'easeInCubic', 'easeOutCubic', 'easeInOutCubic']
  }
}

// 事件绑定属性名：bindtap / bind:tap / catchtap / catch:tap / capture-bind:tap /
// capture-catch:tap / mut-bind:tap
const EVENT_ATTR_RE = /^(capture-bind:|capture-catch:|mut-bind:|bind:|catch:|bind|catch)(.*)$/

function stripComments(source) {
  // 注释替换为等长空白（保留换行），保证报错行号与原文一致
  return String(source || '').replace(/<!--[\s\S]*?-->/g, m =>
    m.replace(/[^\n]/g, ' ')
  )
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

// 解析 WXML 里的所有开标签（跳过闭合标签、注释、文本里的 {{ }} 表达式）。
// 返回 [{ name, line, selfClosing, attrs: [{ name, value, hasValue, line }] }]
function parseWxmlTags(source) {
  const text = stripComments(source)
  const n = text.length
  const tags = []
  let i = 0
  while (i < n) {
    // 跳过文本里的 {{ }} 表达式，避免把表达式里的 < 当成标签
    if (text[i] === '{' && text[i + 1] === '{') {
      const end = text.indexOf('}}', i + 2)
      i = end < 0 ? n : end + 2
      continue
    }
    if (text[i] !== '<') {
      i++
      continue
    }
    if (text[i + 1] === '/') {
      const gt = text.indexOf('>', i)
      i = gt < 0 ? n : gt + 1
      continue
    }
    const nameMatch = /^<([a-zA-Z][\w-]*)/.exec(text.slice(i, i + 80))
    if (!nameMatch) {
      i++
      continue
    }
    const tagName = nameMatch[1]
    const tagLine = lineAt(text, i)
    let j = i + nameMatch[0].length
    const attrs = []
    let selfClosing = false
    let closed = false
    while (j < n) {
      while (j < n && /\s/.test(text[j])) {
        j++
      }
      if (j >= n) {
        break
      }
      if (text[j] === '>') {
        j++
        closed = true
        break
      }
      if (text[j] === '/' && text[j + 1] === '>') {
        j += 2
        selfClosing = true
        closed = true
        break
      }
      const start = j
      while (j < n && !/[\s=>/]/.test(text[j])) {
        j++
      }
      if (j === start) {
        j++
        continue
      }
      const attrName = text.slice(start, j)
      const attrLine = lineAt(text, start)
      while (j < n && /\s/.test(text[j])) {
        j++
      }
      let value = ''
      let hasValue = false
      if (text[j] === '=') {
        hasValue = true
        j++
        while (j < n && /\s/.test(text[j])) {
          j++
        }
        const quote = text[j]
        if (quote === '"' || quote === "'") {
          j++
          const vStart = j
          while (j < n && text[j] !== quote) {
            j++
          }
          value = text.slice(vStart, j)
          if (j < n) {
            j++
          }
        } else {
          const vStart = j
          while (j < n && !/[\s>]/.test(text[j])) {
            j++
          }
          value = text.slice(vStart, j)
        }
      }
      attrs.push({ name: attrName, value, hasValue, line: attrLine })
    }
    tags.push({ name: tagName, attrs, selfClosing, line: tagLine })
    if (!closed) {
      break
    }
    i = j
  }
  return tags
}

// 把声明过的自定义组件（数组 / Set / usingComponents 对象）归一化成 Set
function toComponentSet(declared) {
  if (!declared) {
    return new Set()
  }
  if (declared instanceof Set) {
    return declared
  }
  if (Array.isArray(declared)) {
    return new Set(declared.map(String))
  }
  if (typeof declared === 'object') {
    return new Set(Object.keys(declared))
  }
  return new Set()
}

function checkEventAttr(name, line, problems) {
  const match = EVENT_ATTR_RE.exec(name)
  const eventName = match[2]
  if (!eventName) {
    problems.push(
      `第 ${line} 行事件绑定属性 "${name}" 缺少事件名（应为 bindtap / bind:tap 等）`
    )
    return
  }
  if (!/^[a-z][a-z0-9]*$/.test(eventName)) {
    problems.push(
      `第 ${line} 行事件名 "${eventName}"（属性 "${name}"）必须全小写字母数字，大小写敏感，写错事件不会触发`
    )
    return
  }
  if (!BUILTIN_EVENTS.has(eventName)) {
    problems.push(
      `第 ${line} 行内置事件 "${eventName}"（属性 "${name}"）不在内置事件白名单内，疑似拼错`
    )
  }
}

function checkBuiltinAttr(tag, attr, problems) {
  const name = attr.name
  const line = attr.line
  if (name.indexOf('wx:') === 0) {
    if (!WX_DIRECTIVES.has(name)) {
      problems.push(`第 ${line} 行 <${tag}> 的指令 "${name}" 不在 wx: 指令白名单内，疑似拼错`)
    }
    return
  }
  if (name.indexOf('data-') === 0) {
    if (name.length <= 5) {
      problems.push(`第 ${line} 行 <${tag}> 的 "data-" 属性缺少名称`)
    }
    return
  }
  if (name.indexOf('generic:') === 0) {
    return
  }
  if (EVENT_ATTR_RE.test(name)) {
    checkEventAttr(name, line, problems)
    return
  }
  if (GLOBAL_ATTRS.has(name)) {
    return
  }
  const allowed = TAG_ATTRS[tag]
  if (!allowed) {
    return
  }
  if (allowed.indexOf(name) === -1) {
    problems.push(
      `第 ${line} 行 <${tag}> 的属性 "${name}" 不在该组件属性白名单内（拼错的属性会被小程序静默忽略）`
    )
    return
  }
  const enums = ATTR_VALUE_ENUMS[tag]
  const values = enums && enums[name]
  if (values && attr.hasValue && attr.value.indexOf('{{') === -1) {
    const value = attr.value.trim()
    if (values.indexOf(value) === -1) {
      problems.push(
        `第 ${line} 行 <${tag}> 的 ${name} 取值 "${value}" 不合法（合法值: ${values.join(' / ')}）`
      )
    }
  }
}

/**
 * 校验 WXML 源码里内置组件标签的属性名、事件名与枚举取值。
 * customTags：当前页面/组件已声明的自定义组件（usingComponents），这些标签跳过。
 * 返回问题描述数组（含行号）。
 */
function checkWxmlAttributes(source, customTags) {
  const custom = toComponentSet(customTags)
  const problems = []
  for (const tag of parseWxmlTags(source)) {
    if (!wxmlTags.BUILTIN_TAGS.has(tag.name) || custom.has(tag.name)) {
      continue
    }
    for (const attr of tag.attrs) {
      checkBuiltinAttr(tag.name, attr, problems)
    }
  }
  return problems
}

// 统计内置标签上受检的属性条数（单测用于确认解析覆盖量）
function countCheckedAttributes(source, customTags) {
  const custom = toComponentSet(customTags)
  let count = 0
  for (const tag of parseWxmlTags(source)) {
    if (!wxmlTags.BUILTIN_TAGS.has(tag.name) || custom.has(tag.name)) {
      continue
    }
    count += tag.attrs.length
  }
  return count
}

module.exports = {
  GLOBAL_ATTRS,
  WX_DIRECTIVES,
  BUILTIN_EVENTS,
  TAG_ATTRS,
  ATTR_VALUE_ENUMS,
  stripComments,
  parseWxmlTags,
  checkWxmlAttributes,
  countCheckedAttributes
}
