/**
 * WXML 静态字面量布尔属性与条件指令一致性校验纯函数
 * （供 scripts/check-project.js 与单测共用）：
 * 小程序 WXML 里只有包在 {{ }} 里的属性值才按表达式求值，没包的一律按字符串传：
 * - 内置组件的布尔属性（checked / disabled / hidden / scroll-y / autoplay ...）
 *   写 checked="false" 时传的是非空字符串，布尔化为 true——想关掉却打开了
 *   （官方文档专门点名的坑，必须写 checked="{{false}}"）；
 * - wx:if / wx:elif 写 wx:if="false" 或 wx:if="showList"（忘写 {{ }}）时值是
 *   非空字符串恒为真，分支永远渲染；空字符串恒为假，分支永远不渲染；
 * - wx:for="list"（忘写 {{ }}）会把字符串按字符逐个遍历；
 * - 布尔属性不写值（`scroll-y`、`hidden`）是微信支持的简写，不报；
 * - 静态 "true" 对内置布尔属性按真值工作，不报（只报语义相反的 "false"）；
 * - 自定义组件标签的属性按组件 properties 声明的类型处理（见 component-props.js），
 *   布尔属性规则不适用于它们；但 wx:if / wx:elif / wx:for 是全局指令，自定义组件
 *   同样校验；
 * - 注释 <!-- --> 里的内容由 parseWxmlTags 剔除，不参与匹配。
 */

const { parseWxmlTags } = require('./wxml-attrs')
const wxmlTags = require('./wxml-tags')

// 各内置组件的布尔类型属性（写静态 "false" 会被当真的那批）。
// 口径以微信官方组件文档为准，只收录确属 Boolean 的属性。
const BOOLEAN_ATTRS = {
  view: ['hover-stop-propagation', 'disable-scroll', 'animation'],
  text: ['selectable', 'user-select', 'decode'],
  image: ['webp', 'lazy-load', 'show-menu-by-longpress', 'fade-in'],
  button: [
    'plain',
    'disabled',
    'loading',
    'hover-stop-propagation',
    'show-message-card'
  ],
  input: [
    'password',
    'disabled',
    'auto-focus',
    'focus',
    'confirm-hold',
    'adjust-position',
    'hold-keyboard',
    'always-embed',
    'enable-native'
  ],
  textarea: [
    'disabled',
    'auto-focus',
    'focus',
    'auto-height',
    'fixed',
    'adjust-position',
    'hold-keyboard',
    'show-confirm-bar',
    'confirm-hold',
    'disable-default-padding',
    'enable-native'
  ],
  picker: ['disabled'],
  'picker-view': ['immediate-change'],
  switch: ['checked', 'disabled'],
  'scroll-view': [
    'scroll-x',
    'scroll-y',
    'enhanced',
    'show-scrollbar',
    'paging-enabled',
    'fast-deceleration',
    'scroll-with-animation',
    'scroll-anchoring',
    'enable-back-to-top',
    'enable-flex',
    'bounces',
    'using-sticky',
    'refresher-enabled',
    'refresher-triggered',
    'associative-container',
    'scroll-inertia'
  ],
  swiper: [
    'indicator-dots',
    'autoplay',
    'circular',
    'vertical',
    'skip-hidden-item-layout',
    'snap-to-edge'
  ],
  'swiper-item': ['skip-hidden-item-layout'],
  navigator: ['hover-stop-propagation'],
  canvas: ['disable-scroll'],
  form: ['report-submit'],
  checkbox: ['disabled', 'checked'],
  radio: ['checked', 'disabled'],
  slider: ['disabled', 'show-value'],
  progress: ['show-info', 'active'],
  'rich-text': ['user-select']
}

// 全局布尔属性（所有内置组件通用）
const GLOBAL_BOOLEAN_ATTRS = ['hidden']

// 必须是 {{ }} 绑定值的全局指令（裸字符串语义与预期相反或完全不对）
const BINDING_DIRECTIVES = ['wx:if', 'wx:elif', 'wx:for']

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

function isBooleanAttr(tagName, attrName) {
  if (GLOBAL_BOOLEAN_ATTRS.indexOf(attrName) > -1) {
    return true
  }
  const list = BOOLEAN_ATTRS[tagName]
  return Boolean(list && list.indexOf(attrName) > -1)
}

function checkDirective(tag, attr, problems) {
  if (!attr.hasValue) {
    return
  }
  if (attr.value.indexOf('{{') > -1) {
    return
  }
  const value = attr.value.trim()
  if (attr.name === 'wx:for') {
    problems.push(
      `第 ${attr.line} 行 <${tag.name}> 的 wx:for="${value}" 没有用 {{ }} 包裹，会按字符串逐字符遍历；应写成 wx:for="{{...}}"`
    )
    return
  }
  if (!value) {
    problems.push(
      `第 ${attr.line} 行 <${tag.name}> 的 ${attr.name} 取值为空字符串，恒为假、分支永远不会渲染；应写成 ${attr.name}="{{...}}"`
    )
    return
  }
  problems.push(
    `第 ${attr.line} 行 <${tag.name}> 的 ${attr.name}="${value}" 没有用 {{ }} 包裹，非空字符串恒为真、分支永远渲染（写 "false" 也不会隐藏）；应写成 ${attr.name}="{{...}}"`
  )
}

/**
 * 校验 WXML 源码里内置组件的布尔属性静态字面量与全局条件/循环指令。
 * customTags：当前页面/组件已声明的自定义组件（usingComponents）。
 * 返回问题描述数组（含行号）。
 */
function checkWxmlLiteralBool(source, customTags) {
  const custom = toComponentSet(customTags)
  const problems = []
  for (const tag of parseWxmlTags(source)) {
    const builtin = wxmlTags.BUILTIN_TAGS.has(tag.name) && !custom.has(tag.name)
    for (const attr of tag.attrs) {
      if (BINDING_DIRECTIVES.indexOf(attr.name) > -1) {
        checkDirective(tag, attr, problems)
        continue
      }
      if (!builtin || !isBooleanAttr(tag.name, attr.name) || !attr.hasValue) {
        continue
      }
      if (attr.value.indexOf('{{') > -1) {
        continue
      }
      if (attr.value.trim().toLowerCase() === 'false') {
        problems.push(
          `第 ${attr.line} 行 <${tag.name}> 的布尔属性 ${attr.name}="false" 是非空字符串，按 true 处理（想关闭应写 ${attr.name}="{{false}}"）`
        )
      }
    }
  }
  return problems
}

// 统计参与校验的属性条数（单测用于确认解析覆盖量，0 时 check-project 提示跳过）
function countCheckedLiteralBoolAttrs(source, customTags) {
  const custom = toComponentSet(customTags)
  let count = 0
  for (const tag of parseWxmlTags(source)) {
    const builtin = wxmlTags.BUILTIN_TAGS.has(tag.name) && !custom.has(tag.name)
    for (const attr of tag.attrs) {
      if (BINDING_DIRECTIVES.indexOf(attr.name) > -1) {
        count++
      } else if (builtin && isBooleanAttr(tag.name, attr.name)) {
        count++
      }
    }
  }
  return count
}

module.exports = {
  BOOLEAN_ATTRS,
  GLOBAL_BOOLEAN_ATTRS,
  BINDING_DIRECTIVES,
  checkWxmlLiteralBool,
  countCheckedLiteralBoolAttrs
}
