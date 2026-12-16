/**
 * WXML 组件引用与 app.json tabBar 配置的静态校验纯函数
 * （供 scripts/check-project.js 与单测共用）：
 * - WXML 里使用的非内置标签必须是自定义组件，且在当前页面/组件 json 的
 *   usingComponents 或 app.json 全局 usingComponents 中声明过，
 *   否则小程序会静默渲染成空节点（常见于拼错组件名或新页面漏写声明）。
 * - tabBar.list 的 pagePath 必须在 app.json 的 pages 中注册、不重复，
 *   iconPath / selectedIconPath 指定的图标文件必须存在。
 */

const BUILTIN_TAGS = new Set([
  'view',
  'text',
  'image',
  'button',
  'block',
  'slot',
  'template',
  'import',
  'include',
  'wxs',
  'input',
  'textarea',
  'label',
  'form',
  'picker',
  'picker-view',
  'picker-view-column',
  'switch',
  'checkbox',
  'checkbox-group',
  'radio',
  'radio-group',
  'slider',
  'scroll-view',
  'swiper',
  'swiper-item',
  'navigator',
  'canvas',
  'icon',
  'progress',
  'rich-text',
  'movable-area',
  'movable-view',
  'cover-view',
  'cover-image',
  'audio',
  'video',
  'camera',
  'live-player',
  'live-pusher',
  'map',
  'web-view',
  'ad',
  'ad-custom',
  'official-account',
  'open-data',
  'editor',
  'keyboard-accessory',
  'match-media',
  'page-container',
  'share-element',
  'page-meta',
  'navigation-bar',
  'root-portal',
  'grid-view',
  'list-view',
  'sticky-header',
  'sticky-section',
  'functional-page-navigator'
])

function stripComments(source) {
  return String(source || '').replace(/<!--[\s\S]*?-->/g, '')
}

// 提取 WXML 中使用的自定义组件标签（去重、保持出现顺序）。
// 标签名后必须紧跟空白 / 闭合符，避免把 {{a<b}} 这类表达式里的 `<` 误判成标签。
function extractCustomTags(source) {
  const text = stripComments(source)
  const re = /<([a-zA-Z][a-zA-Z0-9-]*)(?=[\s/>])/g
  const seen = {}
  const tags = []
  let match
  while ((match = re.exec(text))) {
    const name = match[1]
    if (BUILTIN_TAGS.has(name) || seen[name]) {
      continue
    }
    seen[name] = true
    tags.push(name)
  }
  return tags
}

function normalizeDeclared(declared) {
  if (!declared) {
    return new Set()
  }
  if (Array.isArray(declared)) {
    return new Set(declared)
  }
  if (typeof declared === 'object') {
    if (typeof declared.has === 'function' && typeof declared.add === 'function') {
      return declared
    }
    return new Set(Object.keys(declared))
  }
  return new Set()
}

// declared 可以是 usingComponents 对象本身，也可以是组件名数组/Set。
function checkCustomTags(source, declared) {
  const set = normalizeDeclared(declared)
  return extractCustomTags(source)
    .filter(tag => !set.has(tag))
    .map(tag => `<${tag}> 未在 usingComponents 中声明`)
}

// fileExists(relPath)：相对 miniprogram 根目录的路径是否存在，可选。
function checkTabBar(tabBar, pages, fileExists) {
  const problems = []
  if (!tabBar) {
    return problems
  }
  const list = tabBar.list
  if (!Array.isArray(list) || !list.length) {
    problems.push('app.json tabBar.list 必须是非空数组')
    return problems
  }
  if (list.length < 2 || list.length > 5) {
    problems.push(`app.json tabBar.list 数量必须在 2~5 之间（当前 ${list.length}）`)
  }
  const pageSet = new Set(Array.isArray(pages) ? pages : [])
  const seen = {}
  list.forEach((item, index) => {
    const at = `app.json tabBar.list[${index}]`
    if (!item || typeof item !== 'object') {
      problems.push(`${at} 配置不合法`)
      return
    }
    const pagePath = item.pagePath
    if (!pagePath || typeof pagePath !== 'string') {
      problems.push(`${at} 缺少 pagePath`)
    } else if (!pageSet.has(pagePath)) {
      problems.push(`${at} 的 pagePath 未在 app.json pages 注册: ${pagePath}`)
    } else if (seen[pagePath]) {
      problems.push(`${at} 的 pagePath 重复: ${pagePath}`)
    } else {
      seen[pagePath] = true
    }
    ;['iconPath', 'selectedIconPath'].forEach(field => {
      const value = item[field]
      if (!value || typeof fileExists !== 'function') {
        return
      }
      const rel = String(value).replace(/^\//, '')
      if (!fileExists(rel)) {
        problems.push(`${at} 的 ${field} 文件不存在: ${value}`)
      }
    })
  })
  return problems
}

module.exports = {
  BUILTIN_TAGS,
  extractCustomTags,
  checkCustomTags,
  checkTabBar
}
