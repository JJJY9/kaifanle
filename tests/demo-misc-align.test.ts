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

function resetStorage() {
  Object.keys(storage).forEach(key => delete storage[key])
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
  assert.equal(
    pattern.test(String((caught && caught.message) || '')),
    true,
    `错误信息不符合预期：${caught && caught.message}`
  )
}

test('demo saveMyProfile/getMyProfile：档案规范化与云函数 normalizeProfile 同口径', async () => {
  resetStorage()
  const demo = freshDemo()
  const saved = await demo.saveMyProfile({
    dislikes: [
      ' 香菜 ',
      '',
      '葱',
      '蒜',
      '姜',
      '辣',
      '芹菜',
      '苦瓜',
      '洋葱',
      '韭菜'
    ],
    tastes: ['清淡', '很长的口味描述超过八个字'],
    address: '北京'.repeat(40),
    birthday: ' 1990-02-28 ',
    anniversary: ''
  } as any)
  assert.deepEqual(saved.dislikes, ['香菜', '葱', '蒜', '姜', '辣', '芹菜', '苦瓜', '洋葱'])
  assert.equal(saved.tastes.length, 2)
  assert.equal(saved.tastes[1].length, 8)
  assert.equal(saved.address.length, 60)
  assert.equal(saved.birthday, '1990-02-28')
  assert.equal(saved.anniversary, '')
  const reloaded = await demo.getMyProfile()
  assert.deepEqual(reloaded, saved)

  // 非法日期（含 2 月 31 日这类不存在的日期）与晚于今天的生日按云函数文案报错
  await expectError(
    () =>
      demo.saveMyProfile({
        dislikes: [],
        tastes: [],
        address: '',
        birthday: '1990-02-31',
        anniversary: ''
      }),
    /生日日期格式不正确/
  )
  await expectError(
    () =>
      demo.saveMyProfile({
        dislikes: [],
        tastes: [],
        address: '',
        birthday: '2026-13-01',
        anniversary: ''
      }),
    /生日日期格式不正确/
  )
  await expectError(
    () =>
      demo.saveMyProfile({
        dislikes: [],
        tastes: [],
        address: '',
        birthday: chinaDate(2),
        anniversary: ''
      }),
    /生日不能晚于今天/
  )
})

test('demo getMyProfile：本地存储畸形档案读取时清洗，不把非数组/超长值透出', async () => {
  resetStorage()
  storage['kfl_profile_v1'] = JSON.stringify({
    dislikes: '香菜',
    tastes: [123, null, ' 甜 '],
    address: 'x'.repeat(100),
    birthday: '2026-02-31',
    anniversary: 42
  })
  const demo = freshDemo()
  const profile = await demo.getMyProfile()
  assert.deepEqual(profile.dislikes, [])
  assert.deepEqual(profile.tastes, ['123', '甜'])
  assert.equal(profile.address.length, 60)
  assert.equal(profile.birthday, '')
  assert.equal(profile.anniversary, '')
})

test('demo getWishes：按 createdAt 数值倒序并截断最近 50 条，坏时间排末尾', async () => {
  resetStorage()
  const list: any[] = []
  for (let i = 0; i < 55; i++) {
    list.push({
      id: i === 54 ? 'wish-seed-2' : `w-${i}`,
      content: `愿望${i}`,
      status: 'pending',
      plannedDate: '',
      reply: '',
      createdAt: 1000 + i,
      updatedAt: 1000 + i
    })
  }
  list.push({
    id: 'w-bad',
    content: '坏时间',
    status: 'pending',
    plannedDate: '',
    reply: '',
    createdAt: 'oops',
    updatedAt: 0
  })
  storage['kfl_wishes_v1'] = JSON.stringify(list)
  const demo = freshDemo()
  const wishes = await demo.getWishes()
  assert.equal(wishes.length, 50)
  assert.equal(wishes[0].id, 'wish-seed-2')
  assert.equal(wishes[49].id, 'w-5')
  assert.equal(wishes.some((wish: any) => wish.id === 'w-bad'), false)
})

test('demo updateWish/deleteWish：缺 ID 报「缺少愿望 ID」，空状态被拒绝，与云函数一致', async () => {
  resetStorage()
  const demo = freshDemo()
  const wish = await demo.createWish('想喝奶茶')
  await expectError(() => demo.deleteWish(''), /缺少愿望 ID/)
  await expectError(() => demo.deleteWish(undefined as any), /缺少愿望 ID/)
  await expectError(() => demo.updateWish({ id: '', status: 'done' }), /缺少愿望 ID/)
  await expectError(() => demo.updateWish(null as any), /缺少愿望 ID/)
  await expectError(
    () => demo.updateWish({ id: wish.id, status: '' as any }),
    /状态不正确/
  )
  // 连续创建不会因同毫秒 id 撞车
  const a = await demo.createWish('愿望甲')
  const b = await demo.createWish('愿望乙')
  assert.notEqual(a.id, b.id)
})

test('demo getCoupons：按 createdAt 数值倒序并截断 50 条；操作缺券 ID 报「缺少券 ID」', async () => {
  resetStorage()
  const list: any[] = []
  for (let i = 0; i < 55; i++) {
    list.push({
      id:
        i === 54 ? 'coupon-seed-1' : i === 53 ? 'coupon-seed-2' : `c-${i}`,
      title: `券${i}`,
      note: '',
      status: 'unused',
      owner: '',
      createdAt: 2000 + i,
      claimedAt: 0,
      usedAt: 0,
      expiresAt:
        i === 53 ? Date.now() + 10 * 24 * 60 * 60 * 1000 : 0
    })
  }
  list.push({
    id: 'c-bad',
    title: '坏时间',
    note: '',
    status: 'unused',
    owner: '',
    createdAt: null,
    claimedAt: 0,
    usedAt: 0
  })
  storage['kfl_coupons_v1'] = JSON.stringify(list)
  const demo = freshDemo()
  const coupons = await demo.getCoupons()
  assert.equal(coupons.length, 50)
  assert.equal(coupons[0].id, 'coupon-seed-1')
  assert.equal(coupons[1].id, 'coupon-seed-2')
  assert.equal(coupons[49].id, 'c-5')

  await expectError(() => demo.claimCoupon(''), /缺少券 ID/)
  await expectError(() => demo.useCoupon(''), /缺少券 ID/)
  await expectError(() => demo.releaseCoupon(''), /缺少券 ID/)
  await expectError(() => demo.deleteCoupon(''), /缺少券 ID/)
  await expectError(() => demo.createCoupon(null as any), /1-20/)
  await expectError(
    () => demo.createCoupon({ title: '券', note: '' } as any).then(() => demo.deleteCoupon('no-such')),
    /券不存在/
  )
})

test('demo saveMenuTemplates：非数组与畸形条目容错，字段清洗与云函数同口径', async () => {
  resetStorage()
  const demo = freshDemo()
  const empty = await demo.saveMenuTemplates(null as any)
  assert.deepEqual(empty, [])
  const saved = await demo.saveMenuTemplates([
    null,
    'bad',
    { name: '   ', meal: 'lunch', dishIds: ['d01'] },
    {
      id: '',
      name: '  工作日午餐  ',
      meal: 'brunch',
      dishIds: ['d01', 2, 'd02', 'd01'],
      updatedAt: 'oops'
    },
    {
      id: 'tpl-x',
      name: '晚餐模板',
      meal: 'dinner',
      dishIds: ['d03'],
      updatedAt: 123
    }
  ] as any)
  assert.equal(saved.length, 2)
  assert.equal(saved[0].name, '工作日午餐')
  assert.equal(saved[0].meal, 'lunch')
  assert.equal(saved[0].id, 'tpl-3')
  assert.deepEqual(saved[0].dishIds, ['d01', 'd02', 'd01'])
  assert.equal(Number.isFinite(saved[0].updatedAt), true)
  assert.ok(saved[0].updatedAt > 0)
  assert.equal(saved[1].updatedAt, 123)
  assert.equal(saved[1].meal, 'dinner')
})
