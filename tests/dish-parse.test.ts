import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  splitDishList,
  parseDishImportRows,
  mealText,
  buildImportResult
} from '../miniprogram/utils/dish-parse'

const categories: any[] = [
  { id: 'staple', name: '主食', color: '#FFD23F' },
  { id: 'stirfry', name: '小炒', color: '#2D9CFF' },
  { id: 'soup', name: '汤羹', color: '#2FBF71' },
  { id: 'drink', name: '饮品', color: '#FF5C8A' }
]

test('splitDishList 按中英文逗号、顿号与空白切分并去空', () => {
  assert.deepEqual(splitDishList('招牌，微辣、下饭 好吃,', 5), [
    '招牌',
    '微辣',
    '下饭',
    '好吃'
  ])
  assert.deepEqual(splitDishList('', 5), [])
  assert.deepEqual(splitDishList('  , ， ', 5), [])
})

test('splitDishList 先按数量截断再按单项长度截断（与服务端一致）', () => {
  const tags = splitDishList('一二三四五六七八九十，招牌，下饭，新品', 3, 4)
  assert.deepEqual(tags, ['一二三四', '招牌', '下饭'])
  // 空白切出来的长串截断后仍保留
  assert.deepEqual(splitDishList('花生牛奶鸡蛋', 6, 4), ['花生牛奶'])
})

test('parseDishImportRows 解析示例行（餐次、库存、成本、分类）', () => {
  const rows = parseDishImportRows(
    '番茄炒蛋,12,小炒,午晚,20,5\n紫菜蛋花汤,6,汤羹,午晚\n豆浆,3,饮品,早,50,1.5',
    categories
  )
  assert.equal(rows.length, 3)
  assert.ok(rows.every(row => row.error === ''))
  assert.equal(rows[0].categoryId, 'stirfry')
  assert.deepEqual(rows[0].meals, ['lunch', 'dinner'])
  assert.equal(rows[0].stock, 20)
  assert.equal(rows[0].stockText, '20 份')
  assert.equal(rows[0].cost, 5)
  assert.equal(rows[0].costText, '¥5')
  assert.equal(rows[1].stock, -1)
  assert.equal(rows[1].stockText, '不限量')
  assert.equal(rows[1].costText, '成本未填')
  assert.deepEqual(rows[2].meals, ['breakfast'])
  assert.equal(rows[2].mealsText, '早餐')
  assert.equal(rows[2].cost, 1.5)
})

test('parseDishImportRows 库存 -1 表示不限量，非法库存报错', () => {
  const rows = parseDishImportRows(
    'A菜,5,主食,午,-1\nB菜,5,主食,午,-2\nC菜,5,主食,午,10000\nD菜,5,主食,午,abc\nE菜,5,主食,午,2.9',
    categories
  )
  assert.equal(rows[0].error, '')
  assert.equal(rows[0].stock, -1)
  assert.equal(rows[0].stockText, '不限量')
  assert.equal(rows[1].error, '库存不对')
  assert.equal(rows[2].error, '库存不对')
  assert.equal(rows[3].error, '库存不对')
  assert.equal(rows[4].error, '')
  assert.equal(rows[4].stock, 2)
})

test('parseDishImportRows 无法识别的餐次文案报错，留空默认午晚', () => {
  const rows = parseDishImportRows(
    'A菜,5,主食,全天\nB菜,5,主食,\nC菜,5,主食,早午晚',
    categories
  )
  assert.equal(rows[0].error, '餐次只写早/午/晚')
  assert.deepEqual(rows[0].meals, ['lunch', 'dinner'])
  assert.equal(rows[1].error, '')
  assert.deepEqual(rows[1].meals, ['lunch', 'dinner'])
  assert.equal(rows[2].error, '')
  assert.deepEqual(rows[2].meals, ['breakfast', 'lunch', 'dinner'])
  assert.equal(rows[2].mealsText, '早餐/午餐/晚餐')
})

test('parseDishImportRows 同批重名只保留第一道，前面有误的行不占名额', () => {
  const rows = parseDishImportRows(
    '招牌菜,10,主食,午\n招牌菜,12,主食,午\n招牌菜,8,主食,午\n坏价菜,abc,主食,午\n坏价菜,9,主食,午',
    categories
  )
  assert.equal(rows[0].error, '')
  assert.equal(rows[1].error, '菜名和前面重复')
  assert.equal(rows[2].error, '菜名和前面重复')
  assert.equal(rows[3].error, '价格不对')
  assert.equal(rows[4].error, '')
})

test('parseDishImportRows 缺菜名/缺价格/价格越界/分类不存在/成本非法', () => {
  const rows = parseDishImportRows(
    ',5,主食,午\n无价菜,,主食,午\n贵菜,1000,主食,午\n怪菜,5,夜宵,午\n负本菜,5,主食,午,,-3\n小数本,5,主食,午,50,3.456',
    categories
  )
  assert.equal(rows[0].error, '缺少菜名')
  assert.equal(rows[1].error, '缺少价格')
  assert.equal(rows[2].error, '价格不对')
  assert.equal(rows[3].error, '分类「夜宵」不存在')
  assert.equal(rows[3].categoryId, '')
  assert.equal(rows[4].error, '成本不对')
  assert.equal(rows[5].error, '')
  assert.equal(rows[5].cost, 3.46)
})

test('parseDishImportRows 分类名为空默认主食，忽略空行与行内空白', () => {
  const rows = parseDishImportRows(
    '\n  白米饭 , 2 , , 午 ,  \n\n',
    categories
  )
  assert.equal(rows.length, 1)
  assert.equal(rows[0].name, '白米饭')
  assert.equal(rows[0].price, 2)
  assert.equal(rows[0].categoryName, '主食')
  assert.equal(rows[0].categoryId, 'staple')
  assert.equal(rows[0].error, '')
})

test('mealText 输出中文餐次', () => {
  assert.equal(mealText(['breakfast', 'dinner']), '早餐/晚餐')
  assert.equal(mealText([]), '')
})

test('parseDishImportRows 分类未加载时提示分类未加载而不是分类不存在', () => {
  const rows = parseDishImportRows(
    'A菜,5,小炒,午\nB菜,5,夜宵,午',
    [],
    { categoriesUnavailable: true }
  )
  assert.equal(rows[0].error, '分类还没加载出来')
  assert.equal(rows[1].error, '分类还没加载出来')
  const normal = parseDishImportRows('A菜,5,小炒,午', [])
  assert.equal(normal[0].error, '分类「小炒」不存在')
})

test('buildImportResult 汇总成功数并列出失败原因', () => {
  assert.deepEqual(buildImportResult(3, []), {
    text: '成功导入 3 道',
    warn: false
  })
  const partial = buildImportResult(2, [
    { name: '番茄炒蛋', reason: '已有同名菜品' },
    { name: '坏行', reason: '价格不对' }
  ])
  assert.equal(
    partial.text,
    '成功导入 2 道，跳过 2 道（番茄炒蛋：已有同名菜品；坏行：价格不对）'
  )
  assert.equal(partial.warn, false)
  const allFailed = buildImportResult(0, [
    { name: 'A', reason: '权限不足' },
    { name: 'B', reason: '权限不足' },
    { name: '', reason: '缺少菜名' },
    { name: 'D', reason: '保存失败' }
  ])
  assert.equal(
    allFailed.text,
    '成功导入 0 道，跳过 4 道（A：权限不足；B：权限不足；（空）：缺少菜名 等 4 道）'
  )
  assert.equal(allFailed.warn, true)
})
