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
  const ids = Array.isArray(dishIds) ? dishIds : []
  const picked: Dish[] = []
  ids.forEach(id => {
    const dish = dishMap[id]
    if (
      dish &&
      dish.status !== 'off' &&
      Array.isArray(dish.meals) &&
      dish.meals.indexOf(meal) > -1
    ) {
      picked.push(dish)
    }
  })
  return { picked, missing: ids.length - picked.length }
}
