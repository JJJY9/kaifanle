import type { Dish, Order } from '../services/types'
import { cart } from '../store/cart'
import { roundMoney } from './format'

const MEALS = ['breakfast', 'lunch', 'dinner']

export interface ReorderResult {
  added: number
  skipped: number
}

// 按当前菜价和供应状态把历史订单重新加购；下架/售罄/不供应这一餐/不在目标日期菜单里的菜跳过。
// menuDishIds 为目标日期该餐次激活菜单的菜品 id 列表（无菜单或读取失败时传 null 不做菜单过滤）。
export function addOrderToCart(
  order: Order,
  date: string,
  dishes: Dish[] | null,
  menuDishIds?: string[] | null
): ReorderResult {
  const dishMap: Record<string, Dish> = {}
  if (Array.isArray(dishes)) {
    dishes.forEach(dish => {
      if (dish && dish.id) {
        dishMap[dish.id] = dish
      }
    })
  }
  const meal = order.meal
  const mealValid = MEALS.indexOf(meal) > -1
  const menuFilter = Array.isArray(menuDishIds) ? menuDishIds : null
  // 同一道菜可能因规格/备注不同拆成多行，库存额度要跨行共享，不能每行各自按总库存取 min
  const remainingStock: Record<string, number> = {}
  let added = 0
  let skipped = 0
  ;(Array.isArray(order.items) ? order.items : []).forEach(item => {
    if (!item || !item.dishId) {
      skipped++
      return
    }
    const rawQty = Math.floor(Number(item.qty))
    if (!Number.isFinite(rawQty) || rawQty < 1) {
      skipped++
      return
    }
    const specs = Array.isArray(item.specs) ? item.specs.map(String) : []
    const dish = dishes ? dishMap[item.dishId] || null : null
    if (
      !mealValid ||
      (dishes &&
        (!dish ||
          dish.status !== 'on' ||
          !Array.isArray(dish.meals) ||
          dish.meals.indexOf(meal) === -1 ||
          (menuFilter && menuFilter.indexOf(item.dishId) === -1)))
    ) {
      skipped++
      return
    }
    let qty = rawQty
    if (dish && typeof dish.stock === 'number' && dish.stock >= 0) {
      const remaining = Object.prototype.hasOwnProperty.call(
        remainingStock,
        item.dishId
      )
        ? remainingStock[item.dishId]
        : dish.stock
      qty = Math.min(qty, remaining)
      if (qty <= 0) {
        skipped++
        return
      }
      remainingStock[item.dishId] = remaining - qty
    }
    let price: number
    if (dish) {
      const addons = Array.isArray(dish.addons) ? dish.addons : []
      const addonSum = addons
        .filter(addon => addon && specs.indexOf(String(addon.name)) > -1)
        .reduce((sum, addon) => sum + (Number(addon.price) || 0), 0)
      price = roundMoney((Number(dish.price) || 0) + addonSum)
    } else {
      price = roundMoney(Number(item.price))
    }
    const addedQty = cart.add({
      key: '',
      meal,
      date,
      dishId: item.dishId,
      name: dish ? dish.name : item.name,
      price,
      qty,
      specs,
      note: typeof item.note === 'string' ? item.note : '',
      color: (dish && dish.color) || '#FFD23F'
    })
    if (addedQty > 0) {
      added++
    } else {
      skipped++
    }
  })
  return { added, skipped }
}
