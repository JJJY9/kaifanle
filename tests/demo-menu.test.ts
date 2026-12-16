import { test } from 'node:test'
import assert from 'node:assert/strict'

declare const require: any

const storage: Record<string, any> = {}
;(globalThis as any).wx = {
  getStorageSync(key: string) {
    return Object.prototype.hasOwnProperty.call(storage, key)
      ? storage[key]
      : ''
  },
  setStorageSync(key: string, value: any) {
    storage[key] = value
  },
  removeStorageSync(key: string) {
    delete storage[key]
  }
}

function freshDemo(): any {
  delete require.cache[require.resolve('../miniprogram/services/demo')]
  return require('../miniprogram/services/demo')
}

function chinaDate(offset = 0): string {
  const d = new Date(Date.now() + 8 * 3600 * 1000 + offset * 86400000)
  return d.toISOString().slice(0, 10)
}

async function expectError(fn: () => Promise<any>, pattern: RegExp) {
  let caught: any = null
  try {
    await fn()
  } catch (e) {
    caught = e
  }
  assert.equal(Boolean(caught), true, '应该抛错')
  assert.equal(pattern.test(String((caught && caught.message) || '')), true)
}

test('demo saveMenu/deleteMenu：日期范围与餐次校验对齐云函数，菜品去重', async () => {
  const demo = freshDemo()
  await expectError(
    () =>
      demo.saveMenu({
        date: chinaDate(-1),
        meal: 'lunch',
        dishIds: ['d01'],
        open: true
      }),
    /只能安排今天到 7 天内/
  )
  await expectError(
    () =>
      demo.saveMenu({
        date: chinaDate(8),
        meal: 'lunch',
        dishIds: ['d01'],
        open: true
      }),
    /只能安排今天到 7 天内/
  )
  await expectError(
    () =>
      demo.saveMenu({
        date: chinaDate(0),
        meal: 'supper' as any,
        dishIds: ['d01'],
        open: true
      }),
    /请选择餐次/
  )
  const today = chinaDate(0)
  const saved = await demo.saveMenu({
    date: today,
    meal: 'lunch',
    dishIds: ['d01', 'd01', 123, '', 'd02'] as any,
    open: true
  })
  assert.equal(saved.exists, true)
  assert.deepEqual(saved.dishIds, ['d01', 'd02'])
  const fetched = await demo.getMenuForDate(today, 'lunch')
  assert.equal(fetched.exists, true)
  assert.deepEqual(fetched.dishIds, ['d01', 'd02'])
  await expectError(() => demo.deleteMenu(chinaDate(-1), 'lunch'), /只能安排/)
  const deleted = await demo.deleteMenu(today, 'lunch')
  assert.equal(deleted.date, today)
  const afterDelete = await demo.getMenuForDate(today, 'lunch')
  assert.equal(afterDelete.exists, false)
})

test('demo getMenuForDate：畸形菜单文档按空菜单与默认接单兜底', async () => {
  const tomorrow = chinaDate(1)
  storage['kfl_menus_v1'] = JSON.stringify({
    [`${tomorrow}_lunch`]: {
      exists: true,
      date: tomorrow,
      meal: 'lunch',
      dishIds: 'bad',
      open: 'yes'
    }
  })
  const demo = freshDemo()
  const menu = await demo.getMenuForDate(tomorrow, 'lunch')
  assert.equal(menu.exists, true)
  assert.deepEqual(menu.dishIds, [])
  assert.equal(menu.open, true)
})

test('demo 菜单模板：畸形云端数据读取不崩，非法 updatedAt 不落库成 NaN', async () => {
  storage['kfl_menu_templates_server_v1'] = JSON.stringify([
    null,
    { id: 't1', name: '  午餐  ', meal: 'lunch', dishIds: ['d01', 5], updatedAt: 10 },
    { id: 't2', name: '坏菜', meal: 'lunch', dishIds: 'bad', updatedAt: 10 }
  ])
  const demo = freshDemo()
  const list = await demo.getMenuTemplates()
  assert.equal(list.length, 1)
  assert.equal(list[0].name, '午餐')
  assert.deepEqual(list[0].dishIds, ['d01'])

  const saved = await demo.saveMenuTemplates([
    {
      id: 't3',
      name: '晚餐',
      meal: 'dinner',
      dishIds: ['d02'],
      updatedAt: 'abc'
    }
  ])
  assert.equal(saved.length, 1)
  assert.ok(Number.isFinite(saved[0].updatedAt) && saved[0].updatedAt > 0)
})
