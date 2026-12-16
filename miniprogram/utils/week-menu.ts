import type { Dish, MealId } from '../services/types'

export interface MealDishPick {
  picked: Dish[]
  missing: number
}

// 周饭表里一餐可见的菜品：已下架、已删除、或不再供应这一餐的菜都算缺失，
// 与首页菜单和结算页「这一餐不供应」的拦截口径保持一致
export function pickMealDishes(
  dishIds: string[],
  dishMap: Record<string, Dish>,
  meal: MealId
): MealDishPick {
  const raw = Array.isArray(dishIds) ? dishIds : []
  // 菜单里重复的 dishId 只展示一次，否则列表会出现重复 key 的菜品卡
  const seen: Record<string, boolean> = {}
  const picked: Dish[] = []
  let missing = 0
  raw.forEach(rawId => {
    const id = String(rawId == null ? '' : rawId)
    if (seen[id]) {
      return
    }
    seen[id] = true
    const dish = dishMap ? dishMap[id] : undefined
    if (
      dish &&
      dish.status !== 'off' &&
      Array.isArray(dish.meals) &&
      dish.meals.indexOf(meal) > -1
    ) {
      picked.push(dish)
    } else {
      missing += 1
    }
  })
  return { picked, missing }
}
