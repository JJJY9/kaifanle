import { test } from 'node:test'
import assert from 'node:assert/strict'
import { normalizeMenuDateKey } from '../miniprogram/utils/menu-date'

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

test('normalizeMenuDateKey：范围校验 + 非法日历日期不回环放行', () => {
  function throwsRange(date: string, today: string) {
    let caught: any = null
    try {
      normalizeMenuDateKey(date, today)
    } catch (e) {
      caught = e
    }
    assert.equal(
      Boolean(caught) && /只能安排今天到 7 天内/.test(String(caught.message)),
      true,
      `${date} @ ${today} 应该被拒绝`
    )
  }
  // 今天、+7 通过；昨天、+8 拒绝
  assert.equal(normalizeMenuDateKey('2026-02-25', '2026-02-25'), '2026-02-25')
  assert.equal(normalizeMenuDateKey('2026-03-04', '2026-02-25'), '2026-03-04')
  throwsRange('2026-02-24', '2026-02-25')
  throwsRange('2026-03-05', '2026-02-25')
  // 2026-02-31 会被 Date 翻滚成 03-03 恰在窗口内，必须按日历回环判非法
  throwsRange('2026-02-31', '2026-02-25')
  // 平年 2 月 29 日、4 月 31 日同样拒绝
  throwsRange('2026-02-29', '2026-02-25')
  throwsRange('2026-04-31', '2026-04-28')
  // 闰年 2 月 29 日合法
  assert.equal(normalizeMenuDateKey('2028-02-29', '2028-02-25'), '2028-02-29')
  // 格式不对按今天处理
  assert.equal(normalizeMenuDateKey('', '2026-02-25'), '2026-02-25')
  assert.equal(normalizeMenuDateKey('2026/02/26', '2026-02-25'), '2026-02-25')
  assert.equal(normalizeMenuDateKey('2026-02-26extra', '2026-02-25'), '2026-02-26')
})

test('demo getMenuForDate：越界日期报错、非法餐次回落午餐，getWeekMenus 清洗畸形文档', async () => {
  const tomorrow = chinaDate(1)
  storage['kfl_menus_v1'] = JSON.stringify({
    [`${tomorrow}_lunch`]: {
      exists: true,
      date: tomorrow,
      meal: 'lunch',
      dishIds: ['d01', 5, null, 'd02'],
      open: 'yes'
    }
  })
  const demo = freshDemo()
  await expectError(
    () => demo.getMenuForDate(chinaDate(-1), 'lunch'),
    /只能安排今天到 7 天内/
  )
  const byFallbackMeal = await demo.getMenuForDate(tomorrow, 'supper' as any)
  assert.equal(byFallbackMeal.meal, 'lunch')
  assert.deepEqual(byFallbackMeal.dishIds, ['d01', 'd02'])
  const week = await demo.getWeekMenus()
  assert.equal(week.days.length, 7)
  const lunch = week.days[1].menus[1]
  assert.equal(lunch.exists, true)
  assert.deepEqual(lunch.dishIds, ['d01', 'd02'])
  assert.equal(lunch.open, true)
})

test('demo rollMenu：按北京时间滚动且每天只滚一次（不再恢复当天手动售罄的菜）', async () => {
  const today = chinaDate(0)
  const tomorrow = chinaDate(1)
  storage['kfl_menus_v1'] = JSON.stringify({
    [`${today}_lunch`]: {
      exists: true,
      date: today,
      meal: 'lunch',
      dishIds: ['d01', 'd02'],
      open: true
    }
  })
  delete storage['kfl_last_roll_v1']
  const demo = freshDemo()
  const first = await demo.rollMenu()
  assert.equal(first.skipped, false)
  assert.equal(first.date, tomorrow)
  assert.deepEqual(first.menus, ['lunch'])
  const rolled = await demo.getMenuForDate(tomorrow, 'lunch')
  assert.equal(rolled.exists, true)
  assert.deepEqual(rolled.dishIds, ['d01', 'd02'])

  // 同一天手动售罄后再次滚动应被跳过，售罄状态保持不变
  const dishes = await demo.getDishes()
  const onDish = dishes.find((dish: any) => dish.status === 'on')
  assert.ok(onDish)
  await demo.toggleDishStatus(onDish.id)
  const second = await demo.rollMenu()
  assert.equal(second.skipped, true)
  assert.deepEqual(second.menus, [])
  assert.equal(second.restored, 0)
  const afterToggle = (await demo.getDishes()).find(
    (dish: any) => dish.id === onDish.id
  )
  assert.equal(afterToggle.status, 'soldout')

  // 删掉次日菜单后再滚动也不会把它补回来
  await demo.deleteMenu(tomorrow, 'lunch')
  const third = await demo.rollMenu()
  assert.equal(third.skipped, true)
  assert.equal((await demo.getMenuForDate(tomorrow, 'lunch')).exists, false)
})
