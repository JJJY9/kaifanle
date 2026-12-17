import { test } from 'node:test'
import assert from 'node:assert/strict'
import { categoryStatsToCsv, dishRowsToCsv } from '../miniprogram/utils/report-csv'

test('categoryStatsToCsv 空数据与非数组返回空串', () => {
  assert.equal(categoryStatsToCsv([]), '')
  assert.equal(categoryStatsToCsv(null as any), '')
  assert.equal(categoryStatsToCsv(undefined as any), '')
})

test('categoryStatsToCsv 输出 BOM、表头、空毛利与引号转义', () => {
  const csv = categoryStatsToCsv([
    { name: '主食"区"', qty: 3, revenue: 36.5, cost: 12, profit: 24.5, margin: 67 },
    { name: '汤', qty: 0, revenue: 0, cost: null, profit: null, margin: null }
  ])
  assert.equal(csv.charCodeAt(0), 0xfeff)
  const lines = csv.slice(1).split('\n')
  assert.equal(lines.length, 3)
  assert.equal(lines[0], '分类,份数,营收,成本,毛利,毛利率')
  assert.equal(
    lines[1],
    '"主食""区""","3","36.5","12","24.5","67%"'
  )
  assert.equal(lines[2], '"汤","0","0","","",""')
})

test('dishRowsToCsv 映射状态文案并保留零值与空成本', () => {
  const csv = dishRowsToCsv([
    { name: '番茄牛腩饭', status: 'on', qty: 2, revenue: 36, cost: 12, profit: 24, margin: 67 },
    { name: '售罄菜', status: 'soldout', qty: 0, revenue: 0, cost: null, profit: null, margin: null },
    { name: '下架菜', status: 'off', qty: 1, revenue: 10 },
    { name: '缺状态菜', qty: 1, revenue: 8, cost: 0, profit: 8, margin: 100 }
  ])
  assert.equal(csv.charCodeAt(0), 0xfeff)
  const lines = csv.slice(1).split('\n')
  assert.equal(lines.length, 5)
  assert.equal(lines[0], '菜品,状态,销量,营收,成本,毛利,毛利率')
  assert.ok(lines[1].startsWith('"番茄牛腩饭","供应中","2","36","12","24","67%"'))
  assert.equal(lines[2], '"售罄菜","售罄","0","0","","",""')
  assert.ok(lines[3].startsWith('"下架菜","已下架","1","10","","",""'))
  assert.ok(lines[4].startsWith('"缺状态菜","供应中","1","8","0","8","100%"'))
})

test('dishRowsToCsv 空数据与非数组返回空串', () => {
  assert.equal(dishRowsToCsv([]), '')
  assert.equal(dishRowsToCsv(null as any), '')
})

test('report CSV 分类/菜品名公式前缀加单引号，畸形条目跳过不抛错，负数金额保持数值', () => {
  const cats = categoryStatsToCsv([
    { name: '=1+1', qty: 1, revenue: 10, cost: 12, profit: -2, margin: -20 },
    null,
  ])
  const catLines = cats.slice(1).split('\n')
  assert.equal(catLines.length, 3)
  assert.equal(catLines[1], '"\'=1+1","1","10","12","-2","-20%"')
  assert.equal(catLines[2], '"","","","","",""')

  const dishes = dishRowsToCsv([
    { name: '+cmd', status: 'on', qty: 1, revenue: 10, cost: 12, profit: -2, margin: -20 },
    undefined,
  ])
  const dishLines = dishes.slice(1).split('\n')
  assert.equal(dishLines.length, 3)
  assert.ok(dishLines[1].startsWith('"\'+cmd","供应中","1","10","12","-2","-20%"'))
  assert.equal(dishLines[2], '"","供应中","","","","",""')
})
