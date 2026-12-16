import { test } from 'node:test'
import assert from 'node:assert/strict'
import { dishEmoji } from '../miniprogram/utils/dish-emoji'
import { DISH_BANK } from '../miniprogram/utils/dish-bank'

test('dishEmoji 具体点心规则不被通用食材规则遮蔽', () => {
  // 含「蛋」的蛋糕不再被 /蛋/ 抢成煎蛋
  assert.equal(dishEmoji('芝士蛋糕'), '🍰')
  assert.equal(dishEmoji('戚风蛋糕'), '🍰')
  assert.equal(dishEmoji('鸡蛋糕'), '🍰')
  assert.equal(dishEmoji('提拉米苏'), '🍰')
  assert.equal(dishEmoji('巧克力布朗尼'), '🍰')
  // 含「蛋」的布丁/布蕾优先命中布蕾规则
  assert.equal(dishEmoji('蛋奶烤布蕾'), '🍮')
  assert.equal(dishEmoji('鸡蛋布丁'), '🍮')
  assert.equal(dishEmoji('焦糖布丁'), '🍮')
  // 「饼干」不再被 /饼/ 抢成松饼
  assert.equal(dishEmoji('饼干'), '🍪')
  assert.equal(dishEmoji('曲奇饼干'), '🍪')
  assert.equal(dishEmoji('提子奶酥'), '🍪')
})

test('dishEmoji 调整顺序后其它规则仍按预期命中', () => {
  assert.equal(dishEmoji('葡式蛋挞'), '🥧')
  assert.equal(dishEmoji('煎蛋三明治'), '🥪')
  assert.equal(dishEmoji('番茄炒蛋'), '🍳')
  assert.equal(dishEmoji('蛋炒饭'), '🍛')
  assert.equal(dishEmoji('皮蛋瘦肉粥'), '🥣')
  assert.equal(dishEmoji('虾仁滑蛋'), '🍤')
  assert.equal(dishEmoji('葱油饼'), '🥞')
  assert.equal(dishEmoji('铜锣烧'), '🥞')
  assert.equal(dishEmoji('华夫饼'), '🧇')
  assert.equal(dishEmoji('香草冰淇淋'), '🍦')
  assert.equal(dishEmoji('水果酸奶杯'), '🍨')
  assert.equal(dishEmoji('双皮奶'), '🍮')
  assert.equal(dishEmoji('绿豆糕'), '🍡')
  assert.equal(dishEmoji('肉松小贝'), '🧁')
})

test('dishEmoji 无匹配时按分类兜底，缺名/未知分类返回餐盘', () => {
  assert.equal(dishEmoji('', 'staple'), '🍚')
  assert.equal(dishEmoji('招牌乱炖', 'stirfry'), '🥘')
  assert.equal(dishEmoji('神秘饮品', 'drink'), '🥤')
  assert.equal(dishEmoji('未知菜', 'other'), '🍽️')
  assert.equal(dishEmoji('未知菜'), '🍽️')
  assert.equal(dishEmoji(undefined as any), '🍽️')
  assert.equal(dishEmoji(null as any, 'soup'), '🍲')
})

test('dishEmoji 内置菜品库全部能匹配且无蛋糕/布丁被识别成煎蛋', () => {
  DISH_BANK.forEach(dish => {
    const emoji = dishEmoji(dish.name, dish.categoryId)
    assert.equal(Boolean(emoji), true, `${dish.name} 应有占位 emoji`)
    if (/蛋糕|布丁|布蕾/.test(dish.name)) {
      assert.notEqual(emoji, '🍳', `${dish.name} 不应是煎蛋 ${emoji}`)
    }
  })
})
