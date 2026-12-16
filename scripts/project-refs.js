/**
 * 项目引用一致性的纯函数（供 scripts/check-project.js 与单测共用）：
 * - 源码里的页面路由字面量（'/pages/xxx/yyy'）必须在 app.json 的 pages 中注册，
 *   否则 navigateTo / redirectTo 等跳转静默失败。
 * - 客户端 api.ts 与演示服务 demo.ts 的导出动作需一一对应（含少量已知别名），
 *   否则演示模式下某个功能会直接 undefined 崩溃。
 */

const PAGE_ROUTE_RE = /['"`](\/pages\/[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_-]+)*)/g

// 去掉块注释与整行注释，避免注释里的示例路由被误判；字符串字面量内的内容不动。
function stripComments(source) {
  return String(source || '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/^[ \t]*\/\/.*$/gm, '')
}

// 提取源码中引用的页面路由（去重、按出现顺序，已去掉 ?query 与首尾引号）。
function extractPageRoutes(source) {
  const text = stripComments(source)
  const routes = []
  const seen = {}
  let match
  while ((match = PAGE_ROUTE_RE.exec(text))) {
    let route = match[1].replace(/\/+$/, '')
    if (!route || seen[route]) {
      continue
    }
    seen[route] = true
    routes.push(route)
  }
  return routes
}

// files: [{ rel, source }]，pages: app.json 的 pages 数组（不以 / 开头）。
function findUnknownRoutes(files, pages) {
  const known = {}
  for (const page of pages || []) {
    known[String(page).replace(/^\//, '')] = true
  }
  const problems = []
  for (const file of files || []) {
    for (const route of extractPageRoutes(file.source)) {
      if (!known[route.replace(/^\//, '')]) {
        problems.push(`${file.rel}: 引用了未注册的页面 ${route}`)
      }
    }
  }
  return problems
}

function extractExportedFunctions(source) {
  const names = []
  const seen = {}
  const re = /^[ \t]*export\s+(?:async\s+)?function\s+([A-Za-z0-9_$]+)/gm
  let match
  while ((match = re.exec(String(source || '')))) {
    if (!seen[match[1]]) {
      seen[match[1]] = true
      names.push(match[1])
    }
  }
  return names
}

// aliases: { api 中的导出名: demo 中的导出名 }，用于命名不同的同一动作。
function checkServiceParity(apiSource, demoSource, aliases) {
  const alias = aliases || {}
  const apiNames = extractExportedFunctions(apiSource)
  const demoNames = extractExportedFunctions(demoSource)
  const demoSet = new Set(demoNames)
  const apiSet = new Set(apiNames)
  const mappedDemo = new Set(Object.values(alias).map(String))
  const problems = []
  for (const name of apiNames) {
    const expected = alias[name] !== undefined ? alias[name] : name
    if (!demoSet.has(expected)) {
      problems.push(`api 动作 ${name} 在 demo 服务中缺少对应实现`)
    }
  }
  for (const name of demoNames) {
    if (apiSet.has(name) || mappedDemo.has(name)) {
      continue
    }
    problems.push(`demo 动作 ${name} 在 api 服务中缺少对应封装`)
  }
  return problems
}

module.exports = {
  extractPageRoutes,
  findUnknownRoutes,
  extractExportedFunctions,
  checkServiceParity
}
