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

function resetCoupons() {
  delete storage['kfl_coupons_v1']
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

test('demo createCoupon：券名 1-20 字与云函数同口径，有效期夹取与非法值兜底', async () => {
  resetCoupons()
  const demo = freshDemo()
  await expectError(
    () => demo.createCoupon({ title: '   ', note: '' }),
    /1-20/
  )
  await expectError(
    () => demo.createCoupon({ title: '券'.repeat(21), note: '' }),
    /1-20/
  )
  const coupon = await demo.createCoupon({
    title: '  洗碗券  ',
    note: '备'.repeat(60),
    expiresInDays: 1e9
  })
  assert.equal(coupon.title, '洗碗券')
  assert.equal(coupon.note.length, 40)
  assert.ok(Number(coupon.expiresAt) - Date.now() <= 365 * 24 * 60 * 60 * 1000)
  assert.ok(Number(coupon.expiresAt) - Date.now() > 364 * 24 * 60 * 60 * 1000)
  const forever = await demo.createCoupon({
    title: '永久券',
    note: '',
    expiresInDays: Infinity as any
  })
  assert.equal(forever.expiresAt, 0)
  const maxed = await demo.createCoupon({
    title: '券'.repeat(20),
    note: ''
  })
  assert.equal(maxed.title.length, 20)
})

test('demo claimCoupon/useCoupon/releaseCoupon：与云函数一致的归属、过期、上限口径', async () => {
  resetCoupons()
  const demo = freshDemo()

  await expectError(() => demo.claimCoupon('no-such'), /券不存在/)
  await expectError(() => demo.useCoupon('no-such'), /券不存在/)
  await expectError(() => demo.releaseCoupon('no-such'), /券不存在/)

  // 种子券 coupon-seed-1 在券池里，不属于自己时不能直接用或退
  await expectError(() => demo.useCoupon('coupon-seed-1'), /不是你的/)
  await expectError(() => demo.releaseCoupon('coupon-seed-1'), /不是你的/)

  const claimed = await demo.claimCoupon('coupon-seed-1')
  assert.equal(claimed.owner, 'demo-openid')
  assert.ok(Number(claimed.claimedAt) > 0)

  // 用掉后不能再领/用/退
  const used = await demo.useCoupon('coupon-seed-1')
  assert.equal(used.status, 'used')
  await expectError(() => demo.claimCoupon('coupon-seed-1'), /用掉了/)
  await expectError(() => demo.useCoupon('coupon-seed-1'), /用掉了/)
  await expectError(() => demo.releaseCoupon('coupon-seed-1'), /用掉了/)

  // 退回券池后可以重新领取
  const back = await demo.createCoupon({ title: '退回测试', note: '' })
  await demo.claimCoupon(back.id)
  const released = await demo.releaseCoupon(back.id)
  assert.equal(released.owner, '')
  assert.equal(released.claimedAt, 0)
  const reclaimed = await demo.claimCoupon(back.id)
  assert.equal(reclaimed.owner, 'demo-openid')

  // 未使用未过期的券最多持有 5 张（seed-2 + back 已占 2 张）
  for (let i = 0; i < 3; i++) {
    const extra = await demo.createCoupon({ title: `持有券${i}`, note: '' })
    const got = await demo.claimCoupon(extra.id)
    assert.equal(got.owner, 'demo-openid')
  }
  const overflow = await demo.createCoupon({ title: '超限券', note: '' })
  await expectError(() => demo.claimCoupon(overflow.id), /还没用完/)
  // 用掉一张后腾出名额就能领
  await demo.useCoupon(back.id)
  const afterUse = await demo.claimCoupon(overflow.id)
  assert.equal(afterUse.owner, 'demo-openid')
})

test('demo claimCoupon：别人手里的券不能被领走', async () => {
  resetCoupons()
  storage['kfl_coupons_v1'] = JSON.stringify([
    {
      id: 'coupon-other',
      title: '别人领走的券',
      note: '',
      status: 'unused',
      owner: 'someone-else',
      createdAt: Date.now() - 1000,
      claimedAt: Date.now() - 500,
      usedAt: 0
    }
  ])
  const demo = freshDemo()
  await expectError(() => demo.claimCoupon('coupon-other'), /已经被领走了/)
})
