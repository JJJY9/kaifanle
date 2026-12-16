import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildCouponView, chinaDateKey } from '../miniprogram/utils/coupon-view'

const NOW = Date.parse('2026-12-16T12:00:00+08:00')
const DAY = 24 * 60 * 60 * 1000

function makeCoupon(overrides: any = {}) {
  return Object.assign(
    {
      id: 'c1',
      title: '洗碗券',
      note: '',
      status: 'unused',
      owner: '',
      createdAt: NOW - 10 * DAY,
      claimedAt: 0,
      usedAt: 0,
      expiresAt: 0
    },
    overrides
  )
}

test('chinaDateKey：按北京时间跨零点归类，非法值返回空串', () => {
  assert.equal(chinaDateKey(Date.parse('2026-12-16T23:30:00+08:00')), '2026-12-16')
  assert.equal(chinaDateKey(Date.parse('2026-12-17T00:10:00+08:00')), '2026-12-17')
  assert.equal(chinaDateKey(Date.parse('2026-12-16T16:00:00+08:00')), '2026-12-16')
  assert.equal(chinaDateKey(NaN), '')
})

test('buildCouponView：非数组与畸形条目容错', () => {
  assert.deepEqual(buildCouponView(null, 'me', NOW), {
    coupons: [],
    expiringCount: 0
  })
  assert.deepEqual(buildCouponView('oops', 'me', NOW).coupons, [])

  const view = buildCouponView(
    [
      null,
      'str',
      123,
      makeCoupon({
        id: 'a',
        title: '洗碗券',
        expiresAt: '',
        createdAt: 'bad'
      }),
      { _id: 'doc1', title: 5 },
      { id: '', _id: 'doc2', title: '夸夸卡' }
    ],
    'me',
    NOW
  )
  assert.equal(view.coupons.length, 3)
  const a = view.coupons.find(item => item.id === 'a')!
  assert.equal(a.expiresAt, 0)
  assert.equal(a.createdAt, 0)
  assert.equal(a.dateText, '')
  assert.equal(a.expiryText, '')
  assert.equal(a.statusText, '待领取')
  assert.equal(a.canClaim, true)
  const doc1 = view.coupons.find(item => item.id === 'doc1')!
  assert.equal(doc1.title, '5')
  const doc2 = view.coupons.find(item => item.id === 'doc2')!
  assert.equal(doc2.title, '夸夸卡')
})

test('buildCouponView：过期/已用/我的/已领取/待领取状态判定', () => {
  const view = buildCouponView(
    [
      makeCoupon({ id: 'pool-expired', expiresAt: NOW - 1000 }),
      makeCoupon({
        id: 'used-expired',
        status: 'used',
        owner: 'me',
        expiresAt: NOW - 1000
      }),
      makeCoupon({ id: 'mine-perm', owner: 'me', expiresAt: 0 }),
      makeCoupon({
        id: 'others',
        owner: 'other',
        expiresAt: NOW + 30 * DAY
      }),
      makeCoupon({ id: 'pool', expiresAt: NOW + 7 * DAY })
    ],
    'me',
    NOW
  )
  const byId: Record<string, any> = {}
  view.coupons.forEach(item => {
    byId[item.id] = item
  })

  const poolExpired = byId['pool-expired']
  assert.equal(poolExpired.expired, true)
  assert.equal(poolExpired.expiringSoon, false)
  assert.equal(poolExpired.statusText, '已过期')
  assert.equal(poolExpired.canClaim, false)
  assert.equal(poolExpired.canUse, false)
  assert.ok(poolExpired.expiryText.endsWith(' 到期'))

  // 已用掉的券过了有效期仍然算「已用掉」
  const usedExpired = byId['used-expired']
  assert.equal(usedExpired.expired, false)
  assert.equal(usedExpired.expiringSoon, false)
  assert.equal(usedExpired.statusText, '已用掉')
  assert.equal(usedExpired.canUse, false)

  const minePerm = byId['mine-perm']
  assert.equal(minePerm.statusText, '我的')
  assert.equal(minePerm.canUse, true)
  assert.equal(minePerm.expiringSoon, false)
  assert.equal(minePerm.expiryText, '')
  assert.ok(minePerm.dateText.length > 0)

  const others = byId['others']
  assert.equal(others.statusText, '已领取')
  assert.equal(others.expiringSoon, false)
  assert.equal(others.canClaim, false)
  assert.equal(others.canUse, false)

  const pool = byId['pool']
  assert.equal(pool.statusText, '待领取')
  assert.equal(pool.canClaim, true)
  assert.equal(pool.expiringSoon, false)
})

test('buildCouponView：到期提醒只算我的未使用券，今天到期按北京时间判断', () => {
  const view = buildCouponView(
    [
      makeCoupon({
        id: 'soon-2d',
        owner: 'me',
        expiresAt: NOW + 2.5 * DAY
      }),
      // 北京时间当天 17:00，与 NOW 同一天
      makeCoupon({ id: 'today', owner: 'me', expiresAt: NOW + 5 * 60 * 60 * 1000 }),
      // 北京时间次日 00:30，不能算今天到期
      makeCoupon({
        id: 'tomorrow',
        owner: 'me',
        expiresAt: NOW + 12.5 * 60 * 60 * 1000
      }),
      // 恰好此刻到期：不算过期，但属于今天到期
      makeCoupon({ id: 'edge', owner: 'me', expiresAt: NOW }),
      // 别人的券即使快到期也不提醒
      makeCoupon({ id: 'other-soon', owner: 'other', expiresAt: NOW + DAY }),
      // 已用掉的券不提醒
      makeCoupon({
        id: 'used-soon',
        status: 'used',
        owner: 'me',
        expiresAt: NOW + DAY
      }),
      // 超过 3 天不提醒
      makeCoupon({ id: 'far', owner: 'me', expiresAt: NOW + 4 * DAY })
    ],
    'me',
    NOW
  )
  const byId: Record<string, any> = {}
  view.coupons.forEach(item => {
    byId[item.id] = item
  })
  assert.equal(byId['soon-2d'].expiringSoon, true)
  assert.equal(byId['soon-2d'].expiringText, '还剩 3 天')
  assert.equal(byId['today'].expiringText, '今天到期')
  assert.equal(byId['tomorrow'].expiringText, '还剩 1 天')
  assert.equal(byId['edge'].expired, false)
  assert.equal(byId['edge'].expiringSoon, true)
  assert.equal(byId['edge'].expiringText, '今天到期')
  assert.equal(byId['other-soon'].expiringSoon, false)
  assert.equal(byId['used-soon'].expiringSoon, false)
  assert.equal(byId['far'].expiringSoon, false)
  assert.equal(view.expiringCount, 4)
})

test('buildCouponView：排序按提醒/可操作/其他/已过期，再按到期时间与创建时间', () => {
  const view = buildCouponView(
    [
      makeCoupon({ id: 'expired', expiresAt: NOW - 1000 }),
      makeCoupon({ id: 'other', owner: 'other', expiresAt: NOW + 30 * DAY }),
      makeCoupon({ id: 'claim', expiresAt: NOW + 7 * DAY }),
      makeCoupon({ id: 'mine-far', owner: 'me', expiresAt: NOW + 10 * DAY }),
      makeCoupon({ id: 'soon-2d', owner: 'me', expiresAt: NOW + 2 * DAY }),
      makeCoupon({ id: 'soon-1d', owner: 'me', expiresAt: NOW + 1 * DAY }),
      makeCoupon({ id: 'perm', owner: 'me', expiresAt: 0 }),
      makeCoupon({
        id: 'other-old',
        owner: 'other',
        expiresAt: NOW + 30 * DAY,
        createdAt: NOW - 20 * DAY
      })
    ],
    'me',
    NOW
  )
  assert.deepEqual(
    view.coupons.map(item => item.id),
    [
      'soon-1d',
      'soon-2d',
      'claim',
      'mine-far',
      'perm',
      'other',
      'other-old',
      'expired'
    ]
  )
})
