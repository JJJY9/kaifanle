import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  collectClosedDates,
  DEFAULT_CATEGORY_COLOR,
  mergeClosedDates,
  nextTemplateList,
  normalizeCategoryName,
  parseBusinessNumber,
  sanitizeCategoryList,
  sanitizeDeadline,
  sanitizeTemplateList
} from '../miniprogram/utils/admin-config'
import type { MenuTemplate } from '../miniprogram/services/types'

test('parseBusinessNumber：空值回落默认，合法整数原样返回', () => {
  assert.deepEqual(parseBusinessNumber('', 0, 99, 3), { ok: true, value: 3 })
  assert.deepEqual(parseBusinessNumber('   ', 0, 99, 3), {
    ok: true,
    value: 3
  })
  assert.deepEqual(parseBusinessNumber(undefined, 0, 99, 3), {
    ok: true,
    value: 3
  })
  assert.deepEqual(parseBusinessNumber('0', 0, 99, 3), { ok: true, value: 0 })
  assert.deepEqual(parseBusinessNumber('99', 0, 99, 3), {
    ok: true,
    value: 99
  })
  assert.deepEqual(parseBusinessNumber(' 200 ', 0, 99999, 0), {
    ok: true,
    value: 200
  })
})

test('parseBusinessNumber：小数、负数、超范围、非数字明确报错', () => {
  for (const raw of ['3.5', '-1', '100', 'abc', 'Infinity', NaN]) {
    const res = parseBusinessNumber(raw as any, 0, 99, 3)
    assert.equal(res.ok, false, `raw=${String(raw)}`)
    assert.equal(res.value, 3)
  }
  assert.equal(parseBusinessNumber('999999', 0, 999999, 0).ok, true)
  assert.equal(parseBusinessNumber('1000000', 0, 999999, 0).ok, false)
  assert.equal(parseBusinessNumber('100000', 0, 99999, 0).ok, false)
})

test('mergeClosedDates：窗口内按开关取值，窗口外未来休息日保留', () => {
  const options = [
    { value: '2026-12-15', closed: true },
    { value: '2026-12-16', closed: false },
    { value: '2026-12-22', closed: true }
  ]
  const merged = mergeClosedDates(
    ['2026-12-10', '2026-12-16', '2026-12-30', '2026-12-22'],
    options,
    '2026-12-15'
  )
  // 12-10 已过去丢弃；12-16 窗口内被关掉；12-30 窗口外未来保留；不重复
  assert.deepEqual(merged, ['2026-12-15', '2026-12-22', '2026-12-30'])
})

test('mergeClosedDates：非法历史值被忽略，今天正好关闭也会保留', () => {
  const options = [
    { value: '2026-12-15', closed: false },
    { value: '2026-12-16', closed: false }
  ]
  assert.deepEqual(
    mergeClosedDates(['bad', '', '2026-12-15', '2026-12-15'], options, '2026-12-15'),
    []
  )
  assert.deepEqual(mergeClosedDates([], [], '2026-12-15'), [])
})

test('collectClosedDates：页面开关覆盖加载旧值，窗口外旧休息日保留', () => {
  const options = [
    { value: '2026-12-15', closed: false },
    { value: '2026-12-16', closed: true },
    { value: '2026-12-22', closed: false }
  ]
  // 加载时 12-15/12-22 是休息日，但页面已把 12-15 取消、12-22 取消、12-16 勾上；
  // 12-30 不在当前窗口内，继续保留；非法值丢弃
  assert.deepEqual(
    collectClosedDates(options, [
      'bad',
      '',
      '2026-12-15',
      '2026-12-22',
      '2026-12-30'
    ]),
    ['2026-12-16', '2026-12-30']
  )
  assert.deepEqual(collectClosedDates([], ['2026-12-20']), ['2026-12-20'])
  assert.deepEqual(collectClosedDates([{ value: '', closed: true } as any], []), [])
  assert.deepEqual(collectClosedDates([] as any, null as any), [])
})

test('nextTemplateList：同名覆盖、新增不撞 id、每餐封顶且不动其他餐次', () => {
  const base: MenuTemplate = {
    id: 'tpl-1',
    name: '午餐模板',
    meal: 'lunch',
    dishIds: ['d01'],
    updatedAt: 100
  }
  const updated = nextTemplateList([base], {
    name: '午餐模板',
    meal: 'lunch',
    dishIds: ['d02', 'd03'],
    now: 200
  })
  assert.equal(updated.length, 1)
  assert.equal(updated[0].id, 'tpl-1')
  assert.deepEqual(updated[0].dishIds, ['d02', 'd03'])
  assert.equal(updated[0].updatedAt, 200)

  const added = nextTemplateList([base], {
    name: '晚餐模板',
    meal: 'lunch',
    dishIds: ['d01'],
    now: 100
  })
  assert.equal(added.length, 2)
  assert.notEqual(added[1].id, added[0].id)
})

test('nextTemplateList：每餐最多保留最新的 max 个，其他餐次原样保留', () => {
  const list: MenuTemplate[] = [
    { id: 'b1', name: '早餐1', meal: 'breakfast', dishIds: ['d01'], updatedAt: 900 },
    { id: 'l1', name: '午1', meal: 'lunch', dishIds: ['d01'], updatedAt: 100 },
    { id: 'l2', name: '午2', meal: 'lunch', dishIds: ['d01'], updatedAt: 200 },
    { id: 'l3', name: '午3', meal: 'lunch', dishIds: ['d01'], updatedAt: 300 }
  ]
  const next = nextTemplateList(list, {
    name: '午4',
    meal: 'lunch',
    dishIds: ['d02'],
    now: 400,
    max: 3
  })
  const lunchNames = next
    .filter(item => item.meal === 'lunch')
    .map(item => item.name)
    .sort()
  assert.deepEqual(lunchNames, ['午2', '午3', '午4'])
  assert.equal(next.some(item => item.id === 'b1'), true)
})

test('nextTemplateList：同一毫秒连续保存不产生重复 id', () => {
  let list: MenuTemplate[] = []
  list = nextTemplateList(list, {
    name: 'A',
    meal: 'lunch',
    dishIds: ['d01'],
    now: 500
  })
  list = nextTemplateList(list, {
    name: 'B',
    meal: 'lunch',
    dishIds: ['d01'],
    now: 500
  })
  assert.equal(list.length, 2)
  assert.notEqual(list[0].id, list[1].id)
})

test('normalizeCategoryName：去空白、1~8 字与服务端口径一致', () => {
  assert.deepEqual(normalizeCategoryName('  夜宵 '), {
    ok: true,
    name: '夜宵'
  })
  assert.equal(normalizeCategoryName('').ok, false)
  assert.equal(normalizeCategoryName('   ').ok, false)
  assert.equal(normalizeCategoryName(null).ok, false)
  assert.equal(normalizeCategoryName('一二三四五六七八').ok, true)
  assert.equal(normalizeCategoryName('一二三四五六七八九').ok, false)
})

test('sanitizeTemplateList：畸形模板数据清洗后不抛错', () => {
  assert.deepEqual(sanitizeTemplateList(null), [])
  assert.deepEqual(sanitizeTemplateList('oops'), [])
  assert.deepEqual(sanitizeTemplateList({ name: 'x' }), [])
  const cleaned = sanitizeTemplateList([
    null,
    'bad',
    {
      id: 't1',
      name: '  一二三四五六七八九十一二三四  ',
      meal: 'dinner',
      dishIds: ['d01', 'd01', 5, '', 'd02'],
      updatedAt: 123
    },
    { id: 't2', name: '无菜', meal: 'lunch', dishIds: 'bad', updatedAt: 1 },
    { id: 't3', name: '   ', meal: 'lunch', dishIds: ['d01'], updatedAt: 1 },
    { name: '默认值', meal: 'supper', dishIds: ['d03'], updatedAt: 'abc' }
  ])
  assert.equal(cleaned.length, 2)
  assert.equal(cleaned[0].id, 't1')
  assert.equal(cleaned[0].name, '一二三四五六七八九十一二')
  assert.equal(cleaned[0].meal, 'dinner')
  assert.deepEqual(cleaned[0].dishIds, ['d01', 'd02'])
  assert.equal(cleaned[0].updatedAt, 123)
  // 非法餐次回落午餐，非法时间归 0，缺 id 生成兜底 id
  assert.equal(cleaned[1].meal, 'lunch')
  assert.equal(cleaned[1].updatedAt, 0)
  assert.ok(cleaned[1].id.length > 0)
  // 套用前列表被清洗：nextTemplateList 拿到畸形源数据不会抛错
  const next = nextTemplateList([null as any, cleaned[0]], {
    name: '新模板',
    meal: 'lunch',
    dishIds: ['d04'],
    now: 500
  })
  assert.equal(next.length, 2)
})

test('sanitizeCategoryList：畸形分类数据清洗、去重与非法颜色回落', () => {
  assert.deepEqual(sanitizeCategoryList(null), [])
  assert.deepEqual(sanitizeCategoryList('oops'), [])
  assert.deepEqual(sanitizeCategoryList({ id: 'c1', name: 'x' }), [])
  const cleaned = sanitizeCategoryList([
    null,
    'bad',
    { id: 'c1', name: '  主食  ', color: '#FF5C8A', sort: 10 },
    { id: 'c1', name: '重复 id', color: '#2D9CFF' },
    { id: 'c2', name: '   ', color: '#2D9CFF' },
    { id: 'c3', name: '小炒', color: 'red; background:url(x)' },
    { _id: 'c4', name: '汤羹', color: '#2D9CFF' },
    { name: '无 id', color: '#2D9CFF' }
  ])
  assert.deepEqual(cleaned, [
    { id: 'c1', name: '主食', color: '#FF5C8A' },
    { id: 'c3', name: '小炒', color: DEFAULT_CATEGORY_COLOR },
    { id: 'c4', name: '汤羹', color: '#2D9CFF' }
  ])
})

test('sanitizeDeadline：只接受 00:00-23:59 的合法 HH:mm，其余回落默认', () => {
  assert.equal(sanitizeDeadline('00:00', '12:00'), '00:00')
  assert.equal(sanitizeDeadline('09:30', '12:00'), '09:30')
  assert.equal(sanitizeDeadline('23:59', '12:00'), '23:59')
  assert.equal(sanitizeDeadline('24:00', '12:00'), '12:00')
  assert.equal(sanitizeDeadline('25:61', '12:00'), '12:00')
  assert.equal(sanitizeDeadline('23:60', '12:00'), '12:00')
  assert.equal(sanitizeDeadline('9:30', '12:00'), '12:00')
  assert.equal(sanitizeDeadline(' 09:30 ', '12:00'), '12:00')
  assert.equal(sanitizeDeadline('', '12:00'), '12:00')
  assert.equal(sanitizeDeadline(null, '12:00'), '12:00')
  assert.equal(sanitizeDeadline(undefined, '12:00'), '12:00')
  assert.equal(sanitizeDeadline(1230, '12:00'), '12:00')
})
