import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  buildWishView,
  filterWishView,
  planCountdownText
} from '../miniprogram/utils/wish-view'

// 用本地时间构造，保证「今天」是设备本地日历日 2026-12-16
function localTime(y: number, m: number, d: number, h = 12): number {
  return new Date(y, m - 1, d, h, 0, 0).getTime()
}

const NOW = localTime(2026, 12, 16)

test('planCountdownText：今天/明天/未来/已过与跨年跨月', () => {
  assert.equal(planCountdownText('2026-12-16', NOW), '今天安排')
  assert.equal(planCountdownText('2026-12-17', NOW), '明天安排')
  assert.equal(planCountdownText('2026-12-20', NOW), '还有 4 天')
  assert.equal(planCountdownText('2026-12-14', NOW), '已过 2 天')
  assert.equal(planCountdownText(' 2027-01-01 ', NOW), '还有 16 天')
  assert.equal(
    planCountdownText('2027-01-01', localTime(2026, 12, 31, 23)),
    '明天安排'
  )
  assert.equal(
    planCountdownText('2026-12-31', localTime(2027, 1, 1, 0)),
    '已过 1 天'
  )
})

test('planCountdownText：非法日期与非 YYYY-MM-DD 文本返回空串', () => {
  assert.equal(planCountdownText('', NOW), '')
  assert.equal(planCountdownText('明天晚餐', NOW), '')
  assert.equal(planCountdownText('2026-02-31', NOW), '')
  assert.equal(planCountdownText('2026-13-01', NOW), '')
  assert.equal(planCountdownText('2026-1-5', NOW), '')
  assert.equal(planCountdownText('2026-12-16T00:00:00', NOW), '')
  // 非法 now 不崩溃，回退到当前时间，极早日期必为「已过」
  assert.equal(planCountdownText('2000-01-01', NaN).indexOf('已过 '), 0)
})

test('buildWishView：非数组输入返回空视图', () => {
  for (const input of [null, undefined, 'oops', 123, { length: 2 }]) {
    const result = buildWishView(input, NOW)
    assert.deepEqual(result.wishes, [])
    assert.deepEqual(
      result.filters.map(f => f.key),
      ['all', 'pending', 'planned', 'done']
    )
    assert.equal(
      result.filters.every(f => f.count === 0),
      true
    )
  }
})

test('buildWishView：畸形条目跳过，字段缺失与非法值兜底', () => {
  const result = buildWishView(
    [
      null,
      'str',
      123,
      { content: '没有 id 的愿望' },
      { id: '  ', content: '空白 id' },
      {
        _id: 'doc1',
        content: 5,
        status: 'weird',
        createdAt: 'bad',
        plannedDate: '明天',
        reply: '  周末给你做  '
      },
      {
        id: 99,
        content: '想喝奶茶',
        status: 'planned',
        plannedDate: ' 2026-12-17 ',
        reply: '',
        createdAt: NOW - 1000,
        extra: 'keep-me'
      },
      {
        id: 'done-1',
        content: '想吃火锅',
        status: 'done',
        plannedDate: '2026-12-15',
        reply: '吃上了',
        createdAt: NOW - 2000
      }
    ],
    NOW
  )
  assert.equal(result.wishes.length, 3)
  const doc1 = result.wishes[0]
  assert.equal(doc1.id, 'doc1')
  assert.equal(doc1.content, '5')
  assert.equal(doc1.status, 'pending')
  assert.equal(doc1.statusText, '待安排')
  assert.equal(doc1.dateText, '')
  assert.equal(doc1.plannedDate, '明天')
  assert.equal(doc1.planCountdown, '')
  assert.equal(doc1.reply, '周末给你做')

  const planned = result.wishes[1]
  assert.equal(planned.id, '99')
  assert.equal(planned.plannedDate, '2026-12-17')
  assert.equal(planned.planCountdown, '明天安排')
  assert.equal(planned.dateText.length > 0, true)
  assert.equal(planned.extra, 'keep-me')

  const done = result.wishes[2]
  assert.equal(done.statusText, '已吃上')
  assert.equal(done.planCountdown, '')
  assert.equal(done.plannedDate, '2026-12-15')

  const counts = result.filters.map(f => `${f.key}:${f.count}`)
  assert.deepEqual(counts, ['all:3', 'pending:1', 'planned:1', 'done:1'])
})

test('filterWishView：按状态筛选、非法筛选回落全部且不改原数组', () => {
  const view = buildWishView(
    [
      { id: 'a', content: '一', status: 'pending' },
      { id: 'b', content: '二', status: 'planned', plannedDate: '2026-12-18' },
      { id: 'c', content: '三', status: 'done' }
    ],
    NOW
  )
  const all = filterWishView(view.wishes, 'all')
  assert.equal(all.length, 3)
  assert.notEqual(all, view.wishes)
  assert.deepEqual(
    filterWishView(view.wishes, 'pending').map(w => w.id),
    ['a']
  )
  assert.deepEqual(
    filterWishView(view.wishes, 'planned').map(w => w.id),
    ['b']
  )
  assert.deepEqual(
    filterWishView(view.wishes, 'done').map(w => w.id),
    ['c']
  )
  assert.equal(filterWishView(view.wishes, 'unknown').length, 3)
  assert.deepEqual(filterWishView(null as any, 'pending'), [])
})
