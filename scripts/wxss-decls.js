/**
 * WXSS 声明静态一致性校验的纯函数（供 scripts/check-project.js 与单测共用）：
 * - WXSS 里声明的属性名必须是标准 CSS 属性（含 -webkit-/-moz-/-ms-/-o- 前缀与
 *   --自定义属性）；拼错属性名（backgroud-color / flex-directionn）时整条声明
 *   会被编译器静默丢弃，样式直接失效且没有任何报错。
 * - display / position / flex-direction 等封闭枚举属性的单关键字取值必须是合法值，
 *   取值拼错（display: flx）同样被静默丢弃。
 * - WXML 内联 style="..." 里的静态声明（属性名与不含 {{}} 的取值）一并校验。
 */

const SIDES = ['top', 'right', 'bottom', 'left']

const KNOWN_PROPERTIES = new Set([
  // 布局定位
  'display', 'position', 'top', 'right', 'bottom', 'left', 'inset',
  'inset-block', 'inset-block-start', 'inset-block-end',
  'inset-inline', 'inset-inline-start', 'inset-inline-end',
  'z-index', 'float', 'clear', 'visibility',
  'overflow', 'overflow-x', 'overflow-y', 'overflow-block', 'overflow-inline',
  'overflow-wrap', 'overflow-anchor', 'overflow-clip-margin', 'overflow-scrolling',
  'overscroll-behavior', 'overscroll-behavior-x', 'overscroll-behavior-y',
  'overscroll-behavior-block', 'overscroll-behavior-inline',
  'clip', 'clip-path', 'clip-rule', 'isolation', 'contain',
  'container', 'container-type', 'container-name', 'content-visibility',
  'aspect-ratio', 'zoom',
  // 盒模型
  'width', 'height', 'min-width', 'min-height', 'max-width', 'max-height',
  'inline-size', 'block-size',
  'min-inline-size', 'min-block-size', 'max-inline-size', 'max-block-size',
  'margin', 'margin-block', 'margin-block-start', 'margin-block-end',
  'margin-inline', 'margin-inline-start', 'margin-inline-end',
  'padding', 'padding-block', 'padding-block-start', 'padding-block-end',
  'padding-inline', 'padding-inline-start', 'padding-inline-end',
  'border', 'border-width', 'border-style', 'border-color', 'border-radius',
  'border-block', 'border-block-width', 'border-block-style', 'border-block-color',
  'border-inline', 'border-inline-width', 'border-inline-style', 'border-inline-color',
  'border-image', 'border-image-source', 'border-image-slice', 'border-image-width',
  'border-image-outset', 'border-image-repeat', 'border-collapse', 'border-spacing',
  'box-sizing', 'box-shadow', 'box-decoration-break',
  'outline', 'outline-width', 'outline-style', 'outline-color', 'outline-offset',
  'object-fit', 'object-position',
  // Flex / Grid
  'flex', 'flex-grow', 'flex-shrink', 'flex-basis', 'flex-flow',
  'flex-direction', 'flex-wrap', 'order',
  'align-items', 'align-self', 'align-content',
  'justify-content', 'justify-items', 'justify-self',
  'place-items', 'place-content', 'place-self',
  'gap', 'row-gap', 'column-gap',
  'grid', 'grid-template', 'grid-template-rows', 'grid-template-columns',
  'grid-template-areas', 'grid-auto-rows', 'grid-auto-columns', 'grid-auto-flow',
  'grid-row', 'grid-column', 'grid-area',
  'grid-row-start', 'grid-row-end', 'grid-column-start', 'grid-column-end',
  // 字体排版
  'font', 'font-family', 'font-size', 'font-size-adjust', 'font-stretch',
  'font-style', 'font-variant', 'font-variant-caps', 'font-variant-ligatures',
  'font-variant-numeric', 'font-variant-east-asian', 'font-variant-position',
  'font-weight', 'font-feature-settings', 'font-kerning', 'font-optical-sizing',
  'font-synthesis', 'font-variation-settings', 'font-smooth', 'font-smoothing',
  'font-display',
  'line-height', 'letter-spacing', 'word-spacing', 'word-break', 'word-wrap',
  'hyphens', 'text-align', 'text-align-last', 'text-indent', 'text-justify',
  'text-transform', 'text-decoration', 'text-decoration-line',
  'text-decoration-style', 'text-decoration-color', 'text-decoration-thickness',
  'text-underline-offset', 'text-shadow', 'text-overflow', 'text-rendering',
  'text-size-adjust', 'text-orientation', 'text-combine-upright', 'text-wrap',
  'writing-mode', 'direction', 'unicode-bidi', 'white-space',
  'white-space-collapse', 'tab-size', 'vertical-align', 'quotes', 'line-clamp',
  // 颜色与背景
  'color', 'opacity', 'accent-color', 'caret-color', 'color-scheme',
  'background', 'background-color', 'background-image',
  'background-position', 'background-position-x', 'background-position-y',
  'background-size', 'background-repeat', 'background-attachment',
  'background-clip', 'background-origin', 'background-blend-mode',
  'mix-blend-mode', 'filter', 'backdrop-filter',
  'mask', 'mask-image', 'mask-size', 'mask-position', 'mask-repeat',
  'mask-composite', 'mask-mode', 'mask-origin', 'mask-clip', 'mask-type',
  'mask-border',
  // 旧版盒模型（-webkit-box-orient 等）
  'box-orient', 'box-direction', 'box-flex', 'box-pack', 'box-align',
  'box-lines', 'box-ordinal-group', 'box-flex-group',
  // 变换与动画
  'transform', 'transform-origin', 'transform-style', 'transform-box',
  'perspective', 'perspective-origin', 'backface-visibility',
  'translate', 'rotate', 'scale',
  'transition', 'transition-property', 'transition-duration',
  'transition-timing-function', 'transition-delay',
  'animation', 'animation-name', 'animation-duration',
  'animation-timing-function', 'animation-delay', 'animation-iteration-count',
  'animation-direction', 'animation-fill-mode', 'animation-play-state',
  'will-change', 'content',
  // 交互与其它
  'cursor', 'pointer-events', 'user-select', 'touch-action', 'resize',
  'appearance', 'tap-highlight-color',
  'scroll-behavior', 'scroll-snap-type', 'scroll-snap-align', 'scroll-snap-stop',
  'scroll-margin', 'scroll-padding',
  'scrollbar-width', 'scrollbar-color', 'scrollbar-gutter',
  'counter-reset', 'counter-increment', 'counter-set',
  'list-style', 'list-style-type', 'list-style-position', 'list-style-image',
  'table-layout', 'empty-cells', 'caption-side',
  'columns', 'column-count', 'column-width', 'column-rule',
  'column-rule-width', 'column-rule-style', 'column-rule-color',
  'column-span', 'column-fill',
  'break-before', 'break-after', 'break-inside',
  'page-break-before', 'page-break-after', 'page-break-inside',
  'widows', 'orphans',
  // SVG / 矢量
  'fill', 'fill-opacity', 'fill-rule',
  'stroke', 'stroke-width', 'stroke-opacity', 'stroke-linecap',
  'stroke-linejoin', 'stroke-dasharray', 'stroke-dashoffset',
  'stop-color', 'stop-opacity', 'vector-effect', 'shape-rendering',
  'text-anchor'
])

for (const side of SIDES) {
  for (const suffix of ['', '-width', '-style', '-color']) {
    KNOWN_PROPERTIES.add(`border-${side}${suffix}`)
  }
  KNOWN_PROPERTIES.add(`border-${side}-radius`)
  KNOWN_PROPERTIES.add(`margin-${side}`)
  KNOWN_PROPERTIES.add(`padding-${side}`)
  KNOWN_PROPERTIES.add(`scroll-margin-${side}`)
  KNOWN_PROPERTIES.add(`scroll-padding-${side}`)
  for (const corner of SIDES) {
    KNOWN_PROPERTIES.add(`border-${side}-${corner}-radius`)
  }
}

const SIDE_STYLE_VALUES = [
  'none', 'hidden', 'dotted', 'dashed', 'solid', 'double',
  'groove', 'ridge', 'inset', 'outset'
]

const VALUE_ENUMS = {
  display: [
    'block', 'inline', 'inline-block', 'flex', 'inline-flex', 'none',
    'grid', 'inline-grid', 'table', 'inline-table', 'table-row',
    'table-cell', 'table-column', 'table-column-group', 'table-footer-group',
    'table-header-group', 'table-row-group', 'table-caption', 'list-item',
    'contents', 'flow-root', 'ruby', 'ruby-text',
    // 旧版弹性盒兼容写法
    '-webkit-box', '-webkit-inline-box', '-ms-flexbox', '-ms-inline-flexbox'
  ],
  position: ['static', 'relative', 'absolute', 'fixed', 'sticky'],
  'flex-direction': ['row', 'row-reverse', 'column', 'column-reverse'],
  'flex-wrap': ['nowrap', 'wrap', 'wrap-reverse'],
  'align-items': [
    'stretch', 'flex-start', 'flex-end', 'center', 'baseline',
    'start', 'end', 'self-start', 'self-end', 'normal'
  ],
  'align-self': [
    'auto', 'stretch', 'flex-start', 'flex-end', 'center', 'baseline',
    'start', 'end', 'self-start', 'self-end', 'normal'
  ],
  'align-content': [
    'stretch', 'flex-start', 'flex-end', 'center', 'space-between',
    'space-around', 'space-evenly', 'start', 'end', 'normal'
  ],
  'justify-content': [
    'flex-start', 'flex-end', 'center', 'space-between', 'space-around',
    'space-evenly', 'start', 'end', 'left', 'right', 'normal'
  ],
  'justify-items': [
    'stretch', 'start', 'end', 'center', 'left', 'right',
    'self-start', 'self-end', 'normal'
  ],
  'justify-self': [
    'auto', 'stretch', 'start', 'end', 'center', 'left', 'right',
    'self-start', 'self-end', 'normal'
  ],
  'text-align': [
    'left', 'right', 'center', 'justify', 'start', 'end',
    'match-parent', 'justify-all'
  ],
  'box-sizing': ['content-box', 'border-box'],
  'pointer-events': ['auto', 'none'],
  overflow: ['visible', 'hidden', 'clip', 'scroll', 'auto', 'overlay'],
  'overflow-x': ['visible', 'hidden', 'clip', 'scroll', 'auto', 'overlay'],
  'overflow-y': ['visible', 'hidden', 'clip', 'scroll', 'auto', 'overlay'],
  'white-space': ['normal', 'nowrap', 'pre', 'pre-wrap', 'pre-line', 'break-spaces'],
  'text-overflow': ['clip', 'ellipsis'],
  'word-break': ['normal', 'break-all', 'keep-all', 'break-word'],
  'overflow-wrap': ['normal', 'break-word', 'anywhere'],
  'word-wrap': ['normal', 'break-word', 'anywhere'],
  visibility: ['visible', 'hidden', 'collapse'],
  float: ['left', 'right', 'none', 'inline-start', 'inline-end'],
  clear: ['none', 'left', 'right', 'both', 'inline-start', 'inline-end'],
  'border-style': SIDE_STYLE_VALUES,
  'object-fit': ['fill', 'contain', 'cover', 'none', 'scale-down'],
  'text-transform': [
    'none', 'capitalize', 'uppercase', 'lowercase',
    'full-width', 'full-size-kana'
  ],
  'user-select': ['auto', 'text', 'none', 'contain', 'all'],
  resize: ['none', 'both', 'horizontal', 'vertical', 'block', 'inline'],
  'touch-action': [
    'auto', 'none', 'manipulation', 'pan-x', 'pan-y',
    'pan-left', 'pan-right', 'pan-up', 'pan-down', 'pinch-zoom'
  ],
  'border-collapse': ['collapse', 'separate'],
  'table-layout': ['auto', 'fixed'],
  'backface-visibility': ['visible', 'hidden'],
  'box-direction': ['normal', 'reverse'],
  'box-orient': ['horizontal', 'vertical', 'inline-axis', 'block-axis'],
  direction: ['ltr', 'rtl'],
  'writing-mode': ['horizontal-tb', 'vertical-rl', 'vertical-lr'],
  'list-style-position': ['inside', 'outside'],
  'empty-cells': ['show', 'hide'],
  'caption-side': ['top', 'bottom'],
  'column-fill': ['auto', 'balance'],
  isolation: ['auto', 'isolate'],
  'scroll-behavior': ['auto', 'smooth'],
  'mix-blend-mode': [
    'normal', 'multiply', 'screen', 'overlay', 'darken', 'lighten',
    'color-dodge', 'color-burn', 'hard-light', 'soft-light', 'difference',
    'exclusion', 'hue', 'saturation', 'color', 'luminosity', 'plus-lighter'
  ],
  'font-style': ['normal', 'italic', 'oblique']
}

for (const side of SIDES) {
  VALUE_ENUMS[`border-${side}-style`] = SIDE_STYLE_VALUES
}
VALUE_ENUMS['background-blend-mode'] = VALUE_ENUMS['mix-blend-mode']

const VENDOR_PREFIX_RE = /^-(?:webkit|moz|ms|o)-/
const PROP_NAME_RE = /^(?:--|-?[a-zA-Z])[a-zA-Z0-9-]*$/
const GLOBAL_VALUE_KEYWORDS = new Set([
  'inherit', 'initial', 'unset', 'revert', 'revert-layer'
])

// 把注释替换成等长空白（保留换行），行号与原文一致。
function blankComments(source) {
  return String(source || '').replace(/\/\*[\s\S]*?\*\//g, comment =>
    comment.replace(/[^\n]/g, ' ')
  )
}

function lineAt(text, index) {
  let line = 1
  for (let i = 0; i < index && i < text.length; i++) {
    if (text.charCodeAt(i) === 10) line++
  }
  return line
}

function normalizePropertyName(prop) {
  const lower = String(prop || '').toLowerCase()
  if (lower.startsWith('--')) return lower
  return lower.replace(VENDOR_PREFIX_RE, '')
}

function isValidProperty(prop) {
  const raw = String(prop || '').toLowerCase()
  if (!PROP_NAME_RE.test(raw)) return false
  if (raw.startsWith('--')) return true
  if (KNOWN_PROPERTIES.has(raw)) return true
  const stripped = raw.replace(VENDOR_PREFIX_RE, '')
  return stripped !== raw && KNOWN_PROPERTIES.has(stripped)
}

// 解析 WXSS 源码里的声明（跳过选择器、注释、@规则头；支持字符串/括号内的分号与冒号）。
// 返回 [{ prop, value, line }]。
function extractDeclarations(source) {
  const text = blankComments(source)
  const declarations = []
  let depth = 0
  let segStart = 0
  let quote = ''
  let paren = 0

  const flush = end => {
    if (depth <= 0) return
    const raw = text.slice(segStart, end)
    const lead = raw.length - raw.trimStart().length
    const trimmed = raw.trim()
    if (!trimmed || trimmed.startsWith('@')) return
    const colon = trimmed.indexOf(':')
    if (colon <= 0) return
    const prop = trimmed.slice(0, colon).trim()
    const value = trimmed.slice(colon + 1).trim()
    if (!PROP_NAME_RE.test(prop) || !value) return
    declarations.push({ prop, value, line: lineAt(text, segStart + lead) })
  }

  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (quote) {
      if (ch === '\\') {
        i++
      } else if (ch === quote) {
        quote = ''
      }
      continue
    }
    if (ch === '"' || ch === "'") {
      quote = ch
      continue
    }
    if (ch === '(') {
      paren++
      continue
    }
    if (ch === ')') {
      paren = Math.max(0, paren - 1)
      continue
    }
    if (paren > 0) continue
    if (ch === '{') {
      depth++
      segStart = i + 1
      continue
    }
    if (ch === '}' || ch === ';') {
      flush(i)
      if (ch === '}') depth = Math.max(0, depth - 1)
      segStart = i + 1
    }
  }
  return declarations
}

function checkValue(prop, value) {
  const cleaned = String(value || '').replace(/!\s*important\s*$/i, '').trim()
  if (!cleaned) return null
  if (/\{\{|var\(|env\(|calc\(|constant\(/i.test(cleaned)) return null
  const lower = cleaned.toLowerCase()
  if (GLOBAL_VALUE_KEYWORDS.has(lower)) return null
  const base = normalizePropertyName(prop)
  if (base === 'font-weight') {
    if (/^\d{1,4}$/.test(lower)) return null
    const keywords = ['normal', 'bold', 'bolder', 'lighter']
    return keywords.indexOf(lower) > -1
      ? null
      : `font-weight 的取值 "${value}" 不是合法关键字或数字`
  }
  const allowed = VALUE_ENUMS[base]
  if (!allowed) return null
  // 多关键字（safe center / underline dotted 等复合写法）不做枚举校验
  if (/\s/.test(lower)) return null
  if (allowed.indexOf(lower) > -1) return null
  return `${base} 的取值 "${value}" 不是合法关键字`
}

function checkDeclarations(declarations) {
  const problems = []
  for (const decl of declarations) {
    if (decl.prop.startsWith('--')) continue
    if (!isValidProperty(decl.prop)) {
      problems.push(`第 ${decl.line} 行属性名 "${decl.prop}" 不是有效的 CSS 属性`)
      continue
    }
    const valueProblem = checkValue(decl.prop, decl.value)
    if (valueProblem) {
      problems.push(`第 ${decl.line} 行 ${valueProblem}`)
    }
  }
  return problems
}

function checkWxssDeclarations(source) {
  return checkDeclarations(extractDeclarations(source))
}

// 提取 WXML 内联 style 属性里的静态声明；含 {{}} 的属性名/取值跳过枚举校验。
function extractInlineStyleDeclarations(wxmlSource) {
  const text = String(wxmlSource || '').replace(/<!--[\s\S]*?-->/g, comment =>
    comment.replace(/[^\n]/g, ' ')
  )
  const declarations = []
  const attrRe = /\sstyle\s*=\s*(?:"([^"]*)"|'([^']*)')/g
  let match
  while ((match = attrRe.exec(text))) {
    const attrStart = match.index
    const rawValue = match[1] !== undefined ? match[1] : match[2] || ''
    if (!rawValue.trim()) continue
    let quote = ''
    let brace = 0
    let paren = 0
    let segStart = 0
    const flush = end => {
      const raw = rawValue.slice(segStart, end)
      const leadInAttr = raw.length - raw.trimStart().length
      const trimmed = raw.trim()
      if (!trimmed) return
      const colon = trimmed.indexOf(':')
      if (colon <= 0) return
      const prop = trimmed.slice(0, colon).trim()
      const value = trimmed.slice(colon + 1).trim()
      // 属性名是动态拼出来的才跳过；取值含 {{}} 时由 checkValue 跳过枚举校验
      if (prop.indexOf('{{') > -1 || prop.indexOf('}}') > -1) return
      if (!PROP_NAME_RE.test(prop) || !value) return
      declarations.push({
        prop,
        value,
        line: lineAt(text, attrStart + segStart + leadInAttr)
      })
    }
    for (let i = 0; i < rawValue.length; i++) {
      const ch = rawValue[i]
      if (quote) {
        if (ch === '\\') i++
        else if (ch === quote) quote = ''
        continue
      }
      if (ch === '"' || ch === "'") {
        quote = ch
        continue
      }
      if (ch === '{' && rawValue[i + 1] === '{') {
        brace++
        i++
        continue
      }
      if (ch === '}' && rawValue[i + 1] === '}') {
        brace = Math.max(0, brace - 1)
        i++
        continue
      }
      if (brace > 0) continue
      if (ch === '(') {
        paren++
        continue
      }
      if (ch === ')') {
        paren = Math.max(0, paren - 1)
        continue
      }
      if (paren > 0) continue
      if (ch === ';') {
        flush(i)
        segStart = i + 1
      }
    }
    flush(rawValue.length)
  }
  return declarations
}

function checkInlineStyleDeclarations(wxmlSource) {
  return checkDeclarations(extractInlineStyleDeclarations(wxmlSource))
}

module.exports = {
  KNOWN_PROPERTIES,
  VALUE_ENUMS,
  isValidProperty,
  extractDeclarations,
  extractInlineStyleDeclarations,
  checkWxssDeclarations,
  checkInlineStyleDeclarations
}
