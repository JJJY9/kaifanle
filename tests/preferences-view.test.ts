import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  buildProfileForm,
  buildSpecialHint,
  isValidDateKey,
  occurrencesUntil,
  relativeText,
  splitProfileList
} from '../miniprogram/utils/preferences-view'

test('splitProfileList 去重、每项截 8 字、最多 8 项', () => {
  assert.deepEqual(splitProfileList('香菜，葱、姜 蒜\n花椒'), [
    '香菜',
    '葱',
    '姜',
    '蒜',
    '花椒'
  ])
  assert.deepEqual(splitProfileList('香菜,香菜,, 香菜 '), ['香菜'])
  // 与服务端 normalizeProfile 同口径：先按每项 8 字截断再去重
  assert.deepEqual(
    splitProfileList('不吃香菜和葱姜蒜末，不吃香菜和葱姜蒜不吃'),
    ['不吃香菜和葱姜蒜']
  )
  assert.deepEqual(
    splitProfileList('一二三四五六七八、九十一二三四五六七八九十'),
    ['一二三四五六七八', '九十一二三四五六']
  )
  assert.deepEqual(splitProfileList('1 2 3 4 5 6 7 8 9 10'), [
    '1',
    '2',
    '3',
    '4',
    '5',
    '6',
    '7',
    '8'
  ])
  assert.deepEqual(splitProfileList(''), [])
  assert.deepEqual(splitProfileList('   '), [])
})

test('isValidDateKey 校验真实日历日期', () => {
  assert.equal(isValidDateKey('2000-02-29'), true)
  assert.equal(isValidDateKey('2026-12-16'), true)
  assert.equal(isValidDateKey('2026-02-29'), false)
  assert.equal(isValidDateKey('2026-02-31'), false)
  assert.equal(isValidDateKey('2026-13-01'), false)
  assert.equal(isValidDateKey('2026-00-10'), false)
  assert.equal(isValidDateKey('2026-04-00'), false)
  assert.equal(isValidDateKey('1899-12-31'), false)
  assert.equal(isValidDateKey('2101-01-01'), false)
  assert.equal(isValidDateKey('2026-1-1'), false)
  assert.equal(isValidDateKey(''), false)
})

test('occurrencesUntil / relativeText 按北京时间算倒计时', () => {
  const now = Date.parse('2026-12-16T10:00:00+08:00')
  assert.equal(occurrencesUntil('2000-12-16', now), 0)
  assert.equal(occurrencesUntil('2000-12-17', now), 1)
  assert.equal(occurrencesUntil('2000-12-21', now), 5)
  // 今年的已过，算到明年的下一次
  assert.equal(occurrencesUntil('2000-12-15', now), 364)
  // 闰日生日平年落在 2 月 28 日：12/16 起 15 + 31 + 28 = 74 天
  assert.equal(occurrencesUntil('2000-02-29', now), 74)
  assert.equal(occurrencesUntil('2026-02-31', now), null)
  assert.equal(occurrencesUntil('', now), null)
  // 北京时间已跨年而 UTC 还在 12-31 时按北京今天计算
  const newYearEve = Date.parse('2026-12-31T23:30:00+08:00')
  assert.equal(occurrencesUntil('2000-01-01', newYearEve), 1)
  assert.equal(relativeText('2000-12-16', now), '今天')
  assert.equal(relativeText('2000-12-17', now), '明天')
  assert.equal(relativeText('2000-12-21', now), '还有 5 天')
  assert.equal(relativeText('bad', now), '')
})

test('buildSpecialHint 组合与非法日期忽略', () => {
  const now = Date.parse('2026-12-16T10:00:00+08:00')
  assert.equal(
    buildSpecialHint('2000-12-21', '2000-12-16', now),
    '生日还有 5 天，纪念日今天'
  )
  assert.equal(buildSpecialHint('', '2000-12-17', now), '纪念日明天')
  assert.equal(buildSpecialHint('2026-02-31', '', now), '')
  assert.equal(buildSpecialHint('', '', now), '')
})

test('buildProfileForm 容错畸形档案字段', () => {
  const now = Date.parse('2026-12-16T10:00:00+08:00')
  assert.deepEqual(buildProfileForm(null, now), {
    dislikesText: '',
    tastesText: '',
    address: '',
    birthday: '',
    anniversary: '',
    specialHint: ''
  })
  assert.deepEqual(
    buildProfileForm(
      {
        dislikes: ['香菜', '', ' 葱 ', null],
        tastes: '微辣',
        address: 123,
        birthday: '2000-12-17',
        anniversary: '2026-02-31'
      },
      now
    ),
    {
      dislikesText: '香菜，葱',
      tastesText: '',
      address: '123',
      birthday: '2000-12-17',
      anniversary: '',
      specialHint: '生日明天'
    }
  )
})
