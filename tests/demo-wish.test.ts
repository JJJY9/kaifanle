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

test('demo createWish：空内容与超过 50 字拒绝，与云函数口径一致', async () => {
  const demo = freshDemo()
  await expectError(() => demo.createWish('   '), /1-50/)
  await expectError(() => demo.createWish('想'.repeat(51)), /1-50/)
  const wish = await demo.createWish('  想吃火锅  ')
  assert.equal(wish.content, '想吃火锅')
  assert.equal(wish.status, 'pending')
})

test('demo updateWish：非法状态拒绝，日期与回复去空白并截断', async () => {
  const demo = freshDemo()
  const wish = await demo.createWish('想喝奶茶')
  await expectError(
    () => demo.updateWish({ id: wish.id, status: 'cooking' as any }),
    /状态不正确/
  )
  await expectError(
    () => demo.updateWish({ id: 'no-such-wish', status: 'done' }),
    /不存在/
  )
  const planned = await demo.updateWish({
    id: wish.id,
    status: 'planned',
    plannedDate: '  2026-12-20  '
  })
  assert.equal(planned.status, 'planned')
  assert.equal(planned.plannedDate, '2026-12-20')
  const replied = await demo.updateWish({
    id: wish.id,
    reply: '  ' + '好'.repeat(60)
  })
  assert.equal(replied.reply.length, 50)
  assert.equal(replied.reply.indexOf(' '), -1)
})
