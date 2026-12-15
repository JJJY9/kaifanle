import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  buildReviewView,
  ratingMeta,
  reviewDishesText
} from '../miniprogram/utils/review-view'

test('ratingMeta 三档评分与未知值', () => {
  assert.equal(ratingMeta(3)!.label, '好吃')
  assert.equal(ratingMeta(2)!.tone, 'normal')
  assert.equal(ratingMeta(1)!.emoji, '😵')
  assert.equal(ratingMeta(0), null)
  assert.equal(ratingMeta(4), null)
  assert.equal(ratingMeta(NaN), null)
})

test('buildReviewView 组装已完成已评价订单', () => {
  const ts = new Date(2026, 11, 15, 12, 30).getTime()
  const view = buildReviewView({
    id: 'o1',
    no: 'A001',
    status: 'completed',
    meal: 'lunch',
    rating: 3,
    scheduledDate: '2020-01-05',
    createdAt: ts - 1000,
    ratedAt: ts,
    feedback: '  很香  ',
    ratingTags: ['a', 'b', 'c', 'd', 'e'],
    ratingImages: ['cloud://1', 'cloud://2', 'cloud://3', 'cloud://4'],
    ownerReply: ' 谢谢支持 ',
    ownerReplyAt: ts,
    items: [{ name: '红烧肉', qty: 1, price: 20 }],
    amount: 20
  })
  assert.ok(view)
  assert.equal(view!.id, 'o1')
  assert.equal(view!.no, 'A001')
  assert.equal(view!.dateText, '1月5日')
  assert.equal(view!.mealText, '午餐')
  assert.equal(view!.timeText, '12:30')
  assert.equal(view!.rating, 3)
  assert.equal(view!.emoji, '😋')
  assert.equal(view!.label, '好吃')
  assert.equal(view!.tone, 'good')
  assert.equal(view!.feedback, '很香')
  assert.deepEqual(view!.tags, ['a', 'b', 'c', 'd'])
  assert.equal(view!.images.length, 3)
  assert.equal(view!.reply, '谢谢支持')
  assert.equal(view!.replyTime, '12:30')
  assert.ok(view!.dishes.indexOf('红烧肉') > -1)
  assert.equal(view!.amount, 20)
})

test('buildReviewView 只接受已完成且评分 1~3 的订单', () => {
  const base = { id: 'o', status: 'completed', rating: 3 }
  assert.equal(buildReviewView(null), null)
  assert.equal(buildReviewView(undefined), null)
  assert.equal(buildReviewView({ ...base, status: 'ready' }), null)
  assert.equal(buildReviewView({ ...base, rating: 0 }), null)
  assert.equal(buildReviewView({ ...base, rating: 4 }), null)
  assert.equal(buildReviewView({ ...base, rating: undefined }), null)
})

test('reviewDishesText 超过 3 样折叠，异常条目容错', () => {
  const items = [
    { name: '红烧肉' },
    null,
    { name: '番茄炒蛋' },
    { name: '' },
    { name: '清蒸鱼' }
  ]
  const text = reviewDishesText(items)
  assert.ok(text.indexOf('红烧肉') > -1)
  assert.ok(text.indexOf('未命名') > -1)
  assert.equal(text.indexOf('清蒸鱼'), -1)
  assert.ok(text.endsWith('等 4 样'))
  assert.equal(reviewDishesText([]), '')
  assert.equal(reviewDishesText(undefined as any), '')
  assert.equal(reviewDishesText('bad' as any), '')
  assert.ok(reviewDishesText([{ name: '米饭' }]).endsWith('米饭'))
  const three = reviewDishesText([{ name: '米饭' }, { name: '清蒸鱼' }, { name: '红烧肉' }])
  assert.ok(three.indexOf('米饭') > -1 && three.indexOf('清蒸鱼') > -1 && three.indexOf('红烧肉') > -1)
  assert.equal(three.indexOf('等 '), -1)
})

test('buildReviewView 缺省字段与非法时间金额容错', () => {
  const ts = new Date(2021, 2, 8, 9, 5).getTime()
  const fromCreated = buildReviewView({
    id: 'o2',
    status: 'completed',
    rating: 1,
    meal: 'dinner',
    createdAt: ts,
    ratingTags: 'bad',
    ratingImages: null,
    items: 'oops',
    amount: 'abc'
  })
  assert.ok(fromCreated)
  assert.equal(fromCreated!.dateText, '3月8日')
  assert.equal(fromCreated!.mealText, '晚餐')
  assert.equal(fromCreated!.timeText, '09:05')
  assert.equal(fromCreated!.label, '翻车')
  assert.deepEqual(fromCreated!.tags, [])
  assert.deepEqual(fromCreated!.images, [])
  assert.equal(fromCreated!.dishes, '')
  assert.equal(fromCreated!.amount, 0)
  assert.equal(fromCreated!.replyTime, '')

  const noTime = buildReviewView({
    _id: 'o3',
    status: 'completed',
    rating: 2,
    createdAt: 'not-a-number'
  })
  assert.ok(noTime)
  assert.equal(noTime!.id, 'o3')
  assert.equal(noTime!.dateText, '—')
  assert.equal(noTime!.timeText, '')
})
