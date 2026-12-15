import type { Dish } from '../services/types'

// 列表/卡片渲染只需要这些字段；做法全文、食材、过敏原、加料、成本、
// 调价历史等大字段不进 setData，交给 openSku 等动作按 id 回查完整菜品。
export interface DishCardView {
  id: string
  name: string
  desc: string
  price: number
  color: string
  image: string
  cartoon: string
  emoji: string
  char: string
  tags: string[]
  spicyLevels: string[]
  status: Dish['status']
  stock?: number
  categoryId: string
  hasRecipe: boolean
  lastEatenText: string
  favorite: boolean
}

export function toDishCardView(
  dish: Dish | null | undefined,
  favorite: boolean
): DishCardView | null {
  if (!dish || typeof dish !== 'object') {
    return null
  }
  const source: any = dish
  return {
    id: String(source.id || ''),
    name: String(source.name || ''),
    desc: String(source.desc || ''),
    price: typeof source.price === 'number' ? source.price : Number(source.price) || 0,
    color: String(source.color || ''),
    image: String(source.image || ''),
    cartoon: String(source.cartoon || ''),
    emoji: String(source.emoji || ''),
    char: String(source.char || ''),
    tags: Array.isArray(source.tags) ? source.tags.slice() : [],
    spicyLevels: Array.isArray(source.spicyLevels)
      ? source.spicyLevels.slice()
      : [],
    status: source.status || 'on',
    stock: source.stock,
    categoryId: source.categoryId || '',
    hasRecipe: Boolean(source.recipe),
    lastEatenText: String(source.lastEatenText || ''),
    favorite: Boolean(favorite)
  }
}

export function toDishCardViews(
  dishes: Dish[],
  isFavorite: (id: string) => boolean
): DishCardView[] {
  const views: DishCardView[] = []
  ;(dishes || []).forEach(dish => {
    const view = toDishCardView(dish, isFavorite(String((dish && dish.id) || '')))
    if (view) {
      views.push(view)
    }
  })
  return views
}
