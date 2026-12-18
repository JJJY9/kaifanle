import type { Category, MealId } from '../services/types'

export interface ParsedImportRow {
  key: string
  name: string
  price: number
  categoryName: string
  categoryId: string
  meals: MealId[]
  mealsText: string
  stock: number
  stockText: string
  cost: number
  costText: string
  error: string
}

// 与服务端 saveDish 的 cleanTextArray 口径一致：先按数量截断再按单项长度截断
export function splitDishList(
  text: string,
  maxCount: number,
  maxLength = 0
): string[] {
  const items = String(text || '')
    .split(/[,，、\s]+/)
    .map(item => item.trim())
    .filter(Boolean)
    .slice(0, maxCount)
  return maxLength > 0
    ? items.map(item => item.slice(0, maxLength)).filter(Boolean)
    : items
}

const MEAL_LABELS: Record<MealId, string> = {
  breakfast: '早餐',
  lunch: '午餐',
  dinner: '晚餐'
}

export function mealText(meals: MealId[]): string {
  return meals.map(meal => MEAL_LABELS[meal] || meal).join('/')
}

function parseMealInput(text: string): { meals: MealId[]; invalid: boolean } {
  const value = String(text || '')
  const meals: MealId[] = []
  if (value.indexOf('早') > -1) {
    meals.push('breakfast')
  }
  if (value.indexOf('午') > -1) {
    meals.push('lunch')
  }
  if (value.indexOf('晚') > -1) {
    meals.push('dinner')
  }
  if (!value.trim()) {
    return { meals: ['lunch', 'dinner'], invalid: false }
  }
  if (!meals.length) {
    return { meals: ['lunch', 'dinner'], invalid: true }
  }
  return { meals, invalid: false }
}

export interface ParseImportOptions {
  // 分类请求失败且尚无可用分类时，区分「分类没加载出来」与「分类名写错」
  categoriesUnavailable?: boolean
}

export interface ImportFailure {
  name: string
  reason: string
}

export function buildImportResult(
  done: number,
  failures: ImportFailure[]
): { text: string; warn: boolean } {
  const failed = failures.length
  if (!failed) {
    return { text: `成功导入 ${done} 道`, warn: false }
  }
  const shown = failures
    .slice(0, 3)
    .map(item => `${item.name || '（空）'}：${item.reason}`)
    .join('；')
  const detail = failed > 3 ? `${shown} 等 ${failed} 道` : shown
  return {
    text: `成功导入 ${done} 道，跳过 ${failed} 道（${detail}）`,
    warn: done === 0
  }
}

export function parseDishImportRows(
  text: string,
  categories: Category[],
  options: ParseImportOptions = {}
): ParsedImportRow[] {
  const categoryMap: Record<string, Category> = {}
  ;(categories || []).forEach(category => {
    if (category && category.name) {
      categoryMap[category.name] = category
    }
  })
  const seenNames: Record<string, boolean> = {}
  return String(text || '')
    .split('\n')
    .map(line => line.trim())
    .filter(Boolean)
    .map((line, lineIndex) => {
      const parts = line.split(/[,，\t]/).map(part => part.trim())
      const name = String(parts[0] || '').slice(0, 20)
      const priceRaw = String(parts[1] || '').trim()
      const price = Number(priceRaw)
      const categoryName = String(parts[2] || '主食').slice(0, 8)
      const category = categoryMap[categoryName]
      const mealResult = parseMealInput(parts[3] || '')
      const meals = mealResult.meals
      const stockRaw = String(parts[4] || '').trim()
      const stockValue = Number(stockRaw)
      const stockInvalid =
        Boolean(stockRaw) &&
        !(
          (isFinite(stockValue) && stockValue === -1) ||
          (isFinite(stockValue) && stockValue >= 0 && stockValue <= 9999)
        )
      const stock = !stockRaw || stockInvalid
        ? -1
        : stockValue === -1
        ? -1
        : Math.floor(stockValue)
      const costRaw = String(parts[5] || '').trim()
      const costValue = Number(costRaw)
      const cost = costRaw ? Math.round(costValue * 100) / 100 : 0
      let error = ''
      if (!name) {
        error = '缺少菜名'
      } else if (!priceRaw) {
        error = '缺少价格'
      } else if (!isFinite(price) || price < 0 || price > 999) {
        error = '价格不对'
      } else if (!category) {
        error = options.categoriesUnavailable
          ? '分类还没加载出来'
          : `分类「${categoryName}」不存在`
      } else if (mealResult.invalid) {
        error = '餐次只写早/午/晚'
      } else if (stockInvalid) {
        error = '库存不对'
      } else if (
        costRaw &&
        (!isFinite(costValue) || costValue < 0 || costValue > 999)
      ) {
        error = '成本不对'
      }
      if (name && !error) {
        if (seenNames[name]) {
          error = '菜名和前面重复'
        } else {
          seenNames[name] = true
        }
      }
      return {
        key: `row-${lineIndex}`,
        name,
        price: isFinite(price) ? price : 0,
        categoryName,
        categoryId: category ? category.id : '',
        meals,
        mealsText: mealText(meals),
        stock,
        stockText: stock < 0 ? '不限量' : `${stock} 份`,
        cost,
        costText: cost > 0 ? `¥${cost}` : '成本未填',
        error
      }
    })
}
