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

function freshDemo() {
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

test('demo saveCategory：名称去空白、限 8 字、编辑也不能改成同名', async () => {
  const demo = freshDemo()
  const categories = await demo.getCategories()
  const target = categories[0]
  const other = categories[1]

  await expectError(
    () => demo.saveCategory({ name: '   ', color: '#FFD23F' }),
    /分类名称需要 1-8 个字/
  )
  await expectError(
    () => demo.saveCategory({ name: '一二三四五六七八九', color: '#FFD23F' }),
    /分类名称需要 1-8 个字/
  )
  await expectError(
    () =>
      demo.saveCategory({
        id: other.id,
        name: target.name,
        color: target.color
      }),
    /已经有同名分类了/
  )
  const renamed = await demo.saveCategory({
    id: target.id,
    name: ' 改名后的 ',
    color: 'not-a-color'
  })
  assert.equal(renamed.name, '改名后的')
  // 非法颜色回落默认色，与云函数一致
  assert.equal(renamed.color, '#FFD23F')
})
