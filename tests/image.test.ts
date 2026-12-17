import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  IMAGE_MAX_BYTES,
  needsCompress,
  prepareImageForUpload
} from '../miniprogram/utils/image'

interface StubOptions {
  sizes?: Record<string, number>
  compress?: Record<string, string | null>
  noCompressApi?: boolean
}

function stubFs(options: StubOptions = {}) {
  const calls: Array<{ api: string; path?: string; quality?: number }> = []
  const sizes = options.sizes || {}
  const compressMap = options.compress || {}
  const fileInfo = (arg: any) => {
    calls.push({ api: 'fileInfo', path: arg.filePath })
    if (Object.prototype.hasOwnProperty.call(sizes, arg.filePath)) {
      arg.success && arg.success({ size: sizes[arg.filePath] })
    } else {
      arg.fail && arg.fail({ errMsg: 'getFileInfo:fail' })
    }
  }
  const wxStub: any = {
    getFileSystemManager() {
      return { getFileInfo: fileInfo }
    }
  }
  if (!options.noCompressApi) {
    wxStub.compressImage = (arg: any) => {
      calls.push({
        api: 'compressImage',
        path: arg.src,
        quality: arg.quality
      })
      const key = `${arg.src}@${arg.quality}`
      const next = Object.prototype.hasOwnProperty.call(compressMap, key)
        ? compressMap[key]
        : null
      if (next) {
        arg.success && arg.success({ tempFilePath: next })
      } else {
        arg.fail && arg.fail({ errMsg: 'compressImage:fail' })
      }
    }
  }
  ;(globalThis as any).wx = wxStub
  return calls
}

test('needsCompress 恰好等于阈值不压缩，超过 1 字节即压缩', () => {
  assert.equal(IMAGE_MAX_BYTES, 300 * 1024)
  assert.equal(needsCompress(0), false)
  assert.equal(needsCompress(-1), false)
  assert.equal(needsCompress(IMAGE_MAX_BYTES), false)
  assert.equal(needsCompress(IMAGE_MAX_BYTES + 1), true)
  assert.equal(needsCompress(String(IMAGE_MAX_BYTES + 1) as any), true)
  assert.equal(needsCompress(NaN), false)
  assert.equal(needsCompress(undefined as any), false)
})

test('prepareImageForUpload 空路径直接返回且不触碰 wx', async () => {
  const calls = stubFs()
  assert.equal(await prepareImageForUpload(''), '')
  assert.equal(calls.length, 0)
})

test('prepareImageForUpload 未超阈值的小图原样返回、不调用压缩', async () => {
  const calls = stubFs({
    sizes: { 'small.jpg': 100 * 1024 }
  })
  assert.equal(await prepareImageForUpload('small.jpg'), 'small.jpg')
  assert.equal(calls.filter(c => c.api === 'compressImage').length, 0)
})

test('prepareImageForUpload 大图压到 70 达标即停，不再压 50', async () => {
  const calls = stubFs({
    sizes: { 'big.jpg': 400 * 1024, 'big-70.jpg': 240 * 1024 },
    compress: { 'big.jpg@70': 'big-70.jpg' }
  })
  assert.equal(await prepareImageForUpload('big.jpg'), 'big-70.jpg')
  const compressions = calls.filter(c => c.api === 'compressImage')
  assert.deepEqual(compressions, [
    { api: 'compressImage', path: 'big.jpg', quality: 70 }
  ])
})

test('prepareImageForUpload 压到 70 仍超阈值时继续压 50 并返回结果', async () => {
  const calls = stubFs({
    sizes: {
      'big.jpg': 400 * 1024,
      'big-70.jpg': 320 * 1024,
      'big-50.jpg': 280 * 1024
    },
    compress: {
      'big.jpg@70': 'big-70.jpg',
      'big-70.jpg@50': 'big-50.jpg'
    }
  })
  assert.equal(await prepareImageForUpload('big.jpg'), 'big-50.jpg')
  const compressions = calls.filter(c => c.api === 'compressImage')
  assert.deepEqual(compressions, [
    { api: 'compressImage', path: 'big.jpg', quality: 70 },
    { api: 'compressImage', path: 'big-70.jpg', quality: 50 }
  ])
})

test('prepareImageForUpload 两次压缩都失败时回落原图且不抛错', async () => {
  const calls = stubFs({
    sizes: { 'big.jpg': 400 * 1024 },
    compress: {}
  })
  assert.equal(await prepareImageForUpload('big.jpg'), 'big.jpg')
  const compressions = calls.filter(c => c.api === 'compressImage')
  assert.deepEqual(compressions, [
    { api: 'compressImage', path: 'big.jpg', quality: 70 },
    { api: 'compressImage', path: 'big.jpg', quality: 50 }
  ])
})

test('prepareImageForUpload 运行环境无 compressImage 时直接回落原图', async () => {
  const calls = stubFs({
    sizes: { 'big.jpg': 400 * 1024 },
    noCompressApi: true
  })
  assert.equal(await prepareImageForUpload('big.jpg'), 'big.jpg')
  assert.equal(calls.filter(c => c.api === 'compressImage').length, 0)
})

test('prepareImageForUpload 读取大小失败（size 未知）时保守压缩并采用新路径', async () => {
  const calls = stubFs({
    sizes: { 'c2.jpg': 200 * 1024 },
    compress: {
      'unknown.jpg@70': 'c1.jpg',
      'c1.jpg@50': 'c2.jpg'
    }
  })
  assert.equal(await prepareImageForUpload('unknown.jpg'), 'c2.jpg')
  const compressions = calls.filter(c => c.api === 'compressImage')
  assert.deepEqual(compressions, [
    { api: 'compressImage', path: 'unknown.jpg', quality: 70 },
    { api: 'compressImage', path: 'c1.jpg', quality: 50 }
  ])
})
