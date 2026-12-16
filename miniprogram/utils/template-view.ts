import type { DishInput } from '../services/types'

export const TEMPLATE_MEAL_NAMES: Record<string, string> = {
  breakfast: '早',
  lunch: '午',
  dinner: '晚'
}

export const TEMPLATE_SEARCH_HISTORY_MAX = 6
export const TEMPLATE_SEARCH_KEYWORD_MAX = 20

export interface TemplateCategoryFilter {
  id: string
  name: string
}

export interface TemplateItem extends DishInput {
  index: number
  categoryName: string
  mealsText: string
  exists: boolean
  categoryMissing: boolean
}

export interface TemplateSummary {
  missingCount: number
  blockedCount: number
  summaryText: string
}

export interface TemplateViewResult extends TemplateSummary {
  items: TemplateItem[]
  filterCategories: TemplateCategoryFilter[]
  activeCategory: string
  categoryCorrected: boolean
  totalCount: number
}

function toText(value: unknown): string {
  if (typeof value === 'string') {
    return value
  }
  if (typeof value === 'number' && isFinite(value)) {
    return String(value)
  }
  return ''
}

export function normalizeTemplateCategories(raw: unknown): TemplateCategoryFilter[] {
  if (!Array.isArray(raw)) {
    return []
  }
  const list: TemplateCategoryFilter[] = []
  raw.forEach(item => {
    if (!item || typeof item !== 'object') {
      return
    }
    const id = String((item as any).id || '')
    if (!id) {
      return
    }
    list.push({ id, name: String((item as any).name || '') })
  })
  return list
}

export function buildTemplateItems(
  templates: DishInput[],
  categories: TemplateCategoryFilter[],
  dishes: unknown
): TemplateItem[] {
  const categoryMap: Record<string, string> = {}
  categories.forEach(category => {
    categoryMap[category.id] = category.name
  })
  const existing: Record<string, boolean> = {}
  if (Array.isArray(dishes)) {
    dishes.forEach(dish => {
      if (!dish || typeof dish !== 'object') {
        return
      }
      const name = toText((dish as any).name).trim()
      if (name) {
        existing[name] = true
      }
    })
  }
  const list = Array.isArray(templates) ? templates : []
  return list.map((template, index) => {
    const meals = Array.isArray(template.meals) ? template.meals : []
    const categoryId = String(template.categoryId || '')
    const name = String(template.name || '')
    return Object.assign({}, template, {
      index,
      categoryName: categoryMap[categoryId] || '',
      mealsText: meals
        .map(meal => TEMPLATE_MEAL_NAMES[meal] || meal)
        .join('/'),
      exists: Boolean(existing[name.trim()]),
      categoryMissing: !categoryMap[categoryId]
    })
  })
}

export function buildFilterCategories(
  templates: TemplateItem[],
  categories: TemplateCategoryFilter[]
): TemplateCategoryFilter[] {
  const templateCategoryIds: Record<string, boolean> = {}
  ;(Array.isArray(templates) ? templates : []).forEach(template => {
    templateCategoryIds[String(template.categoryId || '')] = true
  })
  const used = categories.filter(category => templateCategoryIds[category.id])
  return [{ id: 'all', name: '全部' }].concat(used)
}

export function resolveActiveCategory(
  filterCategories: TemplateCategoryFilter[],
  savedCategory: string
): { activeCategory: string; corrected: boolean } {
  const exists = filterCategories.some(category => category.id === savedCategory)
  if (exists) {
    return { activeCategory: savedCategory, corrected: false }
  }
  return { activeCategory: 'all', corrected: savedCategory !== 'all' }
}

export function buildTemplateSummary(templates: TemplateItem[]): TemplateSummary {
  let missingCount = 0
  let blockedCount = 0
  ;(Array.isArray(templates) ? templates : []).forEach(template => {
    if (template.exists) {
      return
    }
    if (template.categoryMissing) {
      blockedCount++
    } else {
      missingCount++
    }
  })
  let summaryText = '模板里的菜都已添加'
  if (missingCount > 0) {
    summaryText = `还有 ${missingCount} 道可以添加`
    if (blockedCount > 0) {
      summaryText += ` · ${blockedCount} 道分类已删`
    }
  } else if (blockedCount > 0) {
    summaryText = `模板里的菜都已添加 · ${blockedCount} 道分类已删`
  }
  return { missingCount, blockedCount, summaryText }
}

export function buildTemplateView(
  templates: DishInput[],
  rawCategories: unknown,
  dishes: unknown,
  savedCategory: string
): TemplateViewResult {
  const categories = normalizeTemplateCategories(rawCategories)
  const items = buildTemplateItems(templates, categories, dishes)
  const filterCategories = buildFilterCategories(items, categories)
  const resolved = resolveActiveCategory(filterCategories, savedCategory)
  const summary = buildTemplateSummary(items)
  return Object.assign(
    {
      items,
      filterCategories,
      activeCategory: resolved.activeCategory,
      categoryCorrected: resolved.corrected,
      totalCount: items.length
    },
    summary
  )
}

export function filterTemplateItems(
  templates: TemplateItem[],
  keyword: string,
  category: string,
  onlyMissing: boolean
): TemplateItem[] {
  const needle = String(keyword || '').trim().toLowerCase()
  const activeCategory = String(category || 'all') || 'all'
  return (Array.isArray(templates) ? templates : []).filter(template => {
    if (onlyMissing && (template.exists || template.categoryMissing)) {
      return false
    }
    if (activeCategory !== 'all' && template.categoryId !== activeCategory) {
      return false
    }
    if (!needle) {
      return true
    }
    const tags = Array.isArray(template.tags) ? template.tags : []
    const haystack = `${toText(template.name)} ${toText(template.desc)} ${tags.join(
      ' '
    )} ${toText(template.recipe)} ${toText(template.categoryName)}`.toLowerCase()
    return haystack.indexOf(needle) > -1
  })
}

function cleanHistory(list: unknown[]): string[] {
  const result: string[] = []
  list.forEach(item => {
    if (typeof item !== 'string') {
      return
    }
    const value = item.trim().slice(0, TEMPLATE_SEARCH_KEYWORD_MAX)
    if (!value || result.indexOf(value) > -1) {
      return
    }
    if (result.length < TEMPLATE_SEARCH_HISTORY_MAX) {
      result.push(value)
    }
  })
  return result
}

export function parseTemplateSearchHistory(raw: unknown): string[] {
  try {
    const list = typeof raw === 'string' ? JSON.parse(raw) : raw
    return Array.isArray(list) ? cleanHistory(list) : []
  } catch (e) {
    return []
  }
}

export function pushTemplateSearchHistory(list: unknown[], value: string): string[] {
  const keyword = String(value || '').trim().slice(0, TEMPLATE_SEARCH_KEYWORD_MAX)
  if (!keyword) {
    return cleanHistory(Array.isArray(list) ? list : [])
  }
  const kept = cleanHistory(Array.isArray(list) ? list : []).filter(
    item => item !== keyword
  )
  return [keyword].concat(kept).slice(0, TEMPLATE_SEARCH_HISTORY_MAX)
}

export function removeTemplateSearchHistory(list: unknown[], value: string): string[] {
  const keyword = String(value || '').trim()
  if (!keyword) {
    return cleanHistory(Array.isArray(list) ? list : [])
  }
  return cleanHistory(
    (Array.isArray(list) ? list : []).filter(item => item !== keyword)
  )
}

export function templateToDishInput(template: DishInput): DishInput {
  const input: DishInput = {
    name: template.name,
    desc: template.desc,
    price: template.price,
    categoryId: template.categoryId,
    tags: Array.isArray(template.tags) ? template.tags.slice() : [],
    spicyLevels: Array.isArray(template.spicyLevels)
      ? template.spicyLevels.slice()
      : [],
    addons: Array.isArray(template.addons) ? template.addons.slice() : [],
    color: template.color,
    meals: Array.isArray(template.meals) ? template.meals.slice() : [],
    status: template.status,
    stock: template.stock,
    isRecommended: Boolean(template.isRecommended),
    recipe: template.recipe || ''
  }
  if (Array.isArray(template.ingredients)) {
    input.ingredients = template.ingredients.slice()
  }
  if (Array.isArray(template.allergens)) {
    input.allergens = template.allergens.slice()
  }
  if (typeof template.cost === 'number' && isFinite(template.cost)) {
    input.cost = template.cost
  }
  return input
}
