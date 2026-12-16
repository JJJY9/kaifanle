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

const BUSINESS_KEY = 'kfl_business_v1'

function clearBusiness() {
  delete storage[BUSINESS_KEY]
}

test('demo getBusiness：畸形存储数据按云函数口径规范化，不再让页面崩掉', async () => {
  clearBusiness()
  const many = ['2026-12-20', '2026-12-20', 'bad', '2026-12-20']
  for (let i = 1; i <= 18; i++) {
    many.push(`2027-01-${String(i).padStart(2, '0')}`)
  }
  storage[BUSINESS_KEY] = JSON.stringify({
    closedNote: '',
    notice: 123,
    noticeFrom: 'tomorrow',
    noticeUntil: '2026-12-31',
    recommendText: '  一二三四五六七八九十十一十二十三  ',
    lowStockThreshold: 'abc',
    dailyGoal: -5,
    monthlyGoal: '888',
    closedDates: many,
    weeklyClosed: [1, 1, 9, '2', -1, 3.5],
    breakfast: 'oops',
    lunch: null,
    dinner: { open: false, deadline: 'bad' }
  })
  const demo = freshDemo()
  const business = await demo.getBusiness()
  assert.equal(business.closedNote, '今天休息，明天见')
  assert.equal(business.notice, '123')
  assert.equal(business.noticeFrom, '')
  assert.equal(business.noticeUntil, '2026-12-31')
  assert.equal(business.recommendText, '一二三四五六七八九十十一')
  assert.equal(
    business.recommendText.length <= 12,
    true
  )
  assert.equal(business.lowStockThreshold, 3)
  assert.equal(business.dailyGoal, 0)
  assert.equal(business.monthlyGoal, 888)
  // 去重、过滤非法、最多 14 条
  assert.equal(business.closedDates.length, 14)
  assert.equal(business.closedDates[0], '2026-12-20')
  assert.equal(business.closedDates.indexOf('bad'), -1)
  assert.deepEqual(business.weeklyClosed, [1, 2])
  // 缺餐次对象/字符串餐次回落默认，open 仅显式 false 视为休息
  assert.deepEqual(business.breakfast, { open: true, deadline: '09:30' })
  assert.deepEqual(business.lunch, { open: true, deadline: '12:00' })
  assert.deepEqual(business.dinner, { open: false, deadline: '20:00' })
})

test('demo getBusiness：存储被写坏（非对象）回退默认配置', async () => {
  clearBusiness()
  storage[BUSINESS_KEY] = 'null'
  let demo = freshDemo()
  let business = await demo.getBusiness()
  assert.equal(business.closedNote, '今天休息，明天见')
  assert.deepEqual(business.lunch, { open: true, deadline: '12:00' })
  assert.deepEqual(business.closedDates, [])
  storage[BUSINESS_KEY] = 'not-json'
  demo = freshDemo()
  business = await demo.getBusiness()
  assert.deepEqual(business.dinner, { open: true, deadline: '20:00' })
})

test('demo updateBusiness：保存也走规范化、校验公告日期并保留旧客户端缺省字段', async () => {
  clearBusiness()
  const demo = freshDemo()
  // 先保存一份带目标的配置
  await demo.updateBusiness({
    breakfast: { open: true, deadline: '09:00' },
    lunch: { open: true, deadline: '12:00' },
    dinner: { open: true, deadline: '20:00' },
    closedNote: '休息一天',
    notice: '公告',
    noticeFrom: '',
    noticeUntil: '',
    recommendText: '雨天暖胃',
    lowStockThreshold: 5,
    dailyGoal: 300,
    monthlyGoal: 5000,
    closedDates: [],
    weeklyClosed: [0]
  })
  // 旧客户端不带新字段时保留原值，同时清洗传入的畸形餐次/休息日
  const saved = await demo.updateBusiness({
    breakfast: null,
    lunch: { open: false, deadline: 'bad' },
    closedNote: '',
    notice: '',
    noticeFrom: '',
    noticeUntil: '',
    recommendText: '',
    closedDates: ['2026-12-20', '2026-12-20', 'bad'],
    weeklyClosed: [6, 6, 'x']
  } as any)
  assert.equal(saved.lowStockThreshold, 5)
  assert.equal(saved.dailyGoal, 300)
  assert.equal(saved.monthlyGoal, 5000)
  assert.deepEqual(saved.breakfast, { open: true, deadline: '09:30' })
  assert.deepEqual(saved.lunch, { open: false, deadline: '12:00' })
  assert.deepEqual(saved.dinner, { open: true, deadline: '20:00' })
  assert.equal(saved.closedNote, '今天休息，明天见')
  assert.equal(saved.recommendText, '今日推荐')
  assert.deepEqual(saved.closedDates, ['2026-12-20'])
  assert.deepEqual(saved.weeklyClosed, [6])
  // 公告开始晚于截止仍拒绝
  let caught: any = null
  try {
    await demo.updateBusiness({
      noticeFrom: '2026-12-31',
      noticeUntil: '2026-12-01'
    } as any)
  } catch (e) {
    caught = e
  }
  assert.equal(Boolean(caught), true)
  assert.equal(/公告开始日期不能晚于截止日期/.test(String(caught.message)), true)
})

test('demo updateBusiness：截单时间必须是合法 HH:mm，25:61 这类值回落默认', async () => {
  clearBusiness()
  const demo = freshDemo()
  const saved = await demo.updateBusiness({
    breakfast: { open: true, deadline: '24:00' },
    lunch: { open: true, deadline: '25:61' },
    dinner: { open: true, deadline: '23:59' }
  } as any)
  assert.deepEqual(saved.breakfast, { open: true, deadline: '09:30' })
  assert.deepEqual(saved.lunch, { open: true, deadline: '12:00' })
  assert.deepEqual(saved.dinner, { open: true, deadline: '23:59' })
})
