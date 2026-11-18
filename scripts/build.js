#!/usr/bin/env node
/* 构建期可部署性检查：类型检查 + 小程序结构校验（app.json 页面文件、
   云函数结构、project.config 根路径）。摘要写入 .tmp/build-summary.json。 */
const { execFileSync } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')

const ROOT = path.resolve(__dirname, '..')
const problems = []
function check(cond, message) {
  if (!cond) problems.push(message)
}

try {
  execFileSync(
    process.execPath,
    [path.join(ROOT, 'node_modules/typescript/bin/tsc'), '--noEmit'],
    { cwd: ROOT, stdio: 'pipe' }
  )
} catch (err) {
  const out = err.stdout ? err.stdout.toString() : String(err)
  problems.push('typecheck failed: ' + out.slice(0, 800))
}

const appJson = JSON.parse(
  fs.readFileSync(path.join(ROOT, 'miniprogram/app.json'), 'utf8')
)
for (const page of appJson.pages || []) {
  for (const ext of ['.ts', '.wxml']) {
    check(
      fs.existsSync(path.join(ROOT, 'miniprogram', page + ext)),
      'missing page file: ' + page + ext
    )
  }
}

const cloudRoot = path.join(ROOT, 'cloudfunctions')
if (fs.existsSync(cloudRoot)) {
  for (const name of fs.readdirSync(cloudRoot)) {
    const dir = path.join(cloudRoot, name)
    if (!fs.statSync(dir).isDirectory()) continue
    for (const file of ['package.json', 'index.js']) {
      check(
        fs.existsSync(path.join(dir, file)),
        'cloudfunctions/' + name + ' missing ' + file
      )
    }
  }
}

const projectConfig = JSON.parse(
  fs.readFileSync(path.join(ROOT, 'project.config.json'), 'utf8')
)
check(
  projectConfig.miniprogramRoot === 'miniprogram/',
  'project.config.json miniprogramRoot should be miniprogram/'
)

const summary = {
  ok: problems.length === 0,
  pages: (appJson.pages || []).length,
  problems,
  generatedAt: new Date().toISOString(),
}
const outDir = path.join(ROOT, '.tmp')
fs.mkdirSync(outDir, { recursive: true })
fs.writeFileSync(
  path.join(outDir, 'build-summary.json'),
  JSON.stringify(summary, null, 2) + '\n',
  'utf8'
)
console.log(
  JSON.stringify({
    ok: summary.ok,
    pages: summary.pages,
    problems: summary.problems.slice(0, 10),
  })
)
if (!summary.ok) process.exit(1)
