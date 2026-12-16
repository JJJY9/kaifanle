import type { Category, Dish } from '../services/types'

export interface RecipeDishItem extends Dish {
  stepsCount: number
  firstStep: string
  favorite: boolean
}

export interface RecipeGroup {
  id: string
  name: string
  color: string
  dishes: RecipeDishItem[]
}

const OTHER_GROUP_NAME = '其他'
const OTHER_GROUP_COLOR = '#B8B8B8'

function parseSteps(recipe: string): string[] {
  return recipe
    .split('\n')
    .map(line => line.trim())
    .filter(Boolean)
}

// 菜谱大全分组：只收带做法的菜；分类不存在（分类被删/老数据缺 categoryId）的菜归入「其他」，
// 不能再被静默丢掉
export function buildRecipeGroups(
  categories: Category[] | null | undefined,
  dishes: Dish[] | null | undefined,
  isFavorite: (id: string) => boolean
): { groups: RecipeGroup[]; total: number } {
  const categoryList = Array.isArray(categories) ? categories : []
  const byCategory: Record<string, RecipeDishItem[]> = {}
  ;(Array.isArray(dishes) ? dishes : []).forEach((dish: any) => {
    if (!dish || !dish.id) {
      return
    }
    const recipe = String(dish.recipe || '').trim()
    if (!recipe) {
      return
    }
    const steps = parseSteps(recipe)
    const item: RecipeDishItem = {
      ...dish,
      stepsCount: steps.length,
      firstStep: steps[0] || '',
      favorite: Boolean(isFavorite(dish.id))
    }
    const key = String(dish.categoryId || '')
    if (!byCategory[key]) {
      byCategory[key] = []
    }
    byCategory[key].push(item)
  })
  const known: Record<string, boolean> = {}
  const groups: RecipeGroup[] = []
  categoryList.forEach((category: any) => {
    if (!category || !category.id || known[category.id]) {
      return
    }
    known[category.id] = true
    const grouped = byCategory[category.id] || []
    if (!grouped.length) {
      return
    }
    groups.push({
      id: category.id,
      name: category.name,
      color: category.color,
      dishes: grouped
    })
  })
  const orphans: RecipeDishItem[] = []
  Object.keys(byCategory).forEach(key => {
    if (!known[key]) {
      orphans.push(...byCategory[key])
    }
  })
  if (orphans.length) {
    // 避免与真实分类 id 'other' 撞 key
    let otherId = 'other'
    while (known[otherId]) {
      otherId = '_' + otherId
    }
    groups.push({
      id: otherId,
      name: OTHER_GROUP_NAME,
      color: OTHER_GROUP_COLOR,
      dishes: orphans
    })
  }
  const total = groups.reduce((sum, group) => sum + group.dishes.length, 0)
  return { groups, total }
}

export function filterRecipeGroups(
  groups: RecipeGroup[] | null | undefined,
  keyword: string,
  favOnly: boolean
): RecipeGroup[] {
  const kw = String(keyword || '')
    .trim()
    .toLowerCase()
  return (Array.isArray(groups) ? groups : [])
    .map(group => ({
      ...group,
      dishes: (group.dishes || [])
        .filter(dish => !favOnly || dish.favorite)
        .filter(dish => {
          if (!kw) {
            return true
          }
          const ingredients = Array.isArray(dish.ingredients)
            ? dish.ingredients.join(' ')
            : ''
          const haystack = `${dish.name || ''} ${dish.desc || ''} ${
            dish.recipe || ''
          } ${ingredients}`.toLowerCase()
          return haystack.indexOf(kw) > -1
        })
    }))
    .filter(group => group.dishes.length > 0)
}
