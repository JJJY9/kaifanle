import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DISH_BANK } from '../miniprogram/utils/dish-bank'
import { DISH_ART } from '../miniprogram/utils/dish-art-map'
import { dishEmoji } from '../miniprogram/utils/dish-emoji'

declare const require: any
declare const __dirname: string

const fs = require('fs')
const path = require('path')
const ROOT = path.resolve(__dirname, '..', '..')
const seed = require('../../cloudfunctions/api/seed')

test('DISH_ART 引用的插画文件全部存在且没有孤儿文件', () => {
  const names = Object.keys(DISH_ART)
  assert.ok(names.length > 0)
  names.forEach(name => {
    const file = path.join(ROOT, 'miniprogram', DISH_ART[name])
    assert.equal(fs.existsSync(file), true, `缺少插画文件: ${DISH_ART[name]}`)
  })
  const dir = path.join(ROOT, 'miniprogram', 'images', 'dishes')
  const files = fs.readdirSync(dir)
  const referenced = names.map(name => DISH_ART[name].split('/').pop())
  files.forEach(file => {
    assert.equal(
      referenced.indexOf(file) > -1,
      true,
      `孤儿插画文件未被 DISH_ART 引用: ${file}`
    )
  })
  assert.equal(files.length, referenced.length)
})

test('DISH_BANK 字段完整、分类合法且都有插画与 emoji', () => {
  const categories = seed.categories.map((item: any) => item.id)
  const meals = ['breakfast', 'lunch', 'dinner']
  const seen: Record<string, boolean> = {}
  DISH_BANK.forEach(dish => {
    assert.equal(typeof dish.name, 'string')
    assert.ok(dish.name.trim().length > 0)
    assert.equal(Boolean(seen[dish.name]), false, `菜名重复: ${dish.name}`)
    seen[dish.name] = true
    assert.equal(
      categories.indexOf(dish.categoryId) > -1,
      true,
      `${dish.name} 分类不存在: ${dish.categoryId}`
    )
    assert.equal(typeof dish.price, 'number')
    assert.ok(isFinite(dish.price) && dish.price >= 0)
    assert.equal(/^#[0-9A-Fa-f]{6}$/.test(dish.color), true, dish.name)
    assert.ok(Array.isArray(dish.meals) && dish.meals.length > 0, dish.name)
    dish.meals.forEach(meal => {
      assert.equal(meals.indexOf(meal) > -1, true, `${dish.name} 餐次非法`)
    })
    assert.equal(dish.status, 'on', dish.name)
    assert.equal(typeof dish.desc, 'string')
    assert.ok(dish.desc.length > 0, dish.name)
    assert.equal(typeof dish.recipe, 'string')
    assert.ok(dish.recipe.length > 0, dish.name)
    assert.equal(
      Boolean(DISH_ART[dish.name]),
      true,
      `${dish.name} 缺少插画映射`
    )
    assert.equal(Boolean(dishEmoji(dish.name, dish.categoryId)), true)
  })
})

test('seed 默认菜单分类与菜品自洽且有插画与 emoji', () => {
  const categoryIds = seed.categories.map((item: any) => item.id)
  const seenId: Record<string, boolean> = {}
  const seenName: Record<string, boolean> = {}
  seed.categories.forEach((category: any) => {
    assert.ok(category.id && category.name)
    assert.equal(Boolean(seenId[category.id]), false)
    seenId[category.id] = true
  })
  seed.dishes.forEach((dish: any) => {
    assert.equal(Boolean(dish.id), true)
    assert.equal(Boolean(seenId[dish.id]), false, `菜品 id 重复: ${dish.id}`)
    seenId[dish.id] = true
    assert.equal(Boolean(seenName[dish.name]), false, `菜名重复: ${dish.name}`)
    seenName[dish.name] = true
    assert.equal(categoryIds.indexOf(dish.categoryId) > -1, true, dish.name)
    assert.equal(typeof dish.price, 'number')
    assert.ok(isFinite(dish.price) && dish.price >= 0)
    assert.equal(Boolean(DISH_ART[dish.name]), true, dish.name)
    assert.equal(Boolean(dishEmoji(dish.name, dish.categoryId)), true)
  })
})
