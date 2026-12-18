import { test } from 'node:test'
import assert from 'node:assert/strict'
import { saveImageToAlbum } from '../miniprogram/utils/save-image'

interface StubOptions {
  failErr?: any
  modalConfirm?: boolean
  modalRes?: any
  openSettingFail?: any
}

function stubAlbum(options: StubOptions = {}) {
  const calls: Array<{ api: string; arg?: any }> = []
  const wxStub: any = {
    saveImageToPhotosAlbum(arg: any) {
      calls.push({ api: 'saveImageToPhotosAlbum', arg: { filePath: arg.filePath } })
      if (options.failErr === undefined) {
        arg.success && arg.success({})
      } else {
        arg.fail && arg.fail(options.failErr)
      }
    },
    showToast(arg: any) {
      calls.push({ api: 'showToast', arg })
    },
    showModal(arg: any) {
      calls.push({
        api: 'showModal',
        arg: { title: arg.title, confirmText: arg.confirmText }
      })
      const res =
        'modalRes' in options
          ? options.modalRes
          : { confirm: Boolean(options.modalConfirm) }
      arg.success && arg.success(res)
      arg.complete && arg.complete()
    },
    openSetting(arg: any) {
      calls.push({ api: 'openSetting', arg: { hasFail: typeof arg.fail === 'function' } })
      if (options.openSettingFail !== undefined) {
        arg.fail && arg.fail(options.openSettingFail)
      }
    }
  }
  ;(globalThis as any).wx = wxStub
  return calls
}

test('saveImageToAlbum 空路径直接返回 false 且不调用任何 wx API', async () => {
  const calls = stubAlbum()
  assert.equal(await saveImageToAlbum(''), false)
  assert.equal(calls.length, 0)
})

test('saveImageToAlbum 保存成功弹提示并 resolve true（支持自定义文案）', async () => {
  const calls = stubAlbum()
  assert.equal(await saveImageToAlbum('wxfile://poster.png'), true)
  assert.equal(calls.length, 2)
  assert.equal(calls[0].api, 'saveImageToPhotosAlbum')
  assert.deepEqual(calls[0].arg, { filePath: 'wxfile://poster.png' })
  assert.deepEqual(calls[1], {
    api: 'showToast',
    arg: { title: '已保存到相册', icon: 'none' }
  })

  const calls2 = stubAlbum()
  assert.equal(await saveImageToAlbum('wxfile://poster.png', '海报已保存'), true)
  assert.equal(calls2[1].arg.title, '海报已保存')
})

test('saveImageToAlbum 用户主动取消不弹任何提示', async () => {
  const calls = stubAlbum({
    failErr: { errMsg: 'saveImageToPhotosAlbum:fail cancel' }
  })
  assert.equal(await saveImageToAlbum('wxfile://poster.png'), false)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].api, 'saveImageToPhotosAlbum')
})

test('saveImageToAlbum 授权被拒时弹窗引导去设置并在确认后打开设置页', async () => {
  for (const errMsg of [
    'saveImageToPhotosAlbum:fail auth deny',
    'saveImageToPhotosAlbum:fail authorize:fail',
    'saveImageToPhotosAlbum:fail authorize no response',
    'saveImageToPhotosAlbum:fail permission denied'
  ]) {
    const calls = stubAlbum({
      failErr: { errMsg },
      modalConfirm: true
    })
    assert.equal(await saveImageToAlbum('wxfile://poster.png'), false)
    const modal = calls.find(c => c.api === 'showModal')
    assert.ok(modal, errMsg)
    assert.equal(modal!.arg.title, '需要相册权限')
    assert.equal(modal!.arg.confirmText, '去设置')
    assert.ok(
      calls.some(c => c.api === 'openSetting'),
      '点去设置应调用 openSetting: ' + errMsg
    )
    assert.equal(
      calls.some(c => c.api === 'showToast'),
      false,
      '授权拒绝不弹保存失败 toast: ' + errMsg
    )
  }
})

test('saveImageToAlbum 授权弹窗点「算了」不打开设置页', async () => {
  const calls = stubAlbum({
    failErr: { errMsg: 'saveImageToPhotosAlbum:fail auth deny' },
    modalConfirm: false
  })
  assert.equal(await saveImageToAlbum('wxfile://poster.png'), false)
  assert.ok(calls.some(c => c.api === 'showModal'))
  assert.equal(calls.some(c => c.api === 'openSetting'), false)
})

test('saveImageToAlbum 授权弹窗 success 缺 res 时也不抛错', async () => {
  const calls = stubAlbum({
    failErr: { errMsg: 'saveImageToPhotosAlbum:fail authorize no response' },
    modalRes: undefined
  })
  assert.equal(await saveImageToAlbum('wxfile://poster.png'), false)
  assert.ok(calls.some(c => c.api === 'showModal'))
  assert.equal(calls.some(c => c.api === 'openSetting'), false)
})

test('saveImageToAlbum 其它失败弹失败提示并 resolve false', async () => {
  const calls = stubAlbum({
    failErr: { errMsg: 'saveImageToPhotosAlbum:fail system error' }
  })
  assert.equal(await saveImageToAlbum('wxfile://poster.png'), false)
  const toast = calls.find(c => c.api === 'showToast')
  assert.ok(toast)
  assert.equal(toast!.arg.title, '保存失败，请允许相册权限')
  assert.equal(toast!.arg.icon, 'none')
})

test('saveImageToAlbum 支持只有 message 字段的错误对象与字符串错误', async () => {
  const calls = stubAlbum({ failErr: { message: 'cancel' } })
  assert.equal(await saveImageToAlbum('wxfile://poster.png'), false)
  assert.equal(calls.length, 1)

  const calls2 = stubAlbum({ failErr: 'authorize:fail' })
  assert.equal(await saveImageToAlbum('wxfile://poster.png'), false)
  assert.ok(calls2.some(c => c.api === 'showModal'))
})

test('saveImageToAlbum 打开设置页失败时给出提示且 openSetting 带 fail 回调', async () => {
  const calls = stubAlbum({
    failErr: { errMsg: 'saveImageToPhotosAlbum:fail auth deny' },
    modalConfirm: true,
    openSettingFail: { errMsg: 'openSetting:fail' }
  })
  assert.equal(await saveImageToAlbum('wxfile://poster.png'), false)
  const setting = calls.find(c => c.api === 'openSetting')
  assert.ok(setting && setting.arg.hasFail, 'openSetting 必须带 fail 回调')
  const toast = calls.find(c => c.api === 'showToast')
  assert.ok(toast, '打开设置页失败应给出手动开启提示')
  assert.ok(toast!.arg.title.includes('设置'))
  assert.equal(toast!.arg.icon, 'none')
})
