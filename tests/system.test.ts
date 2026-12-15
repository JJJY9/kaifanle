import { test } from 'node:test'
import assert from 'node:assert/strict'
import { getPixelRatio, getWindowInfoSafe } from '../miniprogram/utils/system'

function withWx(mock: any, fn: () => void) {
  const g: any = globalThis
  const had = Object.prototype.hasOwnProperty.call(g, 'wx')
  const prev = g.wx
  g.wx = mock
  try {
    fn()
  } finally {
    if (had) {
      g.wx = prev
    } else {
      delete g.wx
    }
  }
}

test('getWindowInfoSafe: 优先使用 wx.getWindowInfo', () => {
  let fallbackCalled = false
  withWx(
    {
      getWindowInfo: () => ({ pixelRatio: 3, windowHeight: 700 }),
      getSystemInfoSync: () => {
        fallbackCalled = true
        return { pixelRatio: 2 }
      }
    },
    () => {
      const info = getWindowInfoSafe()
      assert.equal(info.windowHeight, 700)
      assert.equal(getPixelRatio(), 3)
      assert.equal(fallbackCalled, false)
    }
  )
})

test('getWindowInfoSafe: 老基础库退回 wx.getSystemInfoSync', () => {
  withWx(
    {
      getSystemInfoSync: () => ({ pixelRatio: 3, windowHeight: 812 })
    },
    () => {
      const info = getWindowInfoSafe()
      assert.equal(info.windowHeight, 812)
      assert.equal(getPixelRatio(), 3)
    }
  )
})

test('getWindowInfoSafe: 接口抛错或缺失时返回空对象', () => {
  withWx(
    {
      getWindowInfo: () => {
        throw new Error('boom')
      },
      getSystemInfoSync: () => {
        throw new Error('boom')
      }
    },
    () => {
      assert.deepEqual(getWindowInfoSafe(), {})
      assert.equal(getPixelRatio(), 2)
    }
  )
  const g: any = globalThis
  delete g.wx
  assert.deepEqual(getWindowInfoSafe(), {})
  assert.equal(getPixelRatio(), 2)
})

test('getPixelRatio: 非法比例兜底为 2', () => {
  for (const ratio of [0, -1, NaN, undefined, 'abc']) {
    withWx({ getWindowInfo: () => ({ pixelRatio: ratio }) }, () => {
      assert.equal(getPixelRatio(), 2, `pixelRatio=${String(ratio)}`)
    })
  }
})
