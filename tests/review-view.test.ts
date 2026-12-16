import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  buildReviewList,
  buildReviewView,
  filterReviews,
  parseReviewFilter,
  parseReviewMeal,
  parseReviewSort,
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

test('parseReviewFilter/Meal/Sort 白名单解析', () => {
  assert.equal(parseReviewFilter('3'), '3')
  assert.equal(parseReviewFilter(1), '1')
  assert.equal(parseReviewFilter('all'), 'all')
  assert.equal(parseReviewFilter('9'), null)
  assert.equal(parseReviewFilter(undefined), null)
  assert.equal(parseReviewFilter(''), null)
  assert.equal(parseReviewMeal('lunch'), 'lunch')
  assert.equal(parseReviewMeal('all'), 'all')
  assert.equal(parseReviewMeal('supper'), null)
  assert.equal(parseReviewMeal(null), null)
  assert.equal(parseReviewSort('rating'), 'rating')
  assert.equal(parseReviewSort('new'), 'new')
  assert.equal(parseReviewSort('hot'), null)
  assert.equal(parseReviewSort(undefined), null)
})

test('buildReviewList 排序、统计与筛选计数', () => {
  const orders = [
    { id: 'a', status: 'completed', rating: 3, ratedAt: 100, ownerReply: '谢谢', meal: 'lunch' },
    { id: 'b', status: 'completed', rating: 1, ratedAt: 300, meal: 'dinner', ratingImages: ['x'] },
    { id: 'c', status: 'completed', rating: 3, ratedAt: 200, ratingImages: ['y', 'z'], meal: 'lunch' },
    { id: 'd', status: 'completed', rating: 2, createdAt: 50, meal: 'breakfast' },
    { id: 'e', status: 'ready', rating: 3 },
    { id: 'f', status: 'completed', rating: 0 },
    null
  ]
  const summary = buildReviewList(orders as any)
  assert.deepEqual(
    summary.reviews.map(review => review.id),
    ['b', 'c', 'a', 'd']
  )
  assert.equal(summary.stats.count, 4)
  assert.equal(summary.stats.goodRate, 50)
  assert.equal(summary.stats.replies, 1)
  assert.deepEqual(
    summary.filters.map(item => [item.key, item.count]),
    [
      ['all', 4],
      ['3', 2],
      ['2', 1],
      ['1', 1]
    ]
  )
  assert.equal(summary.imageCount, 2)
  assert.equal(summary.replyCount, 1)
  const empty = buildReviewList('bad' as any)
  assert.equal(empty.reviews.length, 0)
  assert.equal(empty.stats.goodRate, 0)
  assert.equal(empty.filters[0].count, 0)
})

test('filterReviews 组合筛选、排序与空态文案', () => {
  const orders = [
    { id: 'a', status: 'completed', rating: 3, ratedAt: 100, ownerReply: '谢谢', meal: 'lunch' },
    { id: 'b', status: 'completed', rating: 1, ratedAt: 300, meal: 'dinner', ratingImages: ['x'] },
    { id: 'c', status: 'completed', rating: 2, ratedAt: 200, ratingImages: ['y'], meal: 'lunch' }
  ]
  const { reviews } = buildReviewList(orders as any)
  const base = {
    filter: 'all' as const,
    meal: 'all' as const,
    sort: 'new' as const,
    onlyImages: false,
    onlyReplied: false
  }
  const all = filterReviews(reviews, base)
  assert.deepEqual(all.display.map(r => r.id), ['b', 'c', 'a'])
  assert.equal(all.emptyText, '还没有评价')
  // 不改原数组
  assert.deepEqual(reviews.map(r => r.id), ['b', 'c', 'a'])

  const byRating = filterReviews(reviews, { ...base, sort: 'rating' })
  assert.deepEqual(byRating.display.map(r => r.id), ['a', 'c', 'b'])

  const bad = filterReviews(reviews, { ...base, filter: '1' })
  assert.deepEqual(bad.display.map(r => r.id), ['b'])
  assert.equal(bad.emptyText, '还没有「翻车」的评价')

  const lunchImages = filterReviews(reviews, {
    ...base,
    meal: 'lunch',
    onlyImages: true
  })
  assert.deepEqual(lunchImages.display.map(r => r.id), ['c'])
  assert.equal(lunchImages.emptyText, '还没有午餐带图的评价')
  const lunchScoped = filterReviews(reviews, {
    ...base,
    meal: 'lunch',
    onlyReplied: true,
    onlyImages: true
  })
  assert.equal(lunchScoped.emptyText, '还没有午餐有回复的带图的评价')

  const none = filterReviews(reviews, {
    ...base,
    filter: '2',
    meal: 'dinner'
  })
  assert.equal(none.display.length, 0)
  assert.equal(none.emptyText, '还没有晚餐「一般」的评价')

  // 非法筛选值回落全部，畸形图片字段不抛错
  const malformed = filterReviews(
    [{ id: 'z', rating: 3, meal: 'lunch', images: undefined as any, reply: '' } as any],
    { filter: '9' as any, meal: 'x' as any, onlyImages: true }
  )
  assert.equal(malformed.display.length, 0)
  assert.equal(filterReviews('bad' as any, base).display.length, 0)
})
