import { test } from 'node:test'
import assert from 'node:assert/strict'

declare const require: any
declare const __dirname: string

const fs = require('fs')
const path = require('path')
const ROOT = path.resolve(__dirname, '..', '..')
const subscribeRefs = require('../../scripts/subscribe-refs')

const ID_A = 'PULu2vsaJn2Ud9LwtWtCr5OdtZUJRAQBWo-AJiQ9wy0'
const ID_B = 'sUm9QOzqcjtl7gQCiU1c3tV0yB2C-CZhfrW1aqRvzC0'

function clientConfig(overrides: Record<string, string> = {}): string {
  const ids: Record<string, string> = {
    TEMPLATE_ORDER_STATUS: ID_A,
    TEMPLATE_NEW_ORDER: ID_B,
    ...overrides
  }
  return [
    "export const CLOUD_ENV = 'cloud1-4g3807gje81e048a'",
    "export const USE_CLOUD = true",
    `export const TEMPLATE_ORDER_STATUS =\n  '${ids.TEMPLATE_ORDER_STATUS}'`,
    `export const TEMPLATE_NEW_ORDER =\n  '${ids.TEMPLATE_NEW_ORDER}'`,
    ''
  ].join('\n')
}

function cloudTemplates(overrides: Record<string, string> = {}): string {
  const ids: Record<string, string> = {
    ORDER_STATUS_TEMPLATE_ID: ID_A,
    NEW_ORDER_TEMPLATE_ID: ID_B,
    ...overrides
  }
  return [
    `const NEW_ORDER_TEMPLATE_ID = '${ids.NEW_ORDER_TEMPLATE_ID}'`,
    `const ORDER_STATUS_TEMPLATE_ID =\n  '${ids.ORDER_STATUS_TEMPLATE_ID}'`,
    "const MINIPROGRAM_STATE = 'developer'",
    'function newOrderData(order) {',
    '  return {',
    '    thing11: { value: summary(order.items) },',
    '    number2: { value: orderNoNumber(order.no) },',
    "    amount3: { value: '¥' + orderAmount(order.amount).toFixed(2) },",
    '    thing4: {',
    "      value: clipCodePoints(oneLine(order.note), 20) || '没有备注'",
    '    },',
    '    time36: { value: formatTime(order.createdAt) }',
    '  }',
    '}',
    'function orderStatusData(order) {',
    '  return {',
    '    thing1: { value: summary(order.items) },',
    "    phrase2: { value: '已出锅' },",
    "    character_string6: { value: String(order.no || '-') },",
    '    time16: { value: formatTime(Date.now()) },',
    "    thing5: { value: '趁热吃，饭在等你' }",
    '  }',
    '}',
    'module.exports = {',
    '  NEW_ORDER_TEMPLATE_ID,',
    '  ORDER_STATUS_TEMPLATE_ID,',
    '  MINIPROGRAM_STATE,',
    '  newOrderData,',
    '  orderStatusData',
    '}',
    ''
  ].join('\n')
}

function cloudIndex(): string {
  return [
    "const tpl = require('./templates')",
    'async function createOrder() {',
    '  if (tpl.NEW_ORDER_TEMPLATE_ID) {',
    '    const data = tpl.newOrderData(order)',
    '    await sendSubscribe(',
    '      adminOpenid,',
    '      tpl.NEW_ORDER_TEMPLATE_ID,',
    "      'pages/kitchen/index',",
    '      data',
    '    )',
    '  }',
    '}',
    'async function updateOrderStatus() {',
    "  if (status === 'ready' && tpl.ORDER_STATUS_TEMPLATE_ID) {",
    '    await sendSubscribe(',
    '      order._openid,',
    '      tpl.ORDER_STATUS_TEMPLATE_ID,',
    "      'pages/order-detail/index?id=' + id,",
    '      tpl.orderStatusData(Object.assign({}, order))',
    '    )',
    '  }',
    '}',
    'async function sendSubscribe(touser, templateId, page, data) {',
    '  await cloud.openapi.subscribeMessage.send({ touser, templateId, page, data, miniprogramState: tpl.MINIPROGRAM_STATE })',
    '}',
    ''
  ].join('\n')
}

function checkoutPage(): string {
  return [
    "import { TEMPLATE_ORDER_STATUS } from '../../config'",
    'async function submit() {',
    '  if (TEMPLATE_ORDER_STATUS) {',
    '    await wx.requestSubscribeMessage({',
    '      tmplIds: [TEMPLATE_ORDER_STATUS]',
    '    })',
    '  }',
    '}',
    ''
  ].join('\n')
}

function kitchenPage(): string {
  return [
    "import { TEMPLATE_NEW_ORDER } from '../../config'",
    'async function onSubscribeNotice() {',
    '  const res = await wx.requestSubscribeMessage({',
    '    tmplIds: [TEMPLATE_NEW_ORDER]',
    '  })',
    "  const accepted = !!(res && res[TEMPLATE_NEW_ORDER] === 'accept')",
    '  return accepted',
    '}',
    ''
  ].join('\n')
}

function detailPage(tmpl = 'TEMPLATE_ORDER_STATUS', acceptKey = 'TEMPLATE_ORDER_STATUS'): string {
  return [
    `import { ${tmpl} } from '../../config'`,
    'async function onSubscribeReady() {',
    '  const res = await wx.requestSubscribeMessage({',
    `    tmplIds: [${tmpl}]`,
    '  })',
    `  const accepted = !!(res[${acceptKey}] === 'accept')`,
    '  return accepted',
    '}',
    ''
  ].join('\n')
}

function pages(): Record<string, string> {
  return {
    'pages/checkout/index.ts': checkoutPage(),
    'pages/kitchen/index.ts': kitchenPage(),
    'pages/order-detail/index.ts': detailPage()
  }
}

test('checkTemplateIds 两侧模板 ID 一致时通过，无提示', () => {
  const result = subscribeRefs.checkTemplateIds(clientConfig(), cloudTemplates())
  assert.deepEqual(result.problems, [])
  assert.deepEqual(result.warnings, [])
})

test('checkTemplateIds 不一致 / 单侧为空报错，双空只给提示', () => {
  const mismatch = subscribeRefs.checkTemplateIds(
    clientConfig(),
    cloudTemplates({ ORDER_STATUS_TEMPLATE_ID: ID_B })
  )
  assert.ok(
    mismatch.problems.some(
      (p: string) =>
        p.includes('TEMPLATE_ORDER_STATUS') &&
        p.includes('ORDER_STATUS_TEMPLATE_ID') &&
        p.includes('不一致')
    ),
    JSON.stringify(mismatch.problems)
  )

  const clientEmpty = subscribeRefs.checkTemplateIds(
    clientConfig({ TEMPLATE_NEW_ORDER: '' }),
    cloudTemplates()
  )
  assert.ok(
    clientEmpty.problems.some(
      (p: string) => p.includes('TEMPLATE_NEW_ORDER') && p.includes('为空')
    )
  )

  const cloudEmpty = subscribeRefs.checkTemplateIds(
    clientConfig(),
    cloudTemplates({ NEW_ORDER_TEMPLATE_ID: '' })
  )
  assert.ok(
    cloudEmpty.problems.some(
      (p: string) => p.includes('NEW_ORDER_TEMPLATE_ID') && p.includes('为空')
    )
  )

  const bothEmpty = subscribeRefs.checkTemplateIds(
    clientConfig({ TEMPLATE_ORDER_STATUS: '', TEMPLATE_NEW_ORDER: '' }),
    cloudTemplates({ ORDER_STATUS_TEMPLATE_ID: '', NEW_ORDER_TEMPLATE_ID: '' })
  )
  assert.deepEqual(bothEmpty.problems, [])
  assert.equal(bothEmpty.warnings.length, 2)
  assert.ok(bothEmpty.warnings.every((w: string) => w.includes('关闭')))
})

test('checkTemplateIds 缺常量、非字面量、格式非法分别报错', () => {
  const missing = subscribeRefs.checkTemplateIds(
    "export const TEMPLATE_ORDER_STATUS = '" + ID_A + "'\n",
    cloudTemplates()
  )
  assert.ok(
    missing.problems.some(
      (p: string) => p.includes('config.ts') && p.includes('TEMPLATE_NEW_ORDER')
    )
  )
  assert.equal(
    missing.problems.some(
      (p: string) => p.includes('templates.js') && p.includes('缺少')
    ),
    false
  )

  const dynamic = subscribeRefs.checkTemplateIds(
    "export const TEMPLATE_ORDER_STATUS = getEnv()\nexport const TEMPLATE_NEW_ORDER = '" + ID_B + "'\n",
    cloudTemplates()
  )
  assert.ok(
    dynamic.problems.some(
      (p: string) => p.includes('TEMPLATE_ORDER_STATUS') && p.includes('不是字符串字面量')
    )
  )

  const badFormat = subscribeRefs.checkTemplateIds(
    clientConfig({ TEMPLATE_ORDER_STATUS: 'short', TEMPLATE_NEW_ORDER: 'short' }),
    cloudTemplates({ ORDER_STATUS_TEMPLATE_ID: 'short', NEW_ORDER_TEMPLATE_ID: 'short' })
  )
  assert.ok(
    badFormat.problems.some(
      (p: string) => p.includes('"short"') && p.includes('格式')
    )
  )
})

test('findStringConst 支持多行赋值、类型注解，忽略注释里的假声明', () => {
  const source = [
    '// const TEMPLATE_ORDER_STATUS = "commented-out-id-1234567890"',
    '/* export const TEMPLATE_NEW_ORDER = "also-commented-1234567890" */',
    "export const TEMPLATE_ORDER_STATUS: string =",
    `  '${ID_A}'`,
    `export const TEMPLATE_NEW_ORDER = '${ID_B}'`,
    ''
  ].join('\n')
  const masked = subscribeRefs.maskComments(source)
  const order = subscribeRefs.findStringConst(masked, 'TEMPLATE_ORDER_STATUS')
  assert.equal(order.found, true)
  assert.equal(order.literal, true)
  assert.equal(order.value, ID_A)
  const news = subscribeRefs.findStringConst(masked, 'TEMPLATE_NEW_ORDER')
  assert.equal(news.value, ID_B)
  // 只存在注释里的声明不应被识别为赋值
  const onlyComment = subscribeRefs.maskComments(
    '// const TEMPLATE_ORDER_STATUS = "commented-out-id-1234567890"\n'
  )
  assert.equal(
    subscribeRefs.findStringConst(onlyComment, 'TEMPLATE_ORDER_STATUS').found,
    false
  )
})

test('checkCloudTemplateExports 校验 tpl 引用与导出互相对应', () => {
  const ok = subscribeRefs.checkCloudTemplateExports(cloudIndex(), cloudTemplates())
  assert.deepEqual(ok.problems, [])
  assert.deepEqual(ok.warnings, [])

  const missingExport = subscribeRefs.checkCloudTemplateExports(
    cloudIndex() + '\nasync function extra() { return tpl.notExported }\n',
    cloudTemplates()
  )
  assert.ok(
    missingExport.problems.some(
      (p: string) => p.includes('tpl.notExported') && p.includes('未导出')
    )
  )

  const deadExport = subscribeRefs.checkCloudTemplateExports(
    cloudIndex(),
    cloudTemplates().replace(
      '  orderStatusData',
      '  orderStatusData,\n  unusedHelper: 1'
    )
  )
  assert.ok(
    deadExport.problems.some(
      (p: string) => p.includes('unusedHelper') && p.includes('死导出')
    )
  )

  const destructured = subscribeRefs.checkCloudTemplateExports(
    "const { MINIPROGRAM_STATE, NEW_ORDER_TEMPLATE_ID, ORDER_STATUS_TEMPLATE_ID, newOrderData, orderStatusData } = require('./templates')\n" +
      cloudIndex().replace("const tpl = require('./templates')\n", ''),
    cloudTemplates()
  )
  // 仍有 tpl.MINIPROGRAM_STATE 等引用未解析，但不应报导出缺失（解构名都算已引用）
  assert.equal(
    destructured.problems.some((p: string) => p.includes('死导出')),
    false
  )

  const noRequire = subscribeRefs.checkCloudTemplateExports(
    'async function f() { return tpl.NEW_ORDER_TEMPLATE_ID }\n',
    cloudTemplates()
  )
  assert.ok(
    noRequire.problems.some(
      (p: string) => p.includes('没有 const tpl = require') || p.includes('死导出')
    )
  )
})

test('checkSendSubscribePairing 识别数据构造函数与模板 ID 配对，变量回溯生效', () => {
  const ok = subscribeRefs.checkSendSubscribePairing(cloudIndex())
  assert.deepEqual(ok.problems, [])
  assert.deepEqual(ok.warnings, [])
  assert.equal(ok.calls, 2)
  assert.deepEqual(ok.dataFunctions, ['newOrderData', 'orderStatusData'])

  const swapped = cloudIndex().replace(
    '      tpl.NEW_ORDER_TEMPLATE_ID,\n',
    '      tpl.ORDER_STATUS_TEMPLATE_ID,\n'
  )
  const bad = subscribeRefs.checkSendSubscribePairing(swapped)
  assert.ok(
    bad.problems.some(
      (p: string) => p.includes('newOrderData') && p.includes('ORDER_STATUS_TEMPLATE_ID')
    ),
    JSON.stringify(bad.problems)
  )

  // 变量不是 tpl 函数调用时只给提示不报错
  const opaque = subscribeRefs.checkSendSubscribePairing(
    [
      "const tpl = require('./templates')",
      'async function f() {',
      '  const data = buildData()',
      '  await sendSubscribe(openid, tpl.NEW_ORDER_TEMPLATE_ID, "pages/x", data)',
      '}',
      ''
    ].join('\n')
  )
  assert.deepEqual(opaque.problems, [])
  assert.ok(opaque.warnings.length > 0)
})

test('checkSubscribeDataFields 校验字段名格式、value 包装与重复键', () => {
  const ok = subscribeRefs.checkSubscribeDataFields(cloudTemplates(), [
    'newOrderData',
    'orderStatusData'
  ])
  assert.deepEqual(ok.problems, [])

  const badKey = subscribeRefs.checkSubscribeDataFields(
    cloudTemplates().replace('thing1: { value: summary(order.items) }', "title1: { value: summary(order.items) }"),
    ['orderStatusData']
  )
  assert.ok(
    badKey.problems.some(
      (p: string) => p.includes('title1') && p.includes('格式')
    )
  )

  const noIndex = subscribeRefs.checkSubscribeDataFields(
    cloudTemplates().replace('thing1: { value: summary(order.items) }', "thing: { value: summary(order.items) }"),
    ['orderStatusData']
  )
  assert.ok(
    noIndex.problems.some((p: string) => p.includes('"thing"') && p.includes('格式'))
  )

  const noValue = subscribeRefs.checkSubscribeDataFields(
    cloudTemplates().replace(
      "phrase2: { value: '已出锅' }",
      "phrase2: '已出锅'"
    ),
    ['orderStatusData']
  )
  assert.ok(
    noValue.problems.some(
      (p: string) => p.includes('phrase2') && p.includes('value')
    )
  )

  const duplicate = subscribeRefs.checkSubscribeDataFields(
    cloudTemplates().replace(
      "time16: { value: formatTime(Date.now()) },",
      "time16: { value: formatTime(Date.now()) },\n    time16: { value: formatTime(Date.now()) },"
    ),
    ['orderStatusData']
  )
  assert.ok(
    duplicate.problems.some(
      (p: string) => p.includes('time16') && p.includes('重复')
    )
  )

  const missingFn = subscribeRefs.checkSubscribeDataFields(cloudTemplates(), [
    'noSuchData'
  ])
  assert.ok(
    missingFn.problems.some((p: string) => p.includes('noSuchData'))
  )
})

test('checkClientSubscribeCalls 通过正规页面，拦截字面量 / 未知常量 / 错配 KEY / 死常量', () => {
  const ok = subscribeRefs.checkClientSubscribeCalls(clientConfig(), pages())
  assert.deepEqual(ok.problems, [])
  assert.deepEqual(ok.warnings, [])

  const literal = subscribeRefs.checkClientSubscribeCalls(clientConfig(), {
    ...pages(),
    'pages/checkout/index.ts': checkoutPage().replace(
      'tmplIds: [TEMPLATE_ORDER_STATUS]',
      `tmplIds: ['${ID_A}']`
    )
  })
  assert.ok(
    literal.problems.some(
      (p: string) => p.includes('checkout') && p.includes('字符串字面量')
    )
  )

  const unknown = subscribeRefs.checkClientSubscribeCalls(clientConfig(), {
    ...pages(),
    'pages/kitchen/index.ts': kitchenPage().replace(
      'tmplIds: [TEMPLATE_NEW_ORDER]',
      'tmplIds: [OTHER_TEMPLATE]'
    )
  })
  assert.ok(
    unknown.problems.some((p: string) => p.includes('OTHER_TEMPLATE'))
  )

  const missingIds = subscribeRefs.checkClientSubscribeCalls(clientConfig(), {
    ...pages(),
    'pages/checkout/index.ts': [
      "import { TEMPLATE_ORDER_STATUS } from '../../config'",
      'async function submit() {',
      '  await wx.requestSubscribeMessage({})',
      '}'
    ].join('\n')
  })
  assert.ok(
    missingIds.problems.some((p: string) => p.includes('tmplIds'))
  )

  const mismatchKey = subscribeRefs.checkClientSubscribeCalls(clientConfig(), {
    ...pages(),
    'pages/order-detail/index.ts': detailPage(
      'TEMPLATE_ORDER_STATUS',
      'TEMPLATE_NEW_ORDER'
    )
  })
  assert.ok(
    mismatchKey.problems.some(
      (p: string) => p.includes('res[TEMPLATE_NEW_ORDER]') && p.includes('不一致')
    )
  )

  const deadConst = subscribeRefs.checkClientSubscribeCalls(clientConfig(), {
    'pages/checkout/index.ts': checkoutPage()
  })
  assert.ok(
    deadConst.problems.some(
      (p: string) => p.includes('TEMPLATE_NEW_ORDER') && p.includes('拉起授权')
    )
  )
})

test('checkSubscribeConsistency 整体通过合法夹具，任一处漂移均报错', () => {
  const ok = subscribeRefs.checkSubscribeConsistency({
    clientConfigSource: clientConfig(),
    cloudTemplatesSource: cloudTemplates(),
    cloudIndexSource: cloudIndex(),
    pageSources: pages()
  })
  assert.deepEqual(ok.problems, [])
  assert.deepEqual(ok.warnings, [])
  assert.deepEqual(ok.dataFunctions, ['newOrderData', 'orderStatusData'])

  const drift = subscribeRefs.checkSubscribeConsistency({
    clientConfigSource: clientConfig({
      TEMPLATE_ORDER_STATUS: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA'
    }),
    cloudTemplatesSource: cloudTemplates(),
    cloudIndexSource: cloudIndex(),
    pageSources: pages()
  })
  assert.ok(drift.problems.some((p: string) => p.includes('不一致')))
})

test('真实仓库数据：订阅消息一致性检查通过，探针改动可被检出', () => {
  const clientConfigSource = fs.readFileSync(
    path.join(ROOT, 'miniprogram', 'config.ts'),
    'utf8'
  )
  const cloudTemplatesSource = fs.readFileSync(
    path.join(ROOT, 'cloudfunctions', 'api', 'templates.js'),
    'utf8'
  )
  const cloudIndexSource = fs.readFileSync(
    path.join(ROOT, 'cloudfunctions', 'api', 'index.js'),
    'utf8'
  )
  const pageSources: Record<string, string> = {}
  const miniprogramRoot = path.join(ROOT, 'miniprogram')
  const walk = (dir: string) => {
    for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, item.name)
      if (item.isDirectory()) {
        walk(full)
        continue
      }
      if (!full.endsWith('.ts') || full.endsWith('.d.ts')) {
        continue
      }
      const rel = path.relative(miniprogramRoot, full).replace(/\\/g, '/')
      if (rel === 'config.ts') {
        continue
      }
      pageSources[rel] = fs.readFileSync(full, 'utf8')
    }
  }
  walk(miniprogramRoot)

  const result = subscribeRefs.checkSubscribeConsistency({
    clientConfigSource,
    cloudTemplatesSource,
    cloudIndexSource,
    pageSources
  })
  assert.deepEqual(result.problems, [])
  assert.deepEqual(result.warnings, [])
  assert.deepEqual(result.dataFunctions, ['newOrderData', 'orderStatusData'])

  // 探针 1：客户端模板 ID 改一个字符应报不一致
  const idMatch = /TEMPLATE_ORDER_STATUS\s*=\s*'([^']+)'/.exec(clientConfigSource)
  assert.ok(idMatch)
  const tamperedClient = clientConfigSource.replace(
    idMatch[1],
    idMatch[1].slice(0, -1) + 'X'
  )
  const drift = subscribeRefs.checkSubscribeConsistency({
    clientConfigSource: tamperedClient,
    cloudTemplatesSource,
    cloudIndexSource,
    pageSources
  })
  assert.ok(
    drift.problems.some(
      (p: string) => p.includes('TEMPLATE_ORDER_STATUS') && p.includes('不一致')
    )
  )

  // 探针 2：云端数据字段名改错应报字段格式错误
  const tamperedTemplates = cloudTemplatesSource.replace(
    'thing1: { value:',
    'title1: { value:'
  )
  const fieldProbe = subscribeRefs.checkSubscribeConsistency({
    clientConfigSource,
    cloudTemplatesSource: tamperedTemplates,
    cloudIndexSource,
    pageSources
  })
  assert.ok(
    fieldProbe.problems.some(
      (p: string) => p.includes('title1') && p.includes('格式')
    )
  )
})
