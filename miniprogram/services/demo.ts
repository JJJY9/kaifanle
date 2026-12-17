import type {
  BackupData,
  Business,
  Category,
  Coupon,
  CreateOrderPayload,
  DailyMenu,
  Dish,
  DishSales,
  DishStats,
  DishInput,
  EatenCloudData,
  FavoritesCloudData,
  InitResult,
  KitchenReport,
  KitchenStatus,
  MealId,
  MenuTemplate,
  MeInfo,
  MyStats,
  Order,
  OrderMessage,
  OrderStatus,
  SpecialDays,
  StockLog,
  StoreStats,
  UserProfile,
  WeekMenus,
  Wish,
  WishStatus
} from './types'
import { STATUS_STEP_TEXT } from '../utils/constants'
import { normalizeCategoryName, sanitizeDeadline } from '../utils/admin-config'
import {
  isValidCalendarDateKey,
  normalizeMenuDateKey
} from '../utils/menu-date'

const ORDERS_KEY = 'kfl_orders_v1'
const MIN_RATED_DISH_ORDERS = 2
const TOP_RATED_DISH_LIMIT = 5
const DISH_STATUS_KEY = 'kfl_dish_status_v1'
const DISH_STATUSES: Dish['status'][] = ['on', 'soldout', 'off']
const WISHES_KEY = 'kfl_wishes_v1'
const BUSINESS_KEY = 'kfl_business_v1'
const PROFILE_KEY = 'kfl_profile_v1'
const COUPONS_KEY = 'kfl_coupons_v1'
const MENUS_KEY = 'kfl_menus_v1'
const LAST_ROLL_KEY = 'kfl_last_roll_v1'

// 与云函数 updateOrderStatus 的状态流转白名单保持同一口径
const ALLOWED_TRANSITIONS: Record<string, OrderStatus[]> = {
  pending: ['accepted', 'cancelled'],
  accepted: ['cooking', 'cancelled'],
  cooking: ['ready'],
  ready: ['completed']
}

const DEFAULT_BUSINESS: Business = {
  breakfast: { open: true, deadline: '09:30' },
  lunch: { open: true, deadline: '12:00' },
  dinner: { open: true, deadline: '20:00' },
  closedNote: '今天休息，明天见',
  notice: '',
  noticeFrom: '',
  noticeUntil: '',
  recommendText: '今日推荐',
  lowStockThreshold: 3,
  dailyGoal: 0,
  monthlyGoal: 0,
  closedDates: [],
  weeklyClosed: []
}

const CATEGORIES: Category[] = [
  { id: 'staple', name: '主食', color: '#FFD23F' },
  { id: 'stirfry', name: '小炒', color: '#2D9CFF' },
  { id: 'soup', name: '汤羹', color: '#2FBF71' },
  { id: 'drink', name: '饮品', color: '#FF5C8A' },
  { id: 'dessert', name: '甜品', color: '#FF6B35' }
]

const DISHES: Dish[] = [
  {
    id: 'd01',
    name: '番茄牛腩饭',
    char: '番',
    desc: '牛腩炖足 3 小时，汤汁拌饭一绝',
    price: 18,
    cost: 6,
    categoryId: 'staple',
    tags: ['招牌', '热卖'],
    spicyLevels: ['不辣', '微辣', '中辣'],
    addons: [
      { id: 'a1', name: '溏心蛋', price: 2 },
      { id: 'a2', name: '加饭', price: 1 }
    ],
    status: 'on',
    color: '#FFD23F',
    meals: ['lunch', 'dinner'],
    isRecommended: true,
    recipe:
      '牛腩切块冷水下锅焯水\n番茄切块炒出汁，下牛腩翻炒\n小火炖 60 分钟，加盐收汁\n浇在热米饭上',
    ingredients: ['番茄 2个', '牛腩 300g', '米饭 1碗'],
    allergens: ['花生']
  },
  {
    id: 'd02',
    name: '照烧鸡腿饭',
    char: '照',
    desc: '去骨鸡腿煎到焦香，酱汁微甜',
    price: 16,
    categoryId: 'staple',
    tags: ['人气'],
    spicyLevels: [],
    addons: [{ id: 'a2', name: '加饭', price: 1 }],
    status: 'on',
    color: '#2D9CFF',
    meals: ['lunch', 'dinner'],
    ingredients: ['鸡腿 1只', '米饭 1碗', '照烧汁 2勺']
  },
  {
    id: 'd03',
    name: '妈妈牌红烧肉',
    char: '红',
    desc: '肥而不腻，配米饭能吃两碗',
    price: 22,
    categoryId: 'staple',
    tags: ['限量'],
    spicyLevels: [],
    addons: [{ id: 'a2', name: '加饭', price: 1 }],
    status: 'soldout',
    color: '#FF6B35',
    meals: ['lunch', 'dinner'],
    stock: 0
  },
  {
    id: 'd04',
    name: '葱油拌面',
    char: '葱',
    desc: '现熬葱油，拌开就很香',
    price: 10,
    categoryId: 'staple',
    tags: [],
    spicyLevels: [],
    addons: [{ id: 'a3', name: '加个蛋', price: 2 }],
    status: 'on',
    color: '#FF5C8A',
    meals: ['breakfast', 'lunch']
  },
  {
    id: 'd05',
    name: '皮蛋瘦肉粥',
    char: '粥',
    desc: '熬到米开花，配咸鸭蛋',
    price: 8,
    categoryId: 'staple',
    tags: [],
    spicyLevels: [],
    addons: [],
    status: 'on',
    color: '#2FBF71',
    meals: ['breakfast']
  },
  {
    id: 'd06',
    name: '煎蛋三明治',
    char: '三',
    desc: '吐司烤脆，煎蛋还是流心的',
    price: 9,
    categoryId: 'staple',
    tags: ['快手'],
    spicyLevels: [],
    addons: [],
    status: 'on',
    color: '#FFD23F',
    meals: ['breakfast']
  },
  {
    id: 'd07',
    name: '蒜蓉西兰花',
    char: '蒜',
    desc: '大火快炒，脆嫩不出水',
    price: 9,
    categoryId: 'stirfry',
    tags: [],
    spicyLevels: ['不辣', '微辣'],
    addons: [],
    status: 'on',
    color: '#2FBF71',
    meals: ['lunch', 'dinner']
  },
  {
    id: 'd08',
    name: '青椒土豆丝',
    char: '土',
    desc: '手切土豆丝，酸辣下饭',
    price: 8,
    categoryId: 'stirfry',
    tags: ['下饭'],
    spicyLevels: ['微辣', '中辣'],
    addons: [],
    status: 'on',
    color: '#2D9CFF',
    meals: ['lunch', 'dinner']
  },
  {
    id: 'd09',
    name: '可乐鸡翅',
    char: '翅',
    desc: '收汁到发亮，甜咸口',
    price: 15,
    categoryId: 'stirfry',
    tags: ['人气'],
    spicyLevels: [],
    addons: [],
    status: 'on',
    color: '#FF5C8A',
    meals: ['lunch', 'dinner']
  },
  {
    id: 'd10',
    name: '番茄蛋花汤',
    char: '汤',
    desc: '酸甜开胃，蛋花要嫩',
    price: 6,
    categoryId: 'soup',
    tags: [],
    spicyLevels: [],
    addons: [],
    status: 'on',
    color: '#FFD23F',
    meals: ['lunch', 'dinner']
  },
  {
    id: 'd11',
    name: '冬瓜排骨汤',
    char: '冬',
    desc: '小火慢炖，清甜不腻',
    price: 12,
    categoryId: 'soup',
    tags: ['慢炖'],
    spicyLevels: [],
    addons: [],
    status: 'on',
    color: '#FF6B35',
    meals: ['lunch', 'dinner']
  },
  {
    id: 'd12',
    name: '冰镇柠檬水',
    char: '柠',
    desc: '现切柠檬，少冰也好喝',
    price: 5,
    categoryId: 'drink',
    tags: [],
    spicyLevels: [],
    addons: [],
    status: 'on',
    color: '#2D9CFF',
    meals: ['lunch', 'dinner']
  },
  {
    id: 'd13',
    name: '热牛奶',
    char: '奶',
    desc: '睡前来一杯，暖胃',
    price: 4,
    categoryId: 'drink',
    tags: [],
    spicyLevels: [],
    addons: [],
    status: 'on',
    color: '#FF5C8A',
    meals: ['breakfast']
  },
  {
    id: 'd14',
    name: '焦糖布丁',
    char: '布',
    desc: '冰箱里冰过的，饭后刚好',
    price: 8,
    categoryId: 'dessert',
    tags: ['限量'],
    spicyLevels: [],
    addons: [],
    status: 'on',
    color: '#FF6B35',
    meals: ['lunch', 'dinner']
  }
]

let orderCache: Order[] | null = null
let wishCache: Wish[] | null = null
let businessCache: Business | null = null
let profileCache: UserProfile | null = null
let couponCache: Coupon[] | null = null
let menuCache: Record<string, DailyMenu> | null = null
const dishStatusOverrides: Record<string, Dish['status']> = loadOverrides()

let stockLogs: StockLog[] = []

function addStockLog(entry: Omit<StockLog, 'id' | 'createdAt'>) {
  stockLogs.unshift({
    ...entry,
    id: 'sl' + Date.now() + Math.random().toString(36).slice(2, 6),
    createdAt: Date.now()
  })
  stockLogs = stockLogs.slice(0, 200)
}

const dishes: Dish[] = DISHES.map(dish => ({
  ...dish,
  status: dishStatusOverrides[dish.id] || dish.status
}))

function delay(ms: number = 120): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms))
}

function isPlainObject(value: any): value is Record<string, any> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

// 本地存储可能被写坏（null、数组、非法值），逐项清洗，避免演示模式整页加载失败
function loadOverrides(): Record<string, Dish['status']> {
  try {
    const raw = wx.getStorageSync(DISH_STATUS_KEY)
    const parsed = raw ? JSON.parse(raw) : {}
    const clean: Record<string, Dish['status']> = {}
    if (isPlainObject(parsed)) {
      Object.keys(parsed).forEach(id => {
        const status = parsed[id]
        if (id && DISH_STATUSES.indexOf(status) > -1) {
          clean[id] = status
        }
      })
    }
    return clean
  } catch (e) {
    return {}
  }
}

function persistOverrides(): void {
  try {
    wx.setStorageSync(DISH_STATUS_KEY, JSON.stringify(dishStatusOverrides))
  } catch (e) {
    // 忽略存储失败
  }
}

function saveOrders(): void {
  try {
    wx.setStorageSync(ORDERS_KEY, JSON.stringify(orderCache || []))
  } catch (e) {
    // 忽略存储失败
  }
}

function refreshDaySeedWishes(): void {
  if (!wishCache) {
    return
  }
  const seed2 = wishCache.find(wish => wish && wish.id === 'wish-seed-2')
  if (!seed2) {
    return
  }
  const tomorrow = chinaDateKey(Date.now() + 24 * 60 * 60 * 1000)
  if (
    seed2.status === 'planned' &&
    seed2.content === '想喝奶茶' &&
    seed2.plannedDate !== tomorrow
  ) {
    // 演示种子按天刷新，倒计时不会因跨天或长时间挂起而失效
    seed2.plannedDate = tomorrow
    saveWishes()
  }
}

function loadWishes(): Wish[] {
  if (wishCache) {
    refreshDaySeedWishes()
    return wishCache
  }
  try {
    const raw = wx.getStorageSync(WISHES_KEY)
    if (raw) {
      const stored = JSON.parse(raw)
      if (Array.isArray(stored)) {
        const clean = stored.filter(
          (wish): wish is Wish =>
            isPlainObject(wish) &&
            typeof wish.id === 'string' &&
            wish.id.length > 0
        )
        wishCache = clean
        if (clean.length !== stored.length) {
          saveWishes()
        }
        const seed2 = wishCache.find(
          wish => wish && wish.id === 'wish-seed-2'
        )
        const tomorrow = chinaDateKey(Date.now() + 24 * 60 * 60 * 1000)
        if (!seed2) {
          wishCache.push({
            id: 'wish-seed-2',
            content: '想喝奶茶',
            status: 'planned',
            plannedDate: tomorrow,
            reply: '安排上了',
            createdAt: Date.now() - 30 * 60 * 1000,
            updatedAt: Date.now() - 30 * 60 * 1000
          })
          saveWishes()
        } else if (
          seed2.status === 'planned' &&
          seed2.content === '想喝奶茶' &&
          seed2.plannedDate !== tomorrow
        ) {
          // 演示种子按天刷新，倒计时不会因跨天而失效
          seed2.plannedDate = tomorrow
          saveWishes()
        }
        return wishCache as Wish[]
      }
    }
  } catch (e) {
    // 读取失败则使用种子数据
  }
  wishCache = [
    {
      id: 'wish-seed-1',
      content: '想吃番茄牛腩饭',
      status: 'pending',
      plannedDate: '',
      reply: '',
      createdAt: Date.now() - 60 * 60 * 1000,
      updatedAt: Date.now() - 60 * 60 * 1000
    },
    {
      id: 'wish-seed-2',
      content: '想喝奶茶',
      status: 'planned',
      plannedDate: chinaDateKey(Date.now() + 24 * 60 * 60 * 1000),
      reply: '安排上了',
      createdAt: Date.now() - 30 * 60 * 1000,
      updatedAt: Date.now() - 30 * 60 * 1000
    }
  ]
  saveWishes()
  return wishCache
}

function saveWishes(): void {
  try {
    wx.setStorageSync(WISHES_KEY, JSON.stringify(wishCache || []))
  } catch (e) {
    // 忽略存储失败
  }
}

function normalizeLowStockThreshold(value: any): number {
  if (value === undefined || value === null || String(value).trim() === '') {
    return 3
  }
  const number = Number(value)
  return isFinite(number) && number >= 0 && number <= 99
    ? Math.floor(number)
    : 3
}

function normalizeDailyGoal(value: any): number {
  if (value === undefined || value === null || String(value).trim() === '') {
    return 0
  }
  const number = Number(value)
  return isFinite(number) && number >= 0 && number <= 99999
    ? Math.floor(number)
    : 0
}

function normalizeMonthlyGoal(value: any): number {
  if (value === undefined || value === null || String(value).trim() === '') {
    return 0
  }
  const number = Number(value)
  return isFinite(number) && number >= 0 && number <= 999999
    ? Math.floor(number)
    : 0
}

// 与云函数 normalizeBusiness 同口径：清洗字符串长度、数值范围、日期格式、
// 休息日与餐次配置，避免被写坏的本地存储让页面加载崩掉
function normalizeBusinessData(value: any): Business {
  const source = value && typeof value === 'object' ? value : {}
  const business: any = {
    closedNote: String(source.closedNote || DEFAULT_BUSINESS.closedNote).slice(
      0,
      40
    ),
    notice: String(source.notice || '').slice(0, 60),
    noticeFrom: /^\d{4}-\d{2}-\d{2}$/.test(String(source.noticeFrom || ''))
      ? String(source.noticeFrom)
      : '',
    noticeUntil: /^\d{4}-\d{2}-\d{2}$/.test(String(source.noticeUntil || ''))
      ? String(source.noticeUntil)
      : '',
    recommendText:
      String(source.recommendText || '')
        .trim()
        .slice(0, 12) || DEFAULT_BUSINESS.recommendText,
    lowStockThreshold: normalizeLowStockThreshold(source.lowStockThreshold),
    dailyGoal: normalizeDailyGoal(source.dailyGoal),
    monthlyGoal: normalizeMonthlyGoal(source.monthlyGoal),
    closedDates: [] as string[],
    weeklyClosed: [] as number[]
  }
  if (Array.isArray(source.closedDates)) {
    source.closedDates.forEach((date: any) => {
      const text = String(date || '').slice(0, 10)
      if (
        /^\d{4}-\d{2}-\d{2}$/.test(text) &&
        business.closedDates.indexOf(text) === -1 &&
        business.closedDates.length < 14
      ) {
        business.closedDates.push(text)
      }
    })
  }
  if (Array.isArray(source.weeklyClosed)) {
    source.weeklyClosed.forEach((raw: any) => {
      const day = Number(raw)
      if (
        Number.isInteger(day) &&
        day >= 0 &&
        day <= 6 &&
        business.weeklyClosed.indexOf(day) === -1
      ) {
        business.weeklyClosed.push(day)
      }
    })
  }
  ;(['breakfast', 'lunch', 'dinner'] as const).forEach(meal => {
    const item =
      source[meal] && typeof source[meal] === 'object' ? source[meal] : {}
    business[meal] = {
      open: item.open !== false,
      deadline: sanitizeDeadline(item.deadline, DEFAULT_BUSINESS[meal].deadline)
    }
  })
  return business as Business
}

function loadBusiness(): Business {
  if (businessCache) {
    return businessCache
  }
  try {
    const raw = wx.getStorageSync(BUSINESS_KEY)
    if (raw) {
      const parsed = JSON.parse(raw)
      if (parsed && typeof parsed === 'object') {
        businessCache = normalizeBusinessData(parsed) as any
        saveBusiness()
        return businessCache as Business
      }
    }
  } catch (e) {
    // 读取失败则使用默认值
  }
  businessCache = JSON.parse(JSON.stringify(DEFAULT_BUSINESS))
  saveBusiness()
  return businessCache as Business
}

function saveBusiness(): void {
  try {
    wx.setStorageSync(BUSINESS_KEY, JSON.stringify(businessCache))
  } catch (e) {
    // 忽略存储失败
  }
}

function loadProfile(): UserProfile {
  if (profileCache) {
    return profileCache
  }
  try {
    const raw = wx.getStorageSync(PROFILE_KEY)
    if (raw) {
      const saved = JSON.parse(raw)
      profileCache = normalizeDemoProfile(saved)
      return profileCache as UserProfile
    }
  } catch (e) {
    // 读取失败则使用默认值
  }
  profileCache = {
    dislikes: [],
    tastes: [],
    address: '',
    birthday: '',
    anniversary: ''
  }
  saveProfile()
  return profileCache as UserProfile
}

function saveProfile(): void {
  try {
    wx.setStorageSync(PROFILE_KEY, JSON.stringify(profileCache))
  } catch (e) {
    // 忽略存储失败
  }
}

// 与云函数 normalizeProfile 同口径：列表去空白、去空项、最多 8 项且每项 8 字，地址截 60 字，日期回环校验
function normalizeDemoProfile(value: any): UserProfile {
  const source = isPlainObject(value) ? value : {}
  const clean = (list: any) =>
    Array.isArray(list)
      ? list
          .map(item => String(item || '').trim())
          .filter(Boolean)
          .slice(0, 8)
          .map(item => item.slice(0, 8))
      : []
  return {
    dislikes: clean(source.dislikes),
    tastes: clean(source.tastes),
    address: String(source.address || '').slice(0, 60),
    birthday: normalizeSpecialDate(source.birthday),
    anniversary: normalizeSpecialDate(source.anniversary)
  }
}

function loadCoupons(): Coupon[] {
  if (couponCache) {
    return couponCache
  }
  try {
    const raw = wx.getStorageSync(COUPONS_KEY)
    if (raw) {
      const stored = JSON.parse(raw)
      const seen: Record<string, boolean> = {}
      couponCache = Array.isArray(stored)
        ? stored.filter((item): item is Coupon => {
            if (
              !isPlainObject(item) ||
              typeof item.id !== 'string' ||
              !item.id ||
              seen[item.id]
            ) {
              return false
            }
            seen[item.id] = true
            return true
          })
        : []
    }
  } catch (e) {
    // 读取失败则使用种子数据
  }
  if (!Array.isArray(couponCache)) {
    couponCache = []
  }
  const now = Date.now()
  if (!couponCache.some(item => item.id === 'coupon-seed-1')) {
    couponCache.unshift({
      id: 'coupon-seed-1',
      title: '洗碗券',
      note: '攒够 3 次可以换一次洗碗',
      status: 'unused',
      owner: '',
      createdAt: now - 2 * 60 * 60 * 1000,
      claimedAt: 0,
      usedAt: 0
    })
  }
  // 快过期示例券：过期或缺失时续上一张，方便演示提醒
  const seed2 = couponCache.find(item => item.id === 'coupon-seed-2')
  if (!seed2 || Number(seed2.expiresAt || 0) < now) {
    couponCache = couponCache.filter(item => item.id !== 'coupon-seed-2')
    couponCache.push({
      id: 'coupon-seed-2',
      title: '奶茶券',
      note: '三天内用掉，过期作废',
      status: 'unused',
      owner: 'demo-openid',
      createdAt: now - 20 * 60 * 60 * 1000,
      claimedAt: now - 20 * 60 * 60 * 1000,
      usedAt: 0,
      expiresAt: now + 2 * 24 * 60 * 60 * 1000
    })
  }
  saveCoupons()
  return couponCache as Coupon[]
}

function saveCoupons(): void {
  try {
    wx.setStorageSync(COUPONS_KEY, JSON.stringify(couponCache || []))
  } catch (e) {
    // 忽略存储失败
  }
}

function loadMenus(): Record<string, DailyMenu> {
  if (menuCache) {
    return menuCache
  }
  try {
    const raw = wx.getStorageSync(MENUS_KEY)
    if (raw) {
      const parsed = JSON.parse(raw)
      if (isPlainObject(parsed)) {
        const clean: Record<string, DailyMenu> = {}
        Object.keys(parsed).forEach(key => {
          const item = parsed[key]
          if (isPlainObject(item)) {
            clean[key] = item as DailyMenu
          }
        })
        menuCache = clean
        return menuCache
      }
    }
  } catch (e) {
    // 读取失败则使用空菜单
  }
  menuCache = {}
  saveMenus()
  return menuCache
}

function saveMenus(): void {
  try {
    wx.setStorageSync(MENUS_KEY, JSON.stringify(menuCache || {}))
  } catch (e) {
    // 忽略存储失败
  }
}

function seedOrders(): Order[] {
  const now = Date.now()
  const todayStart = chinaDayStart(now)
  // 凌晨打开时 20 分钟前可能还是昨天，示例进行中订单要落在今天（北京时间）
  const t1 = Math.max(now - 20 * 60 * 1000, todayStart + 60 * 1000)
  const t2 = Math.max(now - 3 * 60 * 60 * 1000, todayStart + 60 * 1000)
  const t4 = Math.max(now - 4 * 60 * 60 * 1000, todayStart + 60 * 1000)
  return [
    {
      id: 'seed-1',
      no: '002',
      items: [
        {
          dishId: 'd02',
          name: '照烧鸡腿饭',
          price: 16,
          qty: 1,
          specs: [],
          note: '多酱汁',
          allergens: ['花生']
        }
      ],
      amount: 16,
      meal: 'lunch',
      expectedTime: '12:00',
      mode: '在家吃',
      note: '',
      status: 'pending',
      timeline: [{ status: 'pending', title: '已下单', time: t1 }],
      messages: [
        {
          id: 'msg-seed-1',
          role: 'customer',
          content: '辛苦啦',
          at: t1 + 60000
        }
      ],
      adminUnread: 1,
      customerUnread: 2,
      createdAt: t1
    },
    {
      id: 'seed-2',
      no: '001',
      items: [
        {
          dishId: 'd01',
          name: '番茄牛腩饭',
          price: 18,
          qty: 1,
          specs: ['微辣'],
          note: '',
          allergens: ['花生']
        }
      ],
      amount: 18,
      meal: 'breakfast',
      expectedTime: '08:30',
      mode: '在家吃',
      note: '',
      messages: [
        {
          id: 'msg-seed-2',
          role: 'admin',
          content: '明天给你做',
          at: t2 + 2 * 60 * 60 * 1000
        }
      ],
      customerUnread: 1,
      adminUnread: 0,
      status: 'completed',
      timeline: [
        { status: 'pending', title: '已下单', time: t2 },
        { status: 'accepted', title: '已接单 · 锅已热', time: t2 + 5 * 60000 },
        { status: 'cooking', title: '制作中 · 正在炒', time: t2 + 15 * 60000 },
        { status: 'ready', title: '出锅啦', time: t2 + 30 * 60000 },
        { status: 'completed', title: '已完成', time: t2 + 40 * 60000 }
      ],
      createdAt: t2
    },
    {
      id: 'seed-3',
      no: '003',
      items: [
        {
          dishId: 'd02',
          name: '照烧鸡腿饭',
          price: 16,
          qty: 2,
          specs: [],
          note: '明天中午吃',
          allergens: ['花生']
        }
      ],
      amount: 32,
      meal: 'lunch',
      expectedTime: '12:00',
      mode: '在家吃',
      note: '明天的午饭',
      scheduledDate: chinaDateKey(now + 24 * 60 * 60 * 1000),
      status: 'pending',
      timeline: [
        {
          status: 'pending',
          title: '已下单',
          time: Math.max(now - 10 * 60 * 1000, todayStart + 60 * 1000)
        }
      ],
      createdAt: Math.max(now - 10 * 60 * 1000, todayStart + 60 * 1000)
    },
    {
      id: 'seed-4',
      no: '004',
      items: [
        {
          dishId: 'd01',
          name: '番茄牛腩饭',
          price: 18,
          qty: 1,
          specs: ['微辣'],
          note: ''
        }
      ],
      amount: 18,
      meal: 'lunch',
      expectedTime: '12:30',
      mode: '在家吃',
      note: '',
      status: 'completed',
      rating: 2,
      feedback: '还不错',
      ratedAt: t4 + 50 * 60000,
      ownerReply: '下次再改进',
      ownerReplyAt: t4 + 60 * 60000,
      timeline: [
        { status: 'pending', title: '已下单', time: t4 },
        { status: 'accepted', title: '已接单 · 锅已热', time: t4 + 5 * 60000 },
        { status: 'cooking', title: '制作中 · 正在炒', time: t4 + 15 * 60000 },
        { status: 'ready', title: '出锅啦', time: t4 + 30 * 60000 },
        { status: 'completed', title: '已完成', time: t4 + 40 * 60000 }
      ],
      createdAt: t4
    }
  ]
}

function refreshDaySeedOrders(): void {
  if (!orderCache) {
    return
  }
  const today = chinaDateKey(Date.now())
  const staleSeed = orderCache.some(
    order =>
      /^seed-/.test(order.id) &&
      chinaOrderDate(order) !== today
  )
  if (!staleSeed) {
    return
  }
  orderCache = orderCache
    .filter(order => !/^seed-/.test(order.id))
    .concat(seedOrders())
  saveOrders()
}

function loadOrders(): Order[] {
  if (orderCache) {
    refreshDaySeedOrders()
    return orderCache
  }
  try {
    const raw = wx.getStorageSync(ORDERS_KEY)
    if (raw) {
      const stored = JSON.parse(raw)
      if (Array.isArray(stored)) {
        const list = stored.filter(
          (order): order is Order =>
            isPlainObject(order) &&
            typeof order.id === 'string' &&
            order.id.length > 0
        )
        // 种子订单是当天的演示数据；隔天打开时换一批新的，避免排队提示等
        // 依赖“今天”的界面在旧数据上表现异常
        const today = chinaDateKey(Date.now())
        const seed1 = list.find(order => order.id === 'seed-1')
        const seedBroken = Boolean(
          seed1 &&
            (seed1.status !== 'pending' ||
              Number(seed1.adminUnread) !== 1 ||
              Number(seed1.customerUnread) !== 2 ||
              Number(seed1.urgedAt || 0) > 0 ||
              Number(seed1.urgeCount || 0) > 0 ||
              !Array.isArray(seed1.messages) ||
              seed1.messages.length !== 1 ||
              String((seed1.messages[0] && seed1.messages[0].content) || '') !==
                '辛苦啦')
        )
        const staleSeed =
          seedBroken ||
          !list.some(order => order.id === 'seed-3') ||
          !list.some(order => order.id === 'seed-4') ||
          list.some(
            order =>
              /^seed-/.test(order.id) &&
              chinaOrderDate(order) !== today
          )
        orderCache = staleSeed
          ? list
              .filter(order => !/^seed-/.test(order.id))
              .concat(seedOrders())
          : list
        if (staleSeed || list.length !== stored.length) {
          saveOrders()
        }
        return orderCache
      }
    }
  } catch (e) {
    // 读取失败则使用种子数据
  }
  orderCache = seedOrders()
  saveOrders()
  return orderCache
}

export async function getCategories(): Promise<Category[]> {
  await delay()
  return CATEGORIES.map(item => ({ ...item }))
}

export async function saveCategory(payload: {
  id?: string
  name: string
  color: string
}): Promise<Category> {
  await delay(80)
  const parsed = normalizeCategoryName(payload.name)
  if (!parsed.ok) {
    throw new Error('分类名称需要 1-8 个字')
  }
  const name = parsed.name
  const color = /^#[0-9a-fA-F]{6}$/.test(payload.color || '')
    ? payload.color
    : '#FFD23F'
  if (payload.id) {
    const found = CATEGORIES.find(item => item.id === payload.id)
    if (!found) {
      throw new Error('分类不存在')
    }
    if (
      CATEGORIES.some(item => item.id !== payload.id && item.name === name)
    ) {
      throw new Error('已经有同名分类了')
    }
    found.name = name
    found.color = color
    return { ...found }
  }
  if (CATEGORIES.some(item => item.name === name)) {
    throw new Error('已经有同名分类了')
  }
  const category: Category = {
    id: `c${Date.now()}`,
    name,
    color
  }
  CATEGORIES.push(category)
  return { ...category }
}

export async function deleteCategory(id: string): Promise<{ id: string }> {
  await delay(80)
  if (dishes.some(dish => dish.categoryId === id)) {
    throw new Error('这个分类下还有菜品，先移走再删')
  }
  const index = CATEGORIES.findIndex(item => item.id === id)
  if (index === -1) {
    throw new Error('分类不存在')
  }
  CATEGORIES.splice(index, 1)
  return { id }
}

export async function moveCategory(
  id: string,
  direction: 'up' | 'down'
): Promise<{ moved: boolean }> {
  await delay(60)
  const index = CATEGORIES.findIndex(item => item.id === id)
  if (index === -1) {
    throw new Error('分类不存在')
  }
  const target = index + (direction === 'up' ? -1 : 1)
  if (target < 0 || target >= CATEGORIES.length) {
    return { moved: false }
  }
  const current = CATEGORIES[index]
  CATEGORIES[index] = CATEGORIES[target]
  CATEGORIES[target] = current
  return { moved: true }
}

export async function getDishes(): Promise<Dish[]> {
  await delay()
  return dishes.map(dish => ({ ...dish, addons: dish.addons.map(a => ({ ...a })) }))
}

export async function getDish(id: string): Promise<Dish | null> {
  await delay(60)
  const dish = dishes.find(item => item.id === id)
  return dish ? { ...dish } : null
}

export async function toggleDishStatus(id: string): Promise<Dish | null> {
  await delay(80)
  const dishId = String(id || '')
  if (!dishId) {
    throw new Error('缺少菜品 ID')
  }
  const dish = dishes.find(item => item.id === dishId)
  if (!dish) {
    throw new Error('菜品不存在')
  }
  // 供应中 -> 售罄；售罄/已下架 -> 恢复供应
  dish.status = dish.status === 'on' ? 'soldout' : 'on'
  dishStatusOverrides[dishId] = dish.status
  persistOverrides()
  return { ...dish }
}

export async function batchUpdateDishCategory(
  ids: string[],
  categoryId: string
): Promise<{ categoryId: string; updated: number }> {
  await delay(80)
  const target = String(categoryId || '')
  if (!target) {
    throw new Error('缺少分类')
  }
  if (!CATEGORIES.some(category => category.id === target)) {
    throw new Error('分类不存在')
  }
  const unique = Array.from(
    new Set(
      (Array.isArray(ids) ? ids : [])
        .map(id => String(id || ''))
        .filter(Boolean)
    )
  ).slice(0, 50)
  if (!unique.length) {
    throw new Error('没有要移动的菜品')
  }
  let updated = 0
  unique.forEach(id => {
    const dish = dishes.find(item => item.id === id)
    if (dish && dish.categoryId !== target) {
      dish.categoryId = target
      updated++
    }
  })
  return { categoryId: target, updated }
}

export async function moveDish(
  id: string,
  direction: 'up' | 'down'
): Promise<{ moved: boolean }> {
  await delay(60)
  const dishId = String(id || '')
  if (!dishId) {
    throw new Error('缺少菜品 ID')
  }
  const index = dishes.findIndex(dish => dish.id === dishId)
  if (index === -1) {
    throw new Error('菜品不存在')
  }
  const target = index + (direction === 'up' ? -1 : 1)
  if (target < 0 || target >= dishes.length) {
    return { moved: false }
  }
  const temp = dishes[index]
  dishes[index] = dishes[target]
  dishes[target] = temp
  return { moved: true }
}

// 与云函数 cleanTextArray 同口径：去空白、去空项、限量、逐项截断
function cleanDishTextList(
  value: any,
  maxCount: number,
  maxLength: number
): string[] {
  if (!Array.isArray(value)) {
    return []
  }
  return value
    .map(item => String(item || '').trim())
    .filter(Boolean)
    .slice(0, maxCount)
    .map(item => item.slice(0, maxLength))
}

export async function saveDish(payload: DishInput): Promise<Dish> {
  await delay(100)
  if (payload.priceOnly === true) {
    const id = String(payload.id || '')
    if (!id) {
      throw new Error('缺少菜品 ID')
    }
    const existing = dishes.find(item => item.id === id)
    if (!existing) {
      throw new Error('菜品不存在')
    }
    const price = Number(payload.price)
    if (!isFinite(price) || price < 0 || price > 999) {
      throw new Error('价格需要是 0-999 之间的数字')
    }
    const priceBase = Number(payload.priceBase)
    if (!isFinite(priceBase) || priceBase < 0 || priceBase > 999) {
      throw new Error('价格基线不正确')
    }
    if (Number(existing.price) !== priceBase || Number(existing.price) === price) {
      return { ...existing }
    }
    existing.priceHistory = (existing.priceHistory || [])
      .concat([
        {
          from: Number(existing.price) || 0,
          to: price,
          at: Date.now()
        }
      ])
      .slice(-20)
    existing.price = price
    return { ...existing }
  }
  const name = String(payload.name || '').trim()
  if (!name || name.length > 20) {
    throw new Error('菜品名称需要 1-20 个字')
  }
  const desc = String(payload.desc || '').trim().slice(0, 40)
  const priceValue = Number(payload.price)
  if (!isFinite(priceValue) || priceValue < 0 || priceValue > 999) {
    throw new Error('价格需要是 0-999 之间的数字')
  }
  const categoryId = String(payload.categoryId || '')
  if (!categoryId) {
    throw new Error('请选择分类')
  }
  if (!CATEGORIES.some(category => category.id === categoryId)) {
    throw new Error('分类不存在')
  }
  const meals = (Array.isArray(payload.meals) ? payload.meals : []).filter(
    (meal, index, arr) =>
      ['breakfast', 'lunch', 'dinner'].indexOf(meal) > -1 &&
      arr.indexOf(meal) === index
  )
  if (!meals.length) {
    throw new Error('至少选择一个餐次')
  }
  if (
    dishes.some(dish => dish.id !== payload.id && dish.name === name)
  ) {
    throw new Error('已经有同名菜品了')
  }
  const hasCost =
    payload.cost !== undefined &&
    payload.cost !== null &&
    String(payload.cost).trim() !== ''
  const costValue = Number(payload.cost)
  if (hasCost && (!isFinite(costValue) || costValue < 0 || costValue > 999)) {
    throw new Error('成本需要是 0-999 之间的数字')
  }
  const status =
    DISH_STATUSES.indexOf(payload.status) > -1 ? payload.status : 'on'
  const color = /^#[0-9a-fA-F]{6}$/.test(payload.color || '')
    ? payload.color
    : '#FFD23F'
  const addons = (Array.isArray(payload.addons) ? payload.addons : [])
    .slice(0, 10)
    .map((addon, index) => ({
      id: String((addon && addon.id) || 'a' + (index + 1)),
      name: String((addon && addon.name) || '').trim().slice(0, 10),
      price: Math.max(0, Math.min(999, Number(addon && addon.price) || 0))
    }))
    .filter(addon => addon.name)
  const stockValue = Number(payload.stock)
  const stock =
    isFinite(stockValue) && stockValue >= -1 && stockValue <= 9999
      ? Math.floor(stockValue)
      : -1
  const stockBaseValue = Number(payload.stockBase)
  const stockBase =
    isFinite(stockBaseValue) && stockBaseValue >= -1 && stockBaseValue <= 9999
      ? Math.floor(stockBaseValue)
      : null
  // 编辑时不传 image/recipe 表示保持原值不变，传空串表示清空
  const image =
    payload.image === undefined
      ? null
      : String(payload.image || '').trim().slice(0, 300)
  const recipe =
    payload.recipe === undefined
      ? null
      : String(payload.recipe || '').trim().slice(0, 1200)
  const fields: Dish = {
    id: payload.id || `m${Date.now()}`,
    name,
    char: name.slice(0, 1),
    desc,
    price: priceValue,
    cost: hasCost ? Math.round(costValue * 100) / 100 : 0,
    categoryId,
    tags: cleanDishTextList(payload.tags, 5, 8),
    spicyLevels: cleanDishTextList(payload.spicyLevels, 5, 4),
    ingredients: cleanDishTextList(payload.ingredients, 15, 30),
    allergens: cleanDishTextList(payload.allergens, 6, 10),
    addons,
    status,
    color,
    meals,
    stock,
    isRecommended: Boolean(payload.isRecommended),
    image: image === null ? '' : image,
    recipe: recipe === null ? '' : recipe
  }
  if (payload.id) {
    const existing = dishes.find(item => item.id === payload.id)
    if (!existing) {
      throw new Error('菜品不存在')
    }
    const currentStock =
      typeof existing.stock === 'number' && isFinite(existing.stock)
        ? Number(existing.stock)
        : -1
    if (stockBase === null || stock === stockBase) {
      fields.stock = currentStock
    } else if (stock === -1 || stockBase === -1) {
      fields.stock = stock
    } else {
      fields.stock =
        currentStock >= 0
          ? currentStock === stockBase
            ? stock
            : Math.max(0, currentStock + (stock - stockBase))
          : stock
    }
    if (image === null) {
      fields.image = existing.image
    }
    if (recipe === null) {
      fields.recipe = existing.recipe
    }
    const beforeStock =
      typeof existing.stock === 'number' ? Number(existing.stock) : null
    const priceBaseValue = Number(payload.priceBase)
    const priceBase =
      isFinite(priceBaseValue) && priceBaseValue >= 0 && priceBaseValue <= 999
        ? priceBaseValue
        : null
    const priceApplied =
      priceBase !== null && priceBase === Number(existing.price)
    if (!priceApplied) {
      fields.price = Number(existing.price)
    }
    if (!hasCost) {
      fields.cost = Number(existing.cost) || 0
    }
    if (priceApplied && Number(existing.price) !== Number(fields.price)) {
      fields.priceHistory = (existing.priceHistory || [])
        .concat([
          {
            from: Number(existing.price) || 0,
            to: Number(fields.price),
            at: Date.now()
          }
        ])
        .slice(-20)
    }
    const previousStatus = existing.status
    Object.assign(existing, fields)
    if (existing.status !== previousStatus) {
      dishStatusOverrides[existing.id] = existing.status
      persistOverrides()
    }
    if (
      beforeStock !== null &&
      typeof existing.stock === 'number' &&
      Number(existing.stock) !== beforeStock
    ) {
      const afterStock = Number(existing.stock)
      addStockLog({
        dishId: payload.id,
        dishName: name,
        before: beforeStock,
        after: afterStock,
        delta:
          beforeStock >= 0 && afterStock >= 0
            ? afterStock - beforeStock
            : null,
        source: 'edit'
      })
    }
    return { ...existing }
  }
  dishes.push(fields)
  return { ...fields }
}

export async function deleteDish(id: string): Promise<{ id: string }> {
  await delay(80)
  const dishId = String(id || '')
  if (!dishId) {
    throw new Error('缺少菜品 ID')
  }
  const index = dishes.findIndex(dish => dish.id === dishId)
  if (index === -1) {
    throw new Error('菜品不存在')
  }
  dishes.splice(index, 1)
  return { id: dishId }
}

function orderCreatedTs(order: Order | null | undefined): number {
  const ts = Number((order && order.createdAt) || 0)
  return isFinite(ts) ? ts : 0
}

function sortOrdersDesc(orders: Order[]): Order[] {
  return orders
    .slice()
    .sort((a, b) => orderCreatedTs(b) - orderCreatedTs(a))
}

export async function getOrders(): Promise<Order[]> {
  await delay(80)
  // 与云函数同口径：按 createdAt 倒序最近 50 单
  return sortOrdersDesc(loadOrders())
    .slice(0, 50)
    .map(order => ({ ...order }))
}

export async function getOrdersPage(
  before?: number,
  limit = 20,
  beforeId?: string
): Promise<{
  orders: Order[]
  hasMore: boolean
  nextBefore: number
  nextBeforeId: string
}> {
  await delay(80)
  // 与云函数同口径：limit 1~50（默认 20）；before 非正数/非有限按首页；beforeId 截 64 作同毫秒二级游标
  const rawLimit = Math.floor(Number(limit || 20))
  const size = Math.min(50, Math.max(1, isFinite(rawLimit) ? rawLimit : 20))
  const rawBefore = Number(before || 0)
  const cursor = isFinite(rawBefore) && rawBefore > 0 ? rawBefore : 0
  const cursorId = beforeId ? String(beforeId).slice(0, 64) : ''
  const rows = loadOrders()
    .slice()
    .sort((a, b) => {
      const diff = orderCreatedTs(b) - orderCreatedTs(a)
      if (diff !== 0) {
        return diff
      }
      const aid = String(a.id || '')
      const bid = String(b.id || '')
      return aid === bid ? 0 : aid > bid ? -1 : 1
    })
    .filter(order => {
      if (!cursor) {
        return true
      }
      const ts = orderCreatedTs(order)
      if (ts < cursor) {
        return true
      }
      if (ts > cursor || !cursorId) {
        return false
      }
      return String(order.id || '') < cursorId
    })
    .slice(0, size + 1)
  const hasMore = rows.length > size
  const list = rows.slice(0, size).map(order => ({ ...order }))
  const last = list[list.length - 1]
  return {
    orders: list,
    hasMore,
    nextBefore: last ? orderCreatedTs(last) : 0,
    nextBeforeId: last ? String(last.id || '') : ''
  }
}

export async function getLastOrder(): Promise<Order | null> {
  await delay(60)
  const today = chinaDateKey(Date.now())
  const order = sortOrdersDesc(loadOrders()).find(item => {
    if (!item || item.status === 'cancelled') {
      return false
    }
    if (item.scheduledDate) {
      return String(item.scheduledDate) <= today
    }
    const created = Number(item.createdAt)
    return isFinite(created) && chinaDateKey(created) <= today
  })
  return order ? { ...order } : null
}

export async function getMyActiveOrder(): Promise<Order | null> {
  await delay(60)
  const today = chinaDateKey(Date.now())
  const active = ['pending', 'accepted', 'cooking', 'ready']
  const order = sortOrdersDesc(loadOrders()).find(item => {
    if (!item || active.indexOf(item.status) === -1) {
      return false
    }
    if (item.scheduledDate) {
      return String(item.scheduledDate) === today
    }
    const created = Number(item.createdAt)
    return isFinite(created) && chinaDateKey(created) === today
  })
  return order ? { ...order } : null
}

export async function getMyPendingReviewCount(): Promise<{ count: number }> {
  await delay(40)
  const count = loadOrders().filter(
    order =>
      order &&
      order.status === 'completed' &&
      [1, 2, 3].indexOf(Number(order.rating)) === -1
  ).length
  return { count }
}

export async function getAllOrders(): Promise<Order[]> {
  await delay(80)
  // 与云函数同口径：管理员看全部订单按 createdAt 倒序最近 100 单
  return sortOrdersDesc(loadOrders())
    .slice(0, 100)
    .map(order => ({ ...order }))
}

export async function getOrdersInRange(
  startDate: string,
  endDate: string
): Promise<Order[]> {
  await delay(60)
  const startText = String(startDate || '')
  const endText = String(endDate || '')
  // 与云函数同口径：真实日历回环校验（2026-02-31 不翻滚放行），最多一年
  if (
    !isValidCalendarDateKey(startText) ||
    !isValidCalendarDateKey(endText) ||
    startText > endText
  ) {
    throw new Error('日期范围不正确')
  }
  const rangeStartTs = Date.parse(startText + 'T00:00:00+08:00')
  const rangeEndDayTs = Date.parse(endText + 'T00:00:00+08:00')
  if (!isFinite(rangeStartTs) || !isFinite(rangeEndDayTs)) {
    throw new Error('日期范围不正确')
  }
  if (rangeEndDayTs - rangeStartTs > 366 * 24 * 60 * 60 * 1000) {
    throw new Error('日期范围最多一年')
  }
  return sortOrdersDesc(
    loadOrders().filter(order => {
      const ts = Number(order.createdAt)
      if (!isFinite(ts) || ts <= 0) {
        return false
      }
      const key = chinaDateKey(ts)
      return key >= startDate && key <= endDate
    })
  ).map(order => ({ ...order }))
}

export async function getActiveOrders(): Promise<Order[]> {
  await delay(60)
  // 与云函数同口径：未完成订单按 createdAt 倒序最多 50 单
  return sortOrdersDesc(
    loadOrders().filter(
      order =>
        order &&
        ['pending', 'accepted', 'cooking', 'ready'].indexOf(order.status) > -1
    )
  )
    .slice(0, 50)
    .map(order => ({ ...order }))
}

export async function acceptPendingOrders(): Promise<{
  done: number
  total: number
}> {
  await delay(100)
  const today = chinaDateKey(Date.now())
  const targets = loadOrders().filter(order => {
    if (!order || order.status !== 'pending') {
      return false
    }
    if (order.scheduledDate) {
      return String(order.scheduledDate) <= today
    }
    const created = Number(order.createdAt)
    return isFinite(created) && chinaDateKey(created) <= today
  })
  targets.forEach(order => {
    order.status = 'accepted'
    order.timeline = (Array.isArray(order.timeline) ? order.timeline : []).concat([
      {
        status: 'accepted',
        title: STATUS_STEP_TEXT.accepted,
        time: Date.now()
      }
    ])
  })
  saveOrders()
  return { done: targets.length, total: targets.length }
}

export async function getOrder(id: string): Promise<Order | null> {
  await delay(60)
  // 与云函数同口径：缺 ID / 订单不存在都抛错
  if (!id) {
    throw new Error('缺少订单 ID')
  }
  const order = loadOrders().find(item => item.id === id)
  if (!order) {
    throw new Error('订单不存在')
  }
  if (Number(order.adminUnread)) {
    order.adminUnread = 0
  }
  if (Number(order.customerUnread)) {
    order.customerUnread = 0
  }
  // 演示单机同时扮演双方，打开即视为双方已读，方便演示已读回执
  const now = Date.now()
  order.adminReadAt = now
  order.customerReadAt = now
  saveOrders()
  // 演示里留言统一以顾客身份发出，回执按顾客视角展示
  return { ...order, viewerRole: 'customer' }
}

export async function createOrder(payload: CreateOrderPayload): Promise<Order> {
  await delay(150)
  // 同一个下单请求重试直接返回原订单，避免重复扣库存（与云函数 requestId 幂等一致）
  const requestId = String((payload && payload.requestId) || '').slice(0, 64)
  if (requestId) {
    const existing = loadOrders().find(
      item => (item as any).requestId === requestId
    )
    if (existing) {
      return { ...existing }
    }
  }
  const business = loadBusiness()
  const rawMeal = payload && payload.meal
  const meal: MealId =
    rawMeal === 'breakfast' || rawMeal === 'lunch' || rawMeal === 'dinner'
      ? rawMeal
      : 'lunch'
  const setting = business[meal]
  if (!setting.open) {
    throw new Error('这一餐还没开火，先歇歇')
  }
  // 今天与截单时间都按北京时间算，与云函数同一口径
  const todayDate = chinaDateKey(Date.now())
  let scheduledDate = String(
    (payload && payload.scheduledDate) || ''
  ).slice(0, 10)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(scheduledDate)) {
    scheduledDate = todayDate
  } else if (!isValidCalendarDateKey(scheduledDate)) {
    // 与云函数一致：2026-02-30 这类日期会被 Date 翻滚，不能当合法预订日
    throw new Error('只能预订今天到 7 天内的餐')
  }
  const todayStart = Date.parse(todayDate + 'T00:00:00+08:00')
  const scheduledStart = Date.parse(scheduledDate + 'T00:00:00+08:00')
  if (
    !isFinite(scheduledStart) ||
    scheduledStart < todayStart ||
    scheduledStart > todayStart + 7 * 24 * 60 * 60 * 1000
  ) {
    throw new Error('只能预订今天到 7 天内的餐')
  }
  // 只对「今天」的订单检查截单时间，提前预订不受当天截单限制
  if (scheduledDate === todayDate) {
    const beijing = new Date(Date.now() + 8 * 60 * 60 * 1000)
    const nowMinutes = beijing.getUTCHours() * 60 + beijing.getUTCMinutes()
    const [deadlineHour, deadlineMinute] = setting.deadline.split(':').map(Number)
    if (nowMinutes > deadlineHour * 60 + deadlineMinute) {
      throw new Error('这一餐已经截单啦，下次早点来')
    }
  }
  if (
    Array.isArray(business.closedDates) &&
    business.closedDates.indexOf(scheduledDate) > -1
  ) {
    throw new Error('这一天休息，换个日子吧')
  }
  const weekday = new Date(scheduledStart + 8 * 60 * 60 * 1000).getUTCDay()
  if (
    Array.isArray(business.weeklyClosed) &&
    business.weeklyClosed.indexOf(weekday) > -1
  ) {
    throw new Error('这一天固定休息，换个日子吧')
  }

  const menu = loadMenus()[`${scheduledDate}_${meal}`]
  if (menu && menu.open === false) {
    throw new Error('这一餐还没排菜单')
  }

  if (!payload || !Array.isArray(payload.items) || payload.items.length === 0) {
    throw new Error('订单是空的')
  }
  if (payload.items.length > 20) {
    throw new Error('一次最多点 20 道菜')
  }

  // 同一道菜可能按规格/备注拆成多行，库存按行依次扣减（与云函数一致），
  // 多行合计超出剩余库存时后面的行必须被拦下，不能卖成负库存
  const remainingStock: Record<string, number> = {}
  const stockChanges: Array<{ dish: Dish; qty: number }> = []
  const orderItems = payload.items.map(raw => {
    if (!raw || typeof raw !== 'object') {
      throw new Error('订单数据不正确')
    }
    const dish = dishes.find(entry => entry.id === raw.dishId)
    if (!dish) {
      throw new Error('有菜品已经下架了，请刷新菜单')
    }
    if (dish.status !== 'on') {
      throw new Error(`${dish.name} 已售罄，换一道吧`)
    }
    // 即使这一餐没有排菜单，也要校验菜品是否供应这一餐
    if (!Array.isArray(dish.meals) || dish.meals.indexOf(meal) === -1) {
      throw new Error(`${dish.name} 这一餐不供应`)
    }
    if (menu && menu.dishIds.indexOf(raw.dishId) === -1) {
      throw new Error(`${dish.name} 这一餐不供应`)
    }
    const qty = Number(raw.qty)
    if (!Number.isInteger(qty) || qty < 1 || qty > 20) {
      throw new Error('菜品数量不正确')
    }
    const limited = typeof dish.stock === 'number' && dish.stock >= 0
    if (limited) {
      if (remainingStock[dish.id] === undefined) {
        remainingStock[dish.id] = dish.stock as number
      }
      if (remainingStock[dish.id] < qty) {
        throw new Error(`${dish.name} 卖完了，换一道吧`)
      }
      remainingStock[dish.id] -= qty
      stockChanges.push({ dish, qty })
    }
    const specs = Array.isArray(raw.specs)
      ? raw.specs
          .filter(spec => typeof spec === 'string' && spec.trim())
          .map(spec => spec.trim().slice(0, 20))
          .filter((spec, index, list) => list.indexOf(spec) === index)
          .slice(0, 10)
      : []
    const basePrice = Number(dish.price)
    if (!isFinite(basePrice) || basePrice < 0) {
      throw new Error(`${dish.name} 价格异常，请联系掌柜`)
    }
    const addonSum = (dish.addons || [])
      .filter(addon => specs.indexOf(addon.name) > -1)
      .reduce(
        (sum, addon) => sum + Math.max(0, Number(addon.price) || 0),
        0
      )
    // 与云函数一致：按菜品单价 + 已选加料按分四舍五入重新计价，不信任客户端传来的金额
    const unitPrice = Math.round((basePrice + addonSum) * 100) / 100
    return {
      dishId: dish.id,
      name: dish.name,
      price: unitPrice,
      cost: Math.max(0, Math.min(999, Number(dish.cost) || 0)),
      qty,
      specs,
      note: String(raw.note || '').slice(0, 50),
      allergens: Array.isArray(dish.allergens)
        ? dish.allergens.slice(0, 8)
        : [],
      stockDeducted: limited
    }
  })
  stockChanges.forEach(({ dish, qty }) => {
    dish.stock = Number(dish.stock) - qty
  })

  const profile = loadProfile()
  const orders = loadOrders()
  const now = Date.now()
  const amount = orderItems.reduce(
    (sum, item) => Math.round((sum + item.price * item.qty) * 100) / 100,
    0
  )
  const order: Order = {
    id: `o${now}`,
    no: String(orders.length + 1).padStart(3, '0'),
    items: orderItems,
    amount,
    meal,
    expectedTime: String(payload.expectedTime || '尽快').slice(0, 20),
    mode: String(payload.mode || '在家吃').slice(0, 20),
    note: String(payload.note || '').slice(0, 100),
    address: String(payload.address || '').trim().slice(0, 60),
    scheduledDate,
    profile: {
      dislikes: profile.dislikes.slice(),
      tastes: profile.tastes.slice()
    },
    status: 'pending',
    timeline: [{ status: 'pending', title: '已下单', time: now }],
    createdAt: now
  }
  if (requestId) {
    order.requestId = requestId
  }
  orders.unshift(order)
  orderItems.forEach(item => {
    if (item.stockDeducted) {
      addStockLog({
        dishId: item.dishId,
        dishName: item.name,
        delta: -Number(item.qty || 0),
        source: 'order',
        orderId: order.id,
        orderNo: order.no
      })
    }
  })
  saveOrders()
  return { ...order }
}

export async function cancelOrder(
  id: string,
  reason?: string
): Promise<Order | null> {
  await delay(80)
  const orders = loadOrders()
  const order = orders.find(item => item.id === id)
  if (!order) {
    throw new Error('订单不存在')
  }
  if (order.status !== 'pending') {
    throw new Error('已经接单啦，不能取消')
  }
  order.status = 'cancelled'
  order.cancelReason = Array.from(String(reason || '').trim())
    .slice(0, 50)
    .join('')
  order.cancelledBy = 'customer'
  order.timeline = (Array.isArray(order.timeline) ? order.timeline : []).concat(
    [
      {
        status: 'cancelled',
        title: STATUS_STEP_TEXT.cancelled,
        time: Date.now()
      }
    ]
  )
  for (const raw of Array.isArray(order.items) ? order.items : []) {
    const item = raw as any
    if (!item || typeof item !== 'object' || !item.stockDeducted) {
      continue
    }
    const qty = Number(item.qty) || 0
    const dish = dishes.find(entry => entry.id === item.dishId)
    if (dish && typeof dish.stock === 'number') {
      dish.stock = Number(dish.stock) + qty
      addStockLog({
        dishId: item.dishId,
        dishName: item.name,
        delta: qty,
        source: 'cancel',
        orderId: order.id,
        orderNo: order.no
      })
    }
  }
  saveOrders()
  return { ...order }
}

export async function updateOrderNote(
  id: string,
  note: string
): Promise<Order | null> {
  await delay(60)
  const orders = loadOrders()
  const order = orders.find(item => item.id === id)
  if (!order) {
    throw new Error('订单不存在')
  }
  if (['pending', 'accepted'].indexOf(order.status) === -1) {
    throw new Error('开火后就不能改备注啦')
  }
  const noteText = Array.from(String(note || '').trim())
    .slice(0, 100)
    .join('')
  // 与云函数一致：内容没变不写库，免得无谓刷新 noteUpdatedAt 让厨房误以为备注刚改过
  if (noteText === String(order.note || '')) {
    return { ...order }
  }
  order.note = noteText
  order.noteUpdatedAt = Date.now()
  saveOrders()
  return { ...order }
}

export async function sendOrderMessage(
  id: string,
  content: string
): Promise<OrderMessage> {
  await delay(60)
  const order = loadOrders().find(item => item.id === id)
  if (!order) {
    throw new Error('订单不存在')
  }
  const text = Array.from(String(content || '').trim())
    .slice(0, 100)
    .join('')
  if (!text) {
    throw new Error('说点什么吧')
  }
  const message: OrderMessage = {
    id: `msg${Date.now()}${Math.floor(Math.random() * 1000)}`,
    role: 'customer',
    content: text,
    at: Date.now()
  }
  order.messages = (Array.isArray(order.messages) ? order.messages : [])
    .slice(-49)
    .concat([message])
  order.adminUnread = Math.max(0, Number(order.adminUnread) || 0) + 1
  saveOrders()
  return { ...message }
}

export async function updateOrderSlot(
  id: string,
  meal: MealId,
  scheduledDate: string
): Promise<Order | null> {
  await delay(80)
  const order = loadOrders().find(item => item.id === id)
  if (!order) {
    throw new Error('订单不存在')
  }
  if (order.status !== 'pending') {
    throw new Error('接单后就不能改时间啦')
  }
  if (['breakfast', 'lunch', 'dinner'].indexOf(meal) === -1) {
    throw new Error('餐次不正确')
  }
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(scheduledDate) ||
    !isValidCalendarDateKey(scheduledDate)
  ) {
    throw new Error('日期不正确')
  }
  // 今天、截单时间与星期都按北京时间算，与云函数同一口径
  const now = Date.now()
  const today = chinaDateKey(now)
  const todayStart = Date.parse(today + 'T00:00:00+08:00')
  const scheduledStart = Date.parse(scheduledDate + 'T00:00:00+08:00')
  if (
    !isFinite(scheduledStart) ||
    scheduledStart < todayStart ||
    scheduledStart > todayStart + 7 * 24 * 60 * 60 * 1000
  ) {
    throw new Error('只能改到今天到 7 天内')
  }
  const beijing = new Date(now + 8 * 60 * 60 * 1000)
  const nowMinutes = beijing.getUTCHours() * 60 + beijing.getUTCMinutes()
  const business = loadBusiness()
  const setting = (business as any)[meal]
  if (!setting || setting.open === false) {
    throw new Error('这一餐还没开火，换一餐吧')
  }
  if (scheduledDate === today) {
    const [hour, minute] = String(setting.deadline || '23:59')
      .split(':')
      .map(Number)
    if (nowMinutes > hour * 60 + minute) {
      throw new Error('这一餐已经截单啦')
    }
  }
  const closedDates = Array.isArray(business.closedDates)
    ? business.closedDates
    : []
  if (closedDates.indexOf(scheduledDate) > -1) {
    throw new Error('这一天休息，换个日子吧')
  }
  const weekday = new Date(scheduledStart + 8 * 60 * 60 * 1000).getUTCDay()
  const weeklyClosed = Array.isArray(business.weeklyClosed)
    ? business.weeklyClosed
    : []
  if (weeklyClosed.indexOf(weekday) > -1) {
    throw new Error('这一天固定休息，换个日子吧')
  }
  const menu = loadMenus()[`${scheduledDate}_${meal}`]
  if (menu && menu.open === false) {
    throw new Error('这一餐还没排菜单')
  }
  const menuDishIds =
    menu && Array.isArray(menu.dishIds) ? menu.dishIds : null
  for (const item of Array.isArray(order.items) ? order.items : []) {
    if (!item || typeof item !== 'object') {
      throw new Error('订单数据不正确')
    }
    const dish = dishes.find(entry => entry.id === item.dishId)
    if (!dish || dish.status === 'off') {
      throw new Error(`${item.name} 已经下架了`)
    }
    // 与下单/结算页保持一致：手动标成售罄的菜不能再改到这一餐
    if (dish.status !== 'on') {
      throw new Error(`${item.name} 已经卖完了`)
    }
    if (!Array.isArray(dish.meals) || dish.meals.indexOf(meal) === -1) {
      throw new Error(`${item.name} 这一餐不供应`)
    }
    if (menuDishIds && menuDishIds.indexOf(item.dishId) === -1) {
      throw new Error(`${item.name} 不在这一餐的菜单里`)
    }
  }
  const changedMeal = meal !== order.meal
  let resetExpectedTime = changedMeal
  if (!resetExpectedTime && scheduledDate === today) {
    // 改到今天时，原来选的期望时间可能已经过了，回退为「尽快」
    const match = /^(\d{1,2}):(\d{2})$/.exec(
      String(order.expectedTime || '')
    )
    if (match) {
      const expectedMinutes = Number(match[1]) * 60 + Number(match[2])
      if (nowMinutes >= expectedMinutes) {
        resetExpectedTime = true
      }
    }
  }
  order.meal = meal
  order.scheduledDate = scheduledDate
  if (resetExpectedTime) {
    order.expectedTime = '尽快'
  }
  order.slotUpdatedAt = Date.now()
  saveOrders()
  return { ...order }
}

export async function urgeOrder(id: string): Promise<Order | null> {
  await delay(60)
  const orders = loadOrders()
  const order = orders.find(item => item.id === id)
  if (!order) {
    throw new Error('订单不存在')
  }
  if (['pending', 'accepted', 'cooking'].indexOf(order.status) === -1) {
    throw new Error('这一单不用催啦')
  }
  const now = Date.now()
  const lastUrge = Number(order.urgedAt || 0)
  if (lastUrge > 0 && now - lastUrge < 5 * 60 * 1000) {
    throw new Error('刚催过啦，掌勺人正在忙')
  }
  order.urgedAt = now
  order.urgeCount = (Number(order.urgeCount) || 0) + 1
  saveOrders()
  return { ...order }
}

export async function rateOrder(
  id: string,
  rating: number,
  feedback: string,
  tags: string[] = [],
  images: string[] = []
): Promise<Order | null> {
  await delay(60)
  const orders = loadOrders()
  const order = orders.find(item => item.id === id)
  if (!order) {
    throw new Error('订单不存在')
  }
  if (order.status !== 'completed') {
    throw new Error('吃完才能评价哦')
  }
  if ([1, 2, 3].indexOf(Number(rating)) === -1) {
    throw new Error('评价不太对')
  }
  const feedbackText = Array.from(String(feedback || '').trim())
    .slice(0, 50)
    .join('')
  const allowed = ['好吃', '分量足', '准时', '有点辣', '下次还想吃']
  const ratingTags: string[] = []
  ;(Array.isArray(tags) ? tags : []).forEach(tag => {
    const name = String(tag || '').trim()
    if (
      allowed.indexOf(name) > -1 &&
      ratingTags.indexOf(name) === -1 &&
      ratingTags.length < 4
    ) {
      ratingTags.push(name)
    }
  })
  const oldTags = Array.isArray(order.ratingTags) ? order.ratingTags : []
  const ratingImages: string[] = []
  ;(Array.isArray(images) ? images : []).forEach(src => {
    const value = String(src || '').trim()
    if (
      (/^cloud:\/\//.test(value) ||
        /^https:\/\//.test(value) ||
        /^http:\/\/tmp\//.test(value) ||
        /^http:\/\/usr\//.test(value) ||
        /^wxfile:\/\//.test(value) ||
        value.indexOf('/') === 0) &&
      ratingImages.indexOf(value) === -1 &&
      ratingImages.length < 3
    ) {
      ratingImages.push(value.slice(0, 300))
    }
  })
  const oldImages = Array.isArray(order.ratingImages)
    ? order.ratingImages
    : []
  const tagsChanged =
    ratingTags.length !== oldTags.length ||
    ratingTags.some(tag => oldTags.indexOf(tag) === -1)
  const imagesChanged =
    ratingImages.length !== oldImages.length ||
    ratingImages.some(src => oldImages.indexOf(src) === -1)
  const changed =
    Number(order.rating) !== Number(rating) ||
    String(order.feedback || '') !== feedbackText ||
    tagsChanged ||
    imagesChanged
  // 内容没变就不写库，避免白白刷新 ratedAt 让掌勺人正在写的回复失效
  if (!changed) {
    return { ...order }
  }
  order.rating = Number(rating)
  order.feedback = feedbackText
  order.ratingTags = ratingTags
  order.ratingImages = ratingImages
  order.ratedAt = Date.now()
  // 评价变了，针对旧评价的回复一律清掉（可能是在同一窗口里刚被掌勺人写上的）
  order.ownerReply = ''
  order.ownerReplyAt = 0
  saveOrders()
  return { ...order }
}

export async function replyRating(
  id: string,
  reply: string,
  ratedAt?: number
): Promise<Order | null> {
  await delay(60)
  const orders = loadOrders()
  const order = orders.find(item => item.id === id)
  if (!order) {
    throw new Error('订单不存在')
  }
  if (order.status !== 'completed') {
    throw new Error('吃完才能回复哦')
  }
  if ([1, 2, 3].indexOf(Number(order.rating)) === -1) {
    throw new Error('她还没评价，先等等')
  }
  const seenRatedAt = Number(ratedAt || 0)
  if (seenRatedAt && Number(order.ratedAt || 0) !== seenRatedAt) {
    throw new Error('她的评价刚刚更新了，刷新看看')
  }
  const text = Array.from(String(reply || '').trim())
    .slice(0, 50)
    .join('')
  if (!text) {
    throw new Error('回复不能为空')
  }
  order.ownerReply = text
  order.ownerReplyAt = Date.now()
  saveOrders()
  return { ...order }
}

export async function updateOrderStatus(
  id: string,
  status: OrderStatus,
  reason?: string
): Promise<Order | null> {
  await delay(80)
  const orders = loadOrders()
  const order = orders.find(item => item.id === id)
  if (!order) {
    throw new Error('订单不存在')
  }
  const allowed = ALLOWED_TRANSITIONS[order.status] || []
  if (allowed.indexOf(status) === -1) {
    throw new Error('当前状态不能变更为 ' + status)
  }
  const cancellableBefore =
    order.status === 'pending' || order.status === 'accepted'
  order.status = status
  if (status === 'cancelled') {
    order.cancelReason = Array.from(String(reason || '').trim())
      .slice(0, 50)
      .join('')
    order.cancelledBy = 'admin'
  }
  order.timeline = (Array.isArray(order.timeline) ? order.timeline : []).concat([
    {
      status,
      title: STATUS_STEP_TEXT[status],
      time: Date.now()
    }
  ])
  if (status === 'cancelled' && cancellableBefore) {
    for (const raw of Array.isArray(order.items) ? order.items : []) {
      const item = raw as any
      if (!item || typeof item !== 'object' || !item.stockDeducted) {
        continue
      }
      const qty = Number(item.qty) || 0
      const dish = dishes.find(entry => entry.id === item.dishId)
      if (dish && typeof dish.stock === 'number') {
        dish.stock = Number(dish.stock) + qty
        addStockLog({
          dishId: item.dishId,
          dishName: item.name,
          delta: qty,
          source: 'cancel',
          orderId: order.id,
          orderNo: order.no
        })
      }
    }
  }
  saveOrders()
  return { ...order }
}

export async function getMe(): Promise<MeInfo> {
  await delay(40)
  return {
    openid: 'demo-openid',
    isAdmin: true,
    initialized: true
  }
}

export async function initDb(): Promise<InitResult> {
  await delay(60)
  return {
    initialized: true,
    already: true,
    isAdmin: true
  }
}

export async function createWish(content: string): Promise<Wish> {
  await delay(80)
  const text = String(content || '').trim()
  if (!text || text.length > 50) {
    throw new Error('愿望需要 1-50 个字')
  }
  const now = Date.now()
  const wish: Wish = {
    id: `w${now}${Math.random().toString(36).slice(2, 6)}`,
    content: text,
    status: 'pending',
    plannedDate: '',
    reply: '',
    createdAt: now,
    updatedAt: now
  }
  const wishes = loadWishes()
  wishes.unshift(wish)
  saveWishes()
  return { ...wish }
}

export async function getWishes(): Promise<Wish[]> {
  await delay(60)
  // 与云函数同口径：按 createdAt 倒序，最多返回最近 50 条（坏时间按 0 排末尾）
  return loadWishes()
    .slice()
    .sort(
      (a, b) =>
        (Number((b as any).createdAt) || 0) -
        (Number((a as any).createdAt) || 0)
    )
    .slice(0, 50)
    .map(wish => ({ ...wish }))
}

export async function deleteWish(id: string): Promise<{ id: string }> {
  await delay(60)
  const safeId = String(id || '')
  if (!safeId) {
    throw new Error('缺少愿望 ID')
  }
  const wishes = loadWishes()
  const index = wishes.findIndex(item => item.id === safeId)
  if (index === -1) {
    throw new Error('愿望不存在')
  }
  wishes.splice(index, 1)
  saveWishes()
  return { id: safeId }
}

export async function updateWish(payload: {
  id: string
  status?: WishStatus
  plannedDate?: string
  reply?: string
}): Promise<Wish> {
  await delay(80)
  const input: any = payload && typeof payload === 'object' ? payload : {}
  const safeId = String(input.id || '')
  if (!safeId) {
    throw new Error('缺少愿望 ID')
  }
  const wish = loadWishes().find(item => item.id === safeId)
  if (!wish) {
    throw new Error('愿望不存在')
  }
  if (input.status !== undefined) {
    if (
      input.status !== 'pending' &&
      input.status !== 'planned' &&
      input.status !== 'done'
    ) {
      throw new Error('愿望状态不正确')
    }
    wish.status = input.status
  }
  if (input.plannedDate !== undefined) {
    wish.plannedDate = String(input.plannedDate || '').trim().slice(0, 20)
  }
  if (input.reply !== undefined) {
    wish.reply = String(input.reply || '').trim().slice(0, 50)
  }
  wish.updatedAt = Date.now()
  saveWishes()
  return { ...wish }
}

export async function getBusiness(): Promise<Business> {
  await delay(60)
  const data = normalizeBusinessData(loadBusiness())
  return JSON.parse(JSON.stringify(data))
}

export async function updateBusiness(payload: Business): Promise<Business> {
  await delay(80)
  const existing = loadBusiness()
  const next: any = JSON.parse(JSON.stringify(payload || {}))
  if (next.lowStockThreshold === undefined) {
    next.lowStockThreshold = existing.lowStockThreshold
  }
  if (next.noticeUntil === undefined) {
    next.noticeUntil = existing.noticeUntil
  }
  if (next.noticeFrom === undefined) {
    next.noticeFrom = existing.noticeFrom
  }
  if (
    next.noticeFrom &&
    next.noticeUntil &&
    String(next.noticeFrom) > String(next.noticeUntil)
  ) {
    throw new Error('公告开始日期不能晚于截止日期')
  }
  if (next.dailyGoal === undefined) {
    next.dailyGoal = existing.dailyGoal
  }
  if (next.monthlyGoal === undefined) {
    next.monthlyGoal = existing.monthlyGoal
  }
  businessCache = normalizeBusinessData(next) as any
  saveBusiness()
  return JSON.parse(JSON.stringify(businessCache))
}

export async function getMyProfile(): Promise<UserProfile> {
  await delay(60)
  return JSON.parse(JSON.stringify(loadProfile()))
}

const FAVORITES_CLOUD_KEY = 'kfl_favorites_cloud_v1'

const EATEN_CLOUD_KEY = 'kfl_eaten_cloud_v1'

function clampSyncTimestamp(value: any): number {
  const at = Number(value)
  if (!isFinite(at) || at <= 0) {
    return 0
  }
  return at
}

function normalizeFavoritesCloud(data: any): FavoritesCloudData {
  const input = data && typeof data === 'object' ? data : {}
  const ids: string[] = []
  ;(Array.isArray(input.ids) ? input.ids : []).forEach((id: any) => {
    const value = String(id || '').trim().slice(0, 100)
    if (value && ids.indexOf(value) === -1 && ids.length < 300) {
      ids.push(value)
    }
  })
  const times: Record<string, number> = {}
  ids.forEach(id => {
    const at = clampSyncTimestamp(input.times && input.times[id])
    if (at) {
      times[id] = at
    }
  })
  const removed: Record<string, number> = {}
  const removedInput =
    input.removed &&
    typeof input.removed === 'object' &&
    !Array.isArray(input.removed)
      ? input.removed
      : {}
  Object.keys(removedInput)
    .slice(0, 300)
    .forEach(key => {
      const id = String(key || '').trim().slice(0, 100)
      const at = clampSyncTimestamp(removedInput[key])
      if (id && at && !Object.prototype.hasOwnProperty.call(removed, id)) {
        removed[id] = at
      }
    })
  return {
    ids,
    times,
    removed,
    updatedAt: clampSyncTimestamp(input.updatedAt)
  }
}

function mergeFavoritesCloud(
  a: Partial<FavoritesCloudData> | null,
  b: Partial<FavoritesCloudData> | null
): FavoritesCloudData {
  const favAt: Record<string, number> = {}
  const removedAt: Record<string, number> = {}
  ;[a, b].forEach(src => {
    const item: any = src || {}
    ;(item.ids || []).forEach((id: any) => {
      const at = Number((item.times || {})[id] || 0) || 1
      if (!favAt[id] || at > favAt[id]) {
        favAt[id] = at
      }
    })
    Object.keys(item.removed || {}).forEach(id => {
      const at = Number(item.removed[id] || 0)
      if (at > (removedAt[id] || 0)) {
        removedAt[id] = at
      }
    })
  })
  const ids = Object.keys(favAt)
    .filter(id => (favAt[id] || 0) > (removedAt[id] || 0))
    .sort((x, y) => (favAt[x] || 0) - (favAt[y] || 0))
  // 与云函数一致：超过 300 条保留最近收藏的
  if (ids.length > 300) {
    ids.splice(0, ids.length - 300)
  }
  const times: Record<string, number> = {}
  ids.forEach(id => {
    times[id] = favAt[id]
  })
  const cutoff = Date.now() - 90 * 24 * 60 * 60 * 1000
  let removed: Record<string, number> = {}
  Object.keys(removedAt).forEach(id => {
    if ((removedAt[id] || 0) >= (favAt[id] || 0) && removedAt[id] > cutoff) {
      removed[id] = removedAt[id]
    }
  })
  const removedKeys = Object.keys(removed)
  if (removedKeys.length > 300) {
    const next: Record<string, number> = {}
    removedKeys
      .sort((x, y) => removed[x] - removed[y])
      .slice(removedKeys.length - 300)
      .forEach(id => {
        next[id] = removed[id]
      })
    removed = next
  }
  return { ids, times, removed, updatedAt: 0 }
}

export async function getFavorites(): Promise<FavoritesCloudData> {
  await delay(40)
  try {
    const raw = wx.getStorageSync(FAVORITES_CLOUD_KEY)
    return normalizeFavoritesCloud(raw ? JSON.parse(raw) : null)
  } catch (e) {
    return normalizeFavoritesCloud(null)
  }
}

export async function saveFavorites(
  payload: FavoritesCloudData
): Promise<FavoritesCloudData> {
  await delay(60)
  let existing: FavoritesCloudData | null = null
  try {
    const raw = wx.getStorageSync(FAVORITES_CLOUD_KEY)
    existing = raw ? normalizeFavoritesCloud(JSON.parse(raw)) : null
  } catch (e) {
    existing = null
  }
  const base = clampSyncTimestamp(payload && payload.baseUpdatedAt)
  const storedAt = existing ? existing.updatedAt : 0
  if (existing && base !== storedAt) {
    return {
      conflict: true,
      ids: existing.ids,
      times: existing.times,
      removed: existing.removed,
      updatedAt: storedAt
    }
  }
  const merged = mergeFavoritesCloud(
    existing || { ids: [], times: {}, removed: {} },
    normalizeFavoritesCloud(payload || ({} as any))
  )
  const data = {
    ids: merged.ids,
    times: merged.times,
    removed: merged.removed,
    updatedAt: Math.max(Date.now(), storedAt + 1)
  }
  try {
    wx.setStorageSync(FAVORITES_CLOUD_KEY, JSON.stringify(data))
  } catch (e) {
    // 忽略存储失败
  }
  return JSON.parse(JSON.stringify(data))
}

function normalizeEatenCloud(data: any): EatenCloudData {
  const input = data && typeof data === 'object' ? data : {}
  const map: Record<string, number> = {}
  const source =
    input.map && typeof input.map === 'object' && !Array.isArray(input.map)
      ? input.map
      : {}
  const maxFuture = Date.now() + 31 * 24 * 60 * 60 * 1000
  Object.keys(source)
    .slice(0, 300)
    .forEach(key => {
      const id = String(key || '').trim().slice(0, 64)
      const at = Number(source[key])
      if (
        id &&
        isFinite(at) &&
        at > 0 &&
        at <= maxFuture &&
        !Object.prototype.hasOwnProperty.call(map, id)
      ) {
        map[id] = at
      }
    })
  const ops: Record<string, number> = {}
  const opsInput =
    input.ops && typeof input.ops === 'object' && !Array.isArray(input.ops)
      ? input.ops
      : {}
  Object.keys(map).forEach(id => {
    ops[id] = clampSyncTimestamp(opsInput[id])
  })
  const removed: Record<string, number> = {}
  const removedInput =
    input.removed &&
    typeof input.removed === 'object' &&
    !Array.isArray(input.removed)
      ? input.removed
      : {}
  Object.keys(removedInput)
    .slice(0, 300)
    .forEach(rawKey => {
      const raw = String(rawKey || '')
      const op = clampSyncTimestamp(removedInput[rawKey])
      if (!raw || !op) {
        return
      }
      let key = ''
      const index = raw.lastIndexOf('@')
      if (index === -1) {
        key = `${raw.trim().slice(0, 64)}@*`
      } else {
        const id = raw.slice(0, index).trim().slice(0, 64)
        const atPart = raw.slice(index + 1)
        if (!id) {
          return
        }
        if (atPart === '*') {
          key = `${id}@*`
        } else {
          const mealAt = Number(atPart)
          if (!isFinite(mealAt) || mealAt <= 0) {
            return
          }
          key = `${id}@${mealAt}`
        }
      }
      if (!Object.prototype.hasOwnProperty.call(removed, key)) {
        removed[key] = op
      }
    })
  return {
    map,
    ops,
    removed,
    updatedAt: clampSyncTimestamp(input.updatedAt)
  }
}

function mergeEatenCloud(
  a: Partial<EatenCloudData> | null,
  b: Partial<EatenCloudData> | null
): EatenCloudData {
  const eatAt: Record<string, number> = {}
  const eatOp: Record<string, number> = {}
  const exact: Record<string, number> = {}
  const wildcard: Record<string, number> = {}
  ;[a, b].forEach(src => {
    const item: any = src || {}
    Object.keys(item.map || {}).forEach(id => {
      const at = Number(item.map[id] || 0)
      const op = Number((item.ops || {})[id] || 0)
      if (
        op > (eatOp[id] === undefined ? -1 : eatOp[id]) ||
        (op === (eatOp[id] === undefined ? -1 : eatOp[id]) &&
          at > (eatAt[id] || 0))
      ) {
        eatAt[id] = at
        eatOp[id] = op
      }
    })
    Object.keys(item.removed || {}).forEach(key => {
      const index = String(key).lastIndexOf('@')
      const id = index > -1 ? String(key).slice(0, index) : String(key)
      const atPart = index > -1 ? String(key).slice(index + 1) : '*'
      const op = Number(item.removed[key] || 0)
      if (atPart === '*') {
        if (op > (wildcard[id] || 0)) {
          wildcard[id] = op
        }
      } else if (op > (exact[key] || 0)) {
        exact[key] = op
      }
    })
  })
  const map: Record<string, number> = {}
  const ops: Record<string, number> = {}
  Object.keys(eatAt).forEach(id => {
    const at = eatAt[id]
    const op = eatOp[id] || 0
    const blockExact = exact[`${id}@${at}`] || 0
    const blockAny = wildcard[id] || 0
    if (
      (blockExact > 0 && blockExact >= op) ||
      (blockAny > 0 && blockAny >= op)
    ) {
      return
    }
    map[id] = at
    ops[id] = op
  })
  const cutoff = Date.now() - 90 * 24 * 60 * 60 * 1000
  const removed: Record<string, number> = {}
  Object.keys(exact).forEach(key => {
    const op = exact[key]
    if (op <= cutoff) {
      return
    }
    const index = key.lastIndexOf('@')
    const id = key.slice(0, index)
    const at = Number(key.slice(index + 1))
    if (Object.prototype.hasOwnProperty.call(eatAt, id)) {
      if (eatAt[id] === at && (eatOp[id] || 0) > op) {
        return
      }
    }
    removed[key] = op
  })
  Object.keys(wildcard).forEach(id => {
    if (wildcard[id] > cutoff) {
      removed[`${id}@*`] = wildcard[id]
    }
  })
  return { map, ops, removed, updatedAt: 0 }
}

export async function getEaten(): Promise<EatenCloudData> {
  await delay(40)
  try {
    const raw = wx.getStorageSync(EATEN_CLOUD_KEY)
    return normalizeEatenCloud(raw ? JSON.parse(raw) : null)
  } catch (e) {
    return normalizeEatenCloud(null)
  }
}

export async function saveEaten(
  payload: EatenCloudData
): Promise<EatenCloudData> {
  await delay(60)
  let existing: EatenCloudData | null = null
  try {
    const raw = wx.getStorageSync(EATEN_CLOUD_KEY)
    existing = raw ? normalizeEatenCloud(JSON.parse(raw)) : null
  } catch (e) {
    existing = null
  }
  const base = clampSyncTimestamp(payload && payload.baseUpdatedAt)
  const storedAt = existing ? existing.updatedAt : 0
  if (existing && base !== storedAt) {
    return Object.assign({ conflict: true }, existing)
  }
  const merged = mergeEatenCloud(
    existing || { map: {}, removed: {} },
    normalizeEatenCloud(payload || ({} as any))
  )
  const data = {
    map: merged.map,
    ops: merged.ops,
    removed: merged.removed,
    updatedAt: Math.max(Date.now(), storedAt + 1)
  }
  try {
    wx.setStorageSync(EATEN_CLOUD_KEY, JSON.stringify(data))
  } catch (e) {
    // 忽略存储失败
  }
  return JSON.parse(JSON.stringify(data))
}

export async function saveMyProfile(
  payload: UserProfile
): Promise<UserProfile> {
  await delay(80)
  const existing = loadProfile()
  const input: any = payload || {}
  const nextDate = (key: 'birthday' | 'anniversary', label: string) => {
    if (
      !Object.prototype.hasOwnProperty.call(input, key) ||
      input[key] === undefined
    ) {
      return existing[key] || ''
    }
    const text = String(input[key] || '').trim()
    if (!text) {
      return ''
    }
    const normalized = normalizeSpecialDate(text)
    if (!normalized) {
      throw new Error(`${label}日期格式不正确`)
    }
    if (normalized > chinaDateKey(Date.now())) {
      throw new Error(`${label}不能晚于今天`)
    }
    return normalized
  }
  profileCache = normalizeDemoProfile({
    dislikes:
      input.dislikes !== undefined ? input.dislikes : existing.dislikes,
    tastes: input.tastes !== undefined ? input.tastes : existing.tastes,
    address:
      input.address !== undefined ? String(input.address) : existing.address,
    birthday: nextDate('birthday', '生日'),
    anniversary: nextDate('anniversary', '纪念日')
  })
  saveProfile()
  return JSON.parse(JSON.stringify(profileCache))
}

// 与云函数口径一致：统计时订单条目容错（非数组或含 null 条目跳过），份数数值化
function statOrderItems(order: any): any[] {
  return Array.isArray(order && order.items)
    ? order.items.filter(item => isPlainObject(item))
    : []
}

function statItemQty(item: any): number {
  const qty = Number(item && item.qty)
  return isFinite(qty) ? qty : 0
}

function statRated(order: any): boolean {
  return typeof order.rating === 'number' && order.rating > 0
}

export async function getStats(): Promise<StoreStats> {
  await delay(60)
  const orders = loadOrders()
  // 与云函数一致：按北京时间用餐日期（scheduledDate，老订单回退下单日期）归当日
  const todayKey = chinaDateKey(Date.now())
  const today = orders.filter(order => {
    const scheduled =
      typeof order.scheduledDate === 'string' && order.scheduledDate
        ? order.scheduledDate
        : ''
    return (scheduled || chinaOrderDate(order)) === todayKey
  })
  const active = today.filter(order => order.status !== 'cancelled')
  const revenue = active.reduce(
    (sum, order) => sum + Number(order.amount || 0),
    0
  )
  const dishCount: Record<string, number> = {}
  active.forEach(order => {
    statOrderItems(order).forEach(item => {
      dishCount[item.name] =
        (dishCount[item.name] || 0) + statItemQty(item)
    })
  })
  const top = Object.keys(dishCount)
    .map(name => ({ name, qty: dishCount[name] }))
    .sort((a, b) => b.qty - a.qty)[0]
  const rated = today.filter(statRated)
  return {
    orderCount: active.length,
    completed: today.filter(order => order.status === 'completed').length,
    revenue: Number(revenue.toFixed(2)),
    topDish: top ? top.name : '',
    topQty: top ? top.qty : 0,
    totalOrders: orders.filter(order => order.status !== 'cancelled').length,
    ratedCount: rated.length,
    avgRating: rated.length
      ? Number(
          (
            rated.reduce((sum, order) => sum + Number(order.rating), 0) /
            rated.length
          ).toFixed(1)
        )
      : 0,
    goodRatings: today.filter(order => order.rating === 3).length
  }
}

export async function getKitchenStatus(): Promise<KitchenStatus> {
  await delay(40)
  const today = chinaDateKey(Date.now())
  const active = loadOrders().filter(order => {
    if (
      !order ||
      ['pending', 'accepted', 'cooking'].indexOf(order.status) === -1
    ) {
      return false
    }
    if (order.scheduledDate) {
      return String(order.scheduledDate) === today
    }
    const created = Number(order.createdAt)
    return isFinite(created) && chinaDateKey(created) === today
  }).length
  return { active, busy: active > 0 }
}

export async function getDishSales(name: string): Promise<DishSales> {
  await delay(60)
  const target = String(name || '')
    .trim()
    .slice(0, 30)
  if (!target) {
    throw new Error('缺少菜品名称')
  }
  let qty = 0
  let orders = 0
  // 与云函数同口径：近 30 个自然日按北京时间当天 0 点起算
  const start = chinaDayStart(Date.now()) - 29 * 24 * 60 * 60 * 1000
  const dailyMap: Record<string, { date: string; qty: number }> = {}
  for (let i = 6; i >= 0; i--) {
    const date = chinaDateKey(Date.now() - i * 24 * 60 * 60 * 1000)
    dailyMap[date] = { date, qty: 0 }
  }
  loadOrders()
    .filter(order => Number(order.createdAt) >= start)
    .forEach(order => {
      if (order.status === 'cancelled') {
        return
      }
      let matched = 0
      statOrderItems(order).forEach(item => {
        if (item.name === target) {
          const count = statItemQty(item)
          qty += count
          matched += count
        }
      })
      if (matched > 0) {
        orders++
        const key = chinaDateKey(Number(order.createdAt))
        if (dailyMap[key]) {
          dailyMap[key].qty += matched
        }
      }
    })
  const daily = Object.keys(dailyMap)
    .sort()
    .map(key => ({
      date: key,
      label: `${Number(key.slice(5, 7))}/${Number(key.slice(8, 10))}`,
      qty: dailyMap[key].qty
    }))
  return { name: target, qty, orders, daily }
}

export async function getDishStats(dishId: string): Promise<DishStats> {
  await delay(60)
  const target = String(dishId || '').trim().slice(0, 64)
  if (!target) {
    throw new Error('缺少菜品 ID')
  }
  const days = 90
  const chinaNow = new Date(Date.now() + 8 * 60 * 60 * 1000)
  const todayStart =
    Date.UTC(
      chinaNow.getUTCFullYear(),
      chinaNow.getUTCMonth(),
      chinaNow.getUTCDate()
    ) - 8 * 60 * 60 * 1000
  const start = todayStart - (days - 1) * 24 * 60 * 60 * 1000
  let orders = 0
  let qty = 0
  let ratedCount = 0
  let ratingSum = 0
  let goodCount = 0
  let lastAt = 0
  loadOrders()
    .filter(order => Number(order.createdAt) >= start)
    .forEach(order => {
      if (order.status === 'cancelled') {
        return
      }
      let matched = false
      statOrderItems(order).forEach(item => {
        if (item.dishId === target) {
          matched = true
          qty += statItemQty(item)
        }
      })
      if (!matched) {
        return
      }
      orders++
      lastAt = Math.max(lastAt, Number(order.createdAt || 0))
      const rating = Number(order.rating)
      if ([1, 2, 3].indexOf(rating) > -1) {
        ratedCount++
        ratingSum += rating
        if (rating === 3) {
          goodCount++
        }
      }
    })
  return {
    dishId: target,
    days,
    orders,
    qty,
    lastAt,
    ratedCount,
    avgRating: ratedCount
      ? Number((ratingSum / ratedCount).toFixed(1))
      : 0,
    goodRate: ratedCount
      ? Math.round((goodCount / ratedCount) * 100)
      : 0
  }
}

export async function getStockLogs(
  dishId: string,
  limit = 10
): Promise<StockLog[]> {
  await delay(40)
  // 与云函数同口径：limit 非法/非正（含负数、Infinity）回落 10，上限 50
  const rawLimit = Number(limit)
  const size =
    isFinite(rawLimit) && rawLimit > 0
      ? Math.max(1, Math.min(50, Math.floor(rawLimit)))
      : 10
  return stockLogs
    .filter(log => !dishId || log.dishId === dishId)
    .slice(0, size)
    .map(log => ({ ...log }))
}

function buildTopRatedDishes(orders: Order[]) {
  const groups: Record<
    string,
    { name: string; sum: number; count: number }
  > = {}
  ;(orders || [])
    .slice()
    .sort((a, b) => Number(a.createdAt || 0) - Number(b.createdAt || 0))
    .forEach(order => {
      const rating = typeof order.rating === 'number' ? order.rating : NaN
      if (!Number.isInteger(rating) || rating < 1 || rating > 3) {
        return
      }
      const seenIds: Record<string, boolean> = {}
      const seenNames: Record<string, boolean> = {}
      statOrderItems(order).forEach(item => {
        const id = String(item.dishId || '').trim()
        const name = String(item.name || '').trim() || '未命名'
        if (id && seenIds[id]) {
          return
        }
        if (seenNames[name]) {
          return
        }
        if (id) {
          seenIds[id] = true
        }
        seenNames[name] = true
        const key = id ? `id:${id}` : `name:${name}`
        if (!groups[key]) {
          groups[key] = { name, sum: 0, count: 0 }
        }
        groups[key].name = name
        groups[key].sum += rating
        groups[key].count += 1
      })
    })
  const byName: Record<
    string,
    { name: string; sum: number; count: number }
  > = {}
  Object.keys(groups).forEach(key => {
    const group = groups[key]
    if (!byName[group.name]) {
      byName[group.name] = { name: group.name, sum: 0, count: 0 }
    }
    byName[group.name].sum += group.sum
    byName[group.name].count += group.count
  })
  return Object.keys(byName)
    .map(name => byName[name])
    .filter(group => group.count >= MIN_RATED_DISH_ORDERS)
    .sort(
      (a, b) =>
        b.sum / b.count - a.sum / a.count ||
        b.count - a.count ||
        (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)
    )
    .slice(0, TOP_RATED_DISH_LIMIT)
    .map(group => ({
      name: group.name,
      avgRating: Number((group.sum / group.count).toFixed(1)),
      ratedCount: group.count
    }))
}

export async function getKitchenReport(
  rangeDays = 30
): Promise<KitchenReport> {
  await delay(80)
  const days = Number(rangeDays) === 7 ? 7 : 30
  // 区间、本月、上月同期全部按北京时间自然日计算（与云函数 getKitchenReport 同口径）
  const now = Date.now()
  const todayStart = chinaDayStart(now)
  const start = todayStart - (days - 1) * 24 * 60 * 60 * 1000
  const orders = loadOrders().filter(
    order => Number(order.createdAt) >= start
  )
  const active = orders.filter(order => order.status !== 'cancelled')
  const revenue = active.reduce(
    (sum, order) => sum + Number(order.amount || 0),
    0
  )
  const monthStart = chinaStartOfMonth(now)
  const monthRevenue = loadOrders()
    .filter(
      order =>
        Number(order.createdAt) >= monthStart &&
        order.status !== 'cancelled'
    )
    .reduce((sum, order) => sum + Number(order.amount || 0), 0)
  const china = new Date(now + 8 * 60 * 60 * 1000)
  const chinaYear = china.getUTCFullYear()
  const chinaMonth = china.getUTCMonth()
  const previousMonthDays = new Date(
    Date.UTC(chinaYear, chinaMonth, 0)
  ).getUTCDate()
  const previousSameDay = Math.min(china.getUTCDate(), previousMonthDays)
  const previousMonthStart =
    Date.UTC(chinaYear, chinaMonth - 1, 1) - 8 * 60 * 60 * 1000
  const previousMonthEnd =
    Date.UTC(chinaYear, chinaMonth - 1, previousSameDay + 1) -
    8 * 60 * 60 * 1000
  const previousActive = loadOrders().filter(
    order =>
      Number(order.createdAt) >= previousMonthStart &&
      Number(order.createdAt) < previousMonthEnd &&
      order.status !== 'cancelled'
  )
  const previousMonth = {
    revenue: Number(
      previousActive
        .reduce((sum, order) => sum + Number(order.amount || 0), 0)
        .toFixed(2)
    ),
    orders: previousActive.length,
    startDate: chinaDateKey(previousMonthStart),
    endDate: chinaDateKey(previousMonthEnd - 24 * 60 * 60 * 1000)
  }
  const dailyMap: Record<string, any> = {}
  for (let i = 0; i < days; i++) {
    const date = chinaDateKey(start + i * 24 * 60 * 60 * 1000)
    dailyMap[date] = { date, amount: 0, count: 0 }
  }
  active.forEach(order => {
    const key = chinaOrderDate(order)
    if (dailyMap[key]) {
      dailyMap[key].amount += Number(order.amount || 0)
      dailyMap[key].count += 1
    }
  })
  const daily = Object.keys(dailyMap)
    .sort()
    .map(key => ({
      ...dailyMap[key],
      amount: Number(dailyMap[key].amount.toFixed(2)),
      label: `${Number(key.slice(5, 7))}/${Number(key.slice(8, 10))}`
    }))
  const dishMap: Record<string, any> = {}
  active.forEach(order => {
    statOrderItems(order).forEach(item => {
      const name = item.name || '未命名'
      if (!dishMap[name]) {
        dishMap[name] = { name, qty: 0, revenue: 0 }
      }
      const qty = statItemQty(item)
      dishMap[name].qty += qty
      dishMap[name].revenue += Number(item.price || 0) * qty
    })
  })
  const topDishes = Object.keys(dishMap)
    .map(name => ({
      ...dishMap[name],
      revenue: Number(dishMap[name].revenue.toFixed(2))
    }))
    .sort((a, b) => b.qty - a.qty || b.revenue - a.revenue)
    .slice(0, 8)
  const dishIdByName: Record<string, string> = {}
  dishes.forEach(dish => {
    dishIdByName[dish.name] = dish.id
  })
  topDishes.forEach(dish => {
    dish.id = dishIdByName[dish.name] || ''
  })
  const slowDishes = dishes
    .filter(dish => dish.status !== 'off')
    .map(dish => {
      const stat = dishMap[dish.name] || { qty: 0, revenue: 0 }
      return {
        id: dish.id,
        name: dish.name,
        status: dish.status || 'on',
        stock: typeof dish.stock === 'number' ? dish.stock : null,
        qty: Number(stat.qty || 0),
        revenue: Number(Number(stat.revenue || 0).toFixed(2))
      }
    })
    .sort((a, b) => a.qty - b.qty || a.name.localeCompare(b.name))
    .slice(0, 5)
  const costByName: Record<string, number> = {}
  dishes.forEach(dish => {
    const value = Number(dish.cost)
    if (isFinite(value) && value > 0) {
      costByName[dish.name] = value
    }
  })
  let costQty = 0
  let costRevenue = 0
  let costTotal = 0
  active.forEach(order => {
    statOrderItems(order).forEach(item => {
      const rawCost =
        item.cost !== undefined ? Number(item.cost) : costByName[item.name]
      const unitCost = isFinite(rawCost) ? rawCost : 0
      if (unitCost <= 0) {
        return
      }
      const qty = statItemQty(item)
      costQty += qty
      costRevenue += Number(item.price || 0) * qty
      costTotal += unitCost * qty
    })
  })
  const costStats = {
    qty: costQty,
    revenue: Number(costRevenue.toFixed(2)),
    cost: Number(costTotal.toFixed(2)),
    profit: Number((costRevenue - costTotal).toFixed(2)),
    margin:
      costRevenue > 0
        ? Math.round(((costRevenue - costTotal) / costRevenue) * 100)
        : 0
  }
  const rowQty: Record<string, number> = {}
  const rowCostQty: Record<string, number> = {}
  const rowCost: Record<string, number> = {}
  active.forEach(order => {
    statOrderItems(order).forEach(item => {
      const name = item.name || '未命名'
      const qty = statItemQty(item)
      rowQty[name] = (rowQty[name] || 0) + qty
      const rawCost =
        item.cost !== undefined ? Number(item.cost) : costByName[name]
      const unitCost = isFinite(rawCost) ? rawCost : 0
      if (unitCost > 0) {
        rowCostQty[name] = (rowCostQty[name] || 0) + qty
        rowCost[name] = (rowCost[name] || 0) + unitCost * qty
      }
    })
  })
  const dishRows = dishes
    .map(dish => {
      const stat = dishMap[dish.name] || { qty: 0, revenue: 0 }
      const qty = Number(stat.qty || 0)
      const revenue = Number(Number(stat.revenue || 0).toFixed(2))
      const hasCost =
        qty > 0 &&
        Number(rowCostQty[dish.name] || 0) === qty &&
        Number(rowCost[dish.name] || 0) > 0
      const cost = hasCost
        ? Number(Number(rowCost[dish.name]).toFixed(2))
        : null
      const profit = hasCost
        ? Number((revenue - cost).toFixed(2))
        : null
      return {
        id: dish.id,
        name: dish.name,
        categoryId: dish.categoryId || '',
        status: dish.status || 'on',
        qty,
        revenue,
        cost,
        profit,
        margin:
          hasCost && revenue > 0
            ? Math.round((profit / revenue) * 100)
            : null
      }
    })
    .sort(
      (a, b) =>
        b.qty - a.qty ||
        b.revenue - a.revenue ||
        a.name.localeCompare(b.name)
    )
  const rated = active.filter(statRated)
  const avgRating = rated.length
    ? Number(
        (
          rated.reduce((sum, order) => sum + Number(order.rating), 0) /
          rated.length
        ).toFixed(1)
      )
    : 0
  const goodRate = rated.length
    ? Math.round(
        (rated.filter(order => Number(order.rating) === 3).length /
          rated.length) *
          100
      )
    : 0
  const repliedRatings = rated.filter(
    order => String(order.ownerReply || '').trim()
  ).length
  const replyRate = rated.length
    ? Math.round((repliedRatings / rated.length) * 100)
    : 0
  const tagMap: Record<string, number> = {}
  active.forEach(order => {
    ;(Array.isArray(order.ratingTags) ? order.ratingTags : []).forEach(tag => {
      const name = String(tag || '')
      if (name) {
        tagMap[name] = (tagMap[name] || 0) + 1
      }
    })
  })
  const topTags = Object.keys(tagMap)
    .map(name => ({ name, count: tagMap[name] }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 5)
  const mealStats = (['breakfast', 'lunch', 'dinner'] as MealId[]).map(
    meal => {
      const list = active.filter(order => order.meal === meal)
      return {
        meal,
        count: list.length,
        revenue: Number(
          list
            .reduce((sum, order) => sum + Number(order.amount || 0), 0)
            .toFixed(2)
        )
      }
    }
  )
  const topRatedDishes = buildTopRatedDishes(active)
  return {
    days,
    startDate: chinaDateKey(start),
    endDate: chinaDateKey(todayStart),
    totalOrders: active.length,
    cancelled: orders.length - active.length,
    completed: active.filter(order => order.status === 'completed').length,
    revenue: Number(revenue.toFixed(2)),
    monthRevenue: Number(monthRevenue.toFixed(2)),
    monthOrders: loadOrders().filter(
      order =>
        Number(order.createdAt) >= monthStart &&
        order.status !== 'cancelled'
    ).length,
    previousMonth,
    avgOrder: active.length
      ? Number((revenue / active.length).toFixed(2))
      : 0,
    daily,
    topDishes,
    slowDishes,
    costStats,
    dishRows,
    ratedCount: rated.length,
    avgRating,
    goodRate,
    repliedRatings,
    replyRate,
    topTags,
    mealStats,
    topRatedDishes,
    minRatedOrders: MIN_RATED_DISH_ORDERS
  }
}

export async function getMyStats(): Promise<MyStats> {
  await delay(60)
  const orders = loadOrders()
  const valid = orders.filter(order => order.status !== 'cancelled')
  // 与云函数 getMyStats 同口径：今天、本周一都按北京时间算
  const now = Date.now()
  const todayKey = chinaDateKey(now)
  const monthPrefix = todayKey.slice(0, 7)
  // 与干饭足迹同口径：按用餐日期归月
  const effectiveDate = (order: any) =>
    typeof order.scheduledDate === 'string' && order.scheduledDate
      ? order.scheduledDate
      : chinaOrderDate(order)
  const monthly = valid.filter(order => {
    const date = effectiveDate(order)
    return date.slice(0, 7) === monthPrefix && date <= todayKey
  })
  const dishCount: Record<string, number> = {}
  monthly.forEach(order => {
    statOrderItems(order).forEach(item => {
      dishCount[item.name] =
        (dishCount[item.name] || 0) + statItemQty(item)
    })
  })
  const favorite =
    Object.keys(dishCount).sort((a, b) => dishCount[b] - dishCount[a])[0] ||
    '还没点过'
  const weekStartKey = chinaDateKey(chinaStartOfWeek(now))
  // 本周小结按用餐日期归周：周日晚上订的周一早餐也算本周
  const weekly = valid.filter(order => {
    if (order.status !== 'completed') {
      return false
    }
    const date = effectiveDate(order)
    return date >= weekStartKey && date <= todayKey
  })
  const weekDishCount: Record<string, number> = {}
  weekly.forEach(order => {
    statOrderItems(order).forEach(item => {
      weekDishCount[item.name] =
        (weekDishCount[item.name] || 0) + statItemQty(item)
    })
  })
  const weekFavorite =
    Object.keys(weekDishCount).sort(
      (a, b) => weekDishCount[b] - weekDishCount[a]
    )[0] || ''
  return {
    total: valid.length,
    month: monthly.length,
    monthSpend: Number(
      monthly
        .reduce((sum, order) => sum + Number(order.amount || 0), 0)
        .toFixed(2)
    ),
    favorite,
    week: weekly.length,
    weekSpend: Number(
      weekly
        .reduce((sum, order) => sum + Number(order.amount || 0), 0)
        .toFixed(2)
    ),
    weekFavorite,
    weekFavoriteQty: weekFavorite ? weekDishCount[weekFavorite] : 0
  }
}

export async function createCoupon(payload: {
  title: string
  note: string
  expiresInDays?: number
}): Promise<Coupon> {
  await delay(80)
  const input: any = payload && typeof payload === 'object' ? payload : {}
  const title = String(input.title || '').trim()
  if (!title || title.length > 20) {
    throw new Error('券名需要 1-20 个字')
  }
  const now = Date.now()
  const days = Number(input.expiresInDays || 0)
  const expiresInDays =
    isFinite(days) && days > 0 ? Math.min(365, Math.floor(days)) : 0
  const coupon: Coupon = {
    id: `c${now}${Math.random().toString(36).slice(2, 6)}`,
    title,
    note: String(input.note || '').trim().slice(0, 40),
    status: 'unused',
    owner: '',
    createdAt: now,
    claimedAt: 0,
    usedAt: 0,
    expiresAt: expiresInDays ? now + expiresInDays * 24 * 60 * 60 * 1000 : 0
  }
  const coupons = loadCoupons()
  coupons.unshift(coupon)
  saveCoupons()
  return { ...coupon }
}

export async function getCoupons(): Promise<Coupon[]> {
  await delay(60)
  // 与云函数管理员视图同口径：按 createdAt 倒序、最多 50 条（坏时间按 0 排末尾）
  return loadCoupons()
    .slice()
    .sort(
      (a, b) =>
        (Number((b as any).createdAt) || 0) -
        (Number((a as any).createdAt) || 0)
    )
    .slice(0, 50)
    .map(coupon => ({ ...coupon }))
}

export async function getMyExpiringCoupons(): Promise<{ count: number }> {
  await delay(40)
  const now = Date.now()
  const soon = now + 3 * 24 * 60 * 60 * 1000
  const count = loadCoupons().filter(
    coupon =>
      coupon.owner === 'demo-openid' &&
      coupon.status === 'unused' &&
      Number(coupon.expiresAt || 0) >= now &&
      Number(coupon.expiresAt || 0) <= soon
  ).length
  return { count }
}

export async function claimCoupon(id: string): Promise<Coupon> {
  await delay(80)
  const safeId = String(id || '')
  if (!safeId) {
    throw new Error('缺少券 ID')
  }
  const coupon = loadCoupons().find(item => item.id === safeId)
  if (!coupon) {
    throw new Error('券不存在')
  }
  if (coupon.status === 'used') {
    throw new Error('这张券已经用掉了')
  }
  if (coupon.owner && coupon.owner !== 'demo-openid') {
    throw new Error('这张券已经被领走了')
  }
  if (coupon.expiresAt && Number(coupon.expiresAt) < Date.now()) {
    throw new Error('这张券过期了')
  }
  if (!coupon.owner) {
    const now = Date.now()
    // 与云函数同口径：手里的未使用、未过期券达到 5 张就不能再领
    const held = loadCoupons().filter(
      item =>
        item.owner === 'demo-openid' &&
        item.status === 'unused' &&
        (!item.expiresAt || Number(item.expiresAt) >= now)
    ).length
    if (held >= 5) {
      throw new Error('手里的券还没用完，先用掉再领')
    }
    coupon.owner = 'demo-openid'
    coupon.claimedAt = now
  }
  saveCoupons()
  return { ...coupon }
}

export async function useCoupon(id: string): Promise<Coupon> {
  await delay(80)
  const safeId = String(id || '')
  if (!safeId) {
    throw new Error('缺少券 ID')
  }
  const coupon = loadCoupons().find(item => item.id === safeId)
  if (!coupon) {
    throw new Error('券不存在')
  }
  if (coupon.owner !== 'demo-openid') {
    throw new Error('这张券不是你的')
  }
  if (coupon.status === 'used') {
    throw new Error('这张券已经用掉了')
  }
  if (coupon.expiresAt && Number(coupon.expiresAt) < Date.now()) {
    throw new Error('这张券过期了')
  }
  coupon.status = 'used'
  coupon.usedAt = Date.now()
  saveCoupons()
  return { ...coupon }
}

export async function releaseCoupon(id: string): Promise<Coupon> {
  await delay(80)
  const safeId = String(id || '')
  if (!safeId) {
    throw new Error('缺少券 ID')
  }
  const coupon = loadCoupons().find(item => item.id === safeId)
  if (!coupon) {
    throw new Error('券不存在')
  }
  if (coupon.owner !== 'demo-openid') {
    throw new Error('这张券不是你的')
  }
  if (coupon.status === 'used') {
    throw new Error('这张券已经用掉了')
  }
  if (coupon.expiresAt && Number(coupon.expiresAt) < Date.now()) {
    throw new Error('这张券过期了')
  }
  coupon.owner = ''
  coupon.claimedAt = 0
  saveCoupons()
  return { ...coupon }
}

export async function deleteCoupon(id: string): Promise<{ id: string }> {
  await delay(80)
  const safeId = String(id || '')
  if (!safeId) {
    throw new Error('缺少券 ID')
  }
  const coupons = loadCoupons()
  const index = coupons.findIndex(coupon => coupon.id === safeId)
  if (index === -1) {
    throw new Error('券不存在')
  }
  coupons.splice(index, 1)
  saveCoupons()
  return { id: safeId }
}

export async function rollMenu(): Promise<any> {
  await delay(60)
  const now = Date.now()
  const today = chinaDateKey(now)
  const tomorrow = chinaDateKey(now + 24 * 60 * 60 * 1000)
  // 与云函数 autoRollMenu 同口径：每天只滚动一次，重复调用既不重建删掉的
  // 次日菜单，也不再恢复当天手动售罄的菜
  let lastRoll = ''
  try {
    lastRoll = String(wx.getStorageSync(LAST_ROLL_KEY) || '')
  } catch (e) {
    lastRoll = ''
  }
  if (lastRoll === today) {
    return { date: tomorrow, menus: [], restored: 0, skipped: true }
  }
  const menus = loadMenus()
  const rolled: MealId[] = []
  const mealsList: MealId[] = ['breakfast', 'lunch', 'dinner']
  for (const meal of mealsList) {
    const key = `${tomorrow}_${meal}`
    if (menus[key]) {
      continue
    }
    const current = menus[`${today}_${meal}`]
    if (!current) {
      continue
    }
    menus[key] = {
      exists: true,
      date: tomorrow,
      meal,
      dishIds: Array.isArray(current.dishIds)
        ? current.dishIds.filter(id => typeof id === 'string')
        : [],
      open: current.open !== false
    }
    rolled.push(meal)
  }
  saveMenus()
  let restored = 0
  dishes.forEach(dish => {
    if (dish.status === 'soldout') {
      dish.status = 'on'
      dishStatusOverrides[dish.id] = 'on'
      restored++
    }
  })
  if (restored) {
    persistOverrides()
  }
  try {
    wx.setStorageSync(LAST_ROLL_KEY, today)
  } catch (e) {
    // 记录失败时下次再滚一次，与云函数行为一致
  }
  return { date: tomorrow, menus: rolled, restored, skipped: false }
}

export async function deleteMenu(
  date: string,
  meal: MealId
): Promise<{ date: string; meal: MealId }> {
  await delay(60)
  const safeDate = normalizeDemoMenuDate(date)
  if ((['breakfast', 'lunch', 'dinner'] as MealId[]).indexOf(meal) === -1) {
    throw new Error('请选择餐次')
  }
  const menus = loadMenus()
  delete menus[`${safeDate}_${meal}`]
  saveMenus()
  return { date: safeDate, meal }
}

const MENU_TEMPLATES_KEY = 'kfl_menu_templates_server_v1'

function loadServerTemplates(): MenuTemplate[] {
  try {
    const raw = wx.getStorageSync(MENU_TEMPLATES_KEY)
    const list = raw ? JSON.parse(raw) : []
    return Array.isArray(list) ? list : []
  } catch (e) {
    return []
  }
}

export async function getMenuTemplates(): Promise<MenuTemplate[]> {
  await delay(60)
  return loadServerTemplates()
    .filter(item => item && typeof item === 'object')
    .map(item => ({
      ...item,
      name: String(item.name || '')
        .trim()
        .slice(0, 12),
      dishIds: Array.isArray(item.dishIds)
        ? item.dishIds.filter(id => typeof id === 'string')
        : []
    }))
    .filter(item => item.name && item.dishIds.length)
}

export async function exportData(): Promise<BackupData> {
  await delay(80)
  const [categories, dishes, wishes, coupons, templates] = await Promise.all([
    getCategories(),
    getDishes(),
    getWishes(),
    getCoupons(),
    getMenuTemplates()
  ])
  const menuMap = loadMenus()
  const menus = Object.keys(menuMap).map(key => menuMap[key])
  // 与云函数同口径：订单按 createdAt 倒序取最近 200 单
  const orders = sortOrdersDesc(loadOrders())
    .slice(0, 200)
    .map(order => ({ ...order }))
  return {
    exportedAt: Date.now(),
    version: '1.0',
    ordersLimit: 200,
    counts: {
      categories: categories.length,
      dishes: dishes.length,
      menus: menus.length,
      coupons: coupons.length,
      wishes: wishes.length,
      orders: orders.length
    },
    data: {
      categories,
      dishes,
      menus,
      coupons,
      wishes,
      orders,
      config: {
        initialized: true,
        business: loadBusiness(),
        menuTemplates: templates
      }
    }
  }
}

export async function saveMenuTemplates(
  templates: MenuTemplate[]
): Promise<MenuTemplate[]> {
  await delay(80)
  const raw: any[] = Array.isArray(templates) ? templates : []
  const list = raw
    .slice(0, 15)
    .map((item: any, index) => {
      const safe = isPlainObject(item) ? item : {}
      const rawUpdatedAt = Number(safe.updatedAt)
      return {
        id: String(safe.id || `tpl-${index}`).slice(0, 40),
        name: String(safe.name || '').trim().slice(0, 12),
        meal: (['breakfast', 'lunch', 'dinner'] as MealId[]).indexOf(safe.meal) > -1
          ? safe.meal
          : ('lunch' as MealId),
        dishIds: Array.isArray(safe.dishIds)
          ? safe.dishIds.filter((id: any) => typeof id === 'string').slice(0, 50)
          : [],
        updatedAt: isFinite(rawUpdatedAt) && rawUpdatedAt > 0
          ? rawUpdatedAt
          : Date.now()
      }
    })
    .filter(item => item.name && item.dishIds.length)
  try {
    wx.setStorageSync(MENU_TEMPLATES_KEY, JSON.stringify(list))
  } catch (e) {
    // 忽略存储失败
  }
  return list
}

export async function getMenuForDate(
  date: string,
  meal: MealId
): Promise<DailyMenu> {
  await delay(60)
  const safeDate = normalizeDemoMenuDate(date)
  const safeMeal: MealId =
    (['breakfast', 'lunch', 'dinner'] as MealId[]).indexOf(meal) > -1
      ? meal
      : 'lunch'
  const menu = loadMenus()[`${safeDate}_${safeMeal}`]
  if (!menu) {
    return { exists: false, date: safeDate, meal: safeMeal, dishIds: [], open: true }
  }
  return {
    exists: true,
    date: safeDate,
    meal: safeMeal,
    dishIds: Array.isArray(menu.dishIds)
      ? menu.dishIds.filter(id => typeof id === 'string')
      : [],
    open: menu.open !== false
  }
}

// 与云函数 normalizeMenuDate 同口径：只能安排今天到 7 天内的菜单
function normalizeDemoMenuDate(value: any): string {
  return normalizeMenuDateKey(value, chinaDateKey(Date.now()))
}

// 演示也按北京时间算日期，和云函数保持同一口径
function chinaDateKey(ts: number): string {
  const d = new Date(ts + 8 * 60 * 60 * 1000)
  const month = String(d.getUTCMonth() + 1).padStart(2, '0')
  const day = String(d.getUTCDate()).padStart(2, '0')
  return `${d.getUTCFullYear()}-${month}-${day}`
}

// 北京时间当天 0 点的时间戳（北京无夏令时，固定 +8 即可）
function chinaDayStart(ts: number): number {
  const DAY = 24 * 60 * 60 * 1000
  const shifted = ts + 8 * 60 * 60 * 1000
  return shifted - (shifted % DAY) - 8 * 60 * 60 * 1000
}

// 北京时间当月 1 日 0 点（与云函数 chinaStartOfMonth 同口径）
function chinaStartOfMonth(ts: number): number {
  const d = new Date(ts + 8 * 60 * 60 * 1000)
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1) - 8 * 60 * 60 * 1000
}

// 北京时间本周一 0 点（与云函数 chinaStartOfWeek 同口径）
function chinaStartOfWeek(ts: number): number {
  const d = new Date(ts + 8 * 60 * 60 * 1000)
  const offset = (d.getUTCDay() + 6) % 7
  return chinaDayStart(ts) - offset * 24 * 60 * 60 * 1000
}

// 订单按北京时间归日：缺省用下单时间；坏/缺失时间按当前时间，与云函数 chinaDateString 的 ts || Date.now() 一致
function chinaOrderDate(order: any): string {
  const raw = Number(order && order.createdAt)
  return chinaDateKey(isFinite(raw) && raw !== 0 ? raw : Date.now())
}

function normalizeSpecialDate(value: any): string {
  const text = String(value || '').trim()
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) {
    return ''
  }
  const parts = text.split('-').map(Number)
  const date = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]))
  if (
    date.getUTCFullYear() !== parts[0] ||
    date.getUTCMonth() !== parts[1] - 1 ||
    date.getUTCDate() !== parts[2] ||
    parts[0] < 1900 ||
    parts[0] > 2100
  ) {
    return ''
  }
  return text
}

function annualOccurrence(
  dateKey: string,
  todayKey: string
): { days: number; date: string } {
  const todayParts = todayKey.split('-').map(Number)
  const dateParts = dateKey.split('-').map(Number)
  const todayUtc = Date.UTC(
    todayParts[0],
    todayParts[1] - 1,
    todayParts[2]
  )
  const occurrence = (year: number) => {
    const month = dateParts[1]
    const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate()
    return Date.UTC(year, month - 1, Math.min(dateParts[2], lastDay))
  }
  let year = todayParts[0]
  let next = occurrence(year)
  if (next < todayUtc) {
    year += 1
    next = occurrence(year)
  }
  const date = new Date(next)
  const month = String(date.getUTCMonth() + 1).padStart(2, '0')
  const day = String(date.getUTCDate()).padStart(2, '0')
  return {
    days: Math.round((next - todayUtc) / (24 * 60 * 60 * 1000)),
    date: `${month}-${day}`
  }
}

function collectDemoSpecialDays(windowDays: number): SpecialDays {
  const profile = loadProfile()
  const today = chinaDateKey(Date.now())
  const days: SpecialDays['days'] = []
  ;[
    ['birthday', 'birthday'],
    ['anniversary', 'anniversary']
  ].forEach(([key, kind]) => {
    const dateKey = normalizeSpecialDate((profile as any)[key])
    if (!dateKey) {
      return
    }
    const remain = annualOccurrence(dateKey, today)
    if (remain.days >= 0 && remain.days < windowDays) {
      days.push({
        kind: kind as SpecialDays['days'][number]['kind'],
        date: remain.date,
        days: remain.days
      })
    }
  })
  days.sort(
    (a, b) =>
      a.days - b.days ||
      (a.kind === b.kind ? 0 : a.kind === 'birthday' ? -1 : 1)
  )
  return {
    today,
    windowDays,
    total: days.length,
    days: days.slice(0, 10)
  }
}

export async function getSpecialDays(): Promise<SpecialDays> {
  await delay(60)
  return collectDemoSpecialDays(30)
}

export async function getMySpecialDays(
  windowDays?: number
): Promise<SpecialDays> {
  await delay(60)
  // 与云函数同口径：非法/0 回落 4，负数夹到 1，上限 30
  const days = Math.min(
    30,
    Math.max(1, Math.round(Number(windowDays) || 4))
  )
  return collectDemoSpecialDays(days)
}

export async function getWeekMenus(): Promise<WeekMenus> {
  await delay(60)
  const menus = loadMenus()
  const meals: MealId[] = ['breakfast', 'lunch', 'dinner']
  const now = Date.now()
  const dates: string[] = []
  for (let i = 0; i < 7; i++) {
    dates.push(chinaDateKey(now + i * 24 * 60 * 60 * 1000))
  }
  return JSON.parse(
    JSON.stringify({
      startDate: dates[0],
      endDate: dates[dates.length - 1],
      days: dates.map(date => ({
        date,
        weekday: new Date(
          Date.parse(date + 'T00:00:00+08:00') + 8 * 60 * 60 * 1000
        ).getUTCDay(),
        menus: meals.map(meal => {
          const menu = menus[`${date}_${meal}`]
          if (!menu) {
            return { exists: false, date, meal, dishIds: [], open: true }
          }
          return {
            exists: true,
            date,
            meal,
            dishIds: Array.isArray(menu.dishIds)
              ? menu.dishIds.filter(id => typeof id === 'string')
              : [],
            open: menu.open !== false
          }
        })
      }))
    })
  )
}

export async function saveMenu(payload: {
  date: string
  meal: MealId
  dishIds: string[]
  open: boolean
}): Promise<DailyMenu> {
  await delay(80)
  const date = normalizeDemoMenuDate(payload.date)
  if (
    (['breakfast', 'lunch', 'dinner'] as MealId[]).indexOf(payload.meal) === -1
  ) {
    throw new Error('请选择餐次')
  }
  const dishIds: string[] = []
  ;(Array.isArray(payload.dishIds) ? payload.dishIds : []).forEach(id => {
    if (typeof id === 'string' && id && dishIds.indexOf(id) === -1) {
      dishIds.push(id)
    }
  })
  const menus = loadMenus()
  const data: DailyMenu = {
    exists: true,
    date,
    meal: payload.meal,
    dishIds: dishIds.slice(0, 50),
    open: payload.open !== false
  }
  menus[`${date}_${payload.meal}`] = data
  saveMenus()
  return JSON.parse(JSON.stringify(data))
}
