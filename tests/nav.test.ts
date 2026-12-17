import { test } from 'node:test'
import assert from 'node:assert/strict'
import { backAfter } from '../miniprogram/utils/nav'

const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

function stubPageStack(ref: { pages: any[] }) {
  const calls: Array<{ api: string; arg: any }> = []
  ;(globalThis as any).getCurrentPages = () => ref.pages.slice()
  ;(globalThis as any).wx = {
    navigateBack(arg: any) {
      calls.push({ api: 'navigateBack', arg })
    },
    switchTab(arg: any) {
      calls.push({ api: 'switchTab', arg })
    }
  }
  return calls
}

test('backAfter 延迟后栈顶仍是调用页时返回上一页', async () => {
  const page = { route: 'pages/order-detail/index' }
  const ref = { pages: [{ route: 'pages/home/index' }, page] }
  const calls = stubPageStack(ref)
  backAfter(5)
  await wait(30)
  assert.deepEqual(calls, [{ api: 'navigateBack', arg: { delta: 1 } }])
})

test('backAfter 延迟期间被别的页面覆盖时不再误退', async () => {
  const page = { route: 'pages/order-detail/index' }
  const ref = { pages: [{ route: 'pages/home/index' }, page] }
  const calls = stubPageStack(ref)
  backAfter(5)
  ref.pages = [
    { route: 'pages/home/index' },
    page,
    { route: 'pages/report/index' }
  ]
  await wait(30)
  assert.equal(calls.length, 0)
})

test('backAfter 延迟期间页面已卸载（栈为空或换页）时静默返回', async () => {
  const page = { route: 'pages/order-detail/index' }
  const ref = { pages: [page] }
  const calls = stubPageStack(ref)
  backAfter(5)
  ref.pages = []
  await wait(30)
  assert.equal(calls.length, 0)

  const ref2 = { pages: [page] }
  const calls2 = stubPageStack(ref2)
  backAfter(5)
  ref2.pages = [{ route: 'pages/home/index' }]
  await wait(30)
  assert.equal(calls2.length, 0)
})

test('backAfter 只有一页（分享/编译直达）时回首页 tab', async () => {
  const ref = { pages: [{ route: 'pages/report/index' }] }
  const calls = stubPageStack(ref)
  backAfter(5)
  await wait(30)
  assert.deepEqual(calls, [
    { api: 'switchTab', arg: { url: '/pages/home/index' } }
  ])
})

test('backAfter 默认延迟不应立即触发导航', async () => {
  const page = { route: 'pages/order-detail/index' }
  const ref = { pages: [{ route: 'pages/home/index' }, page] }
  const calls = stubPageStack(ref)
  backAfter()
  await wait(50)
  assert.equal(calls.length, 0)
  // 等默认 500ms 定时器结束，避免测试进程悬挂
  await wait(520)
  assert.deepEqual(calls, [{ api: 'navigateBack', arg: { delta: 1 } }])
})
