import * as demo from './demo'
import { USE_CLOUD } from '../config'
import { dishEmoji } from '../utils/dish-emoji'
import { DISH_ART } from '../utils/dish-art-map'
import { dateInputString } from '../utils/format'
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

// 所有云调用统一走 cloudfunctions/api，按 action 路由。
async function callApi<T>(action: string, payload?: any): Promise<T> {
  if (!wx.cloud) {
    throw new Error('当前基础库不支持云开发')
  }
  const res: any = await wx.cloud.callFunction({
    name: 'api',
    data: { action, payload: payload || {} }
  })
  const result = res && res.result
  if (!result || typeof result !== 'object' || result.ok === undefined) {
    throw new Error('云函数调用失败')
  }
  if (result.ok !== true) {
    const raw = result.error
    const message = String((raw && raw.message) || raw || '云函数调用失败')
    // 把云端额度错误翻译成人话
    if (
      /EXCEED_REQUEST_LIMIT|OutOfReadRequestQuota|exceed request limit/i.test(
        message
      )
    ) {
      throw new Error('今天的云端读取额度用完了，0 点后恢复')
    }
    throw new Error(message)
  }
  return result.data as T
}

// 分类几乎不变，缓存 5 分钟，减少首页每次进入的数据库读取
let categoriesCache: { at: number; data: Category[] } | null = null
let businessCache: { at: number; data: Business } | null = null
let menuCache: Record<string, { at: number; data: DailyMenu }> = {}
let kitchenStatusCache: { at: number; data: KitchenStatus } | null = null
let lastOrderCache: { at: number; data: Order | null } | null = null
let activeOrderCache: { at: number; data: Order | null } | null = null
let activeOrderCacheVersion = 0

function invalidateActiveOrderCache() {
  activeOrderCache = null
  activeOrderCacheVersion += 1
}

function invalidateOrderCaches() {
  lastOrderCache = null
  invalidateActiveOrderCache()
}
let expiringCouponsCache: { at: number; count: number } | null = null
let pendingReviewCache: { at: number; count: number } | null = null
let myStatsCache: { at: number; data: MyStats } | null = null
let dishStatsCache: Record<string, { at: number; data: DishStats }> = {}
let specialDaysCache: { at: number; data: SpecialDays } | null = null
let mySpecialDaysCache: { at: number; data: SpecialDays } | null = null
let mySpecialDaysWindowCache: Record<
  string,
  { at: number; data: SpecialDays }
> = {}
let myProfileCache: { at: number; data: UserProfile } | null = null
const BUSINESS_CACHE_TTL = 60 * 1000
const MENU_CACHE_TTL = 60 * 1000
const KITCHEN_STATUS_TTL = 30 * 1000
const LAST_ORDER_CACHE_TTL = 2 * 60 * 1000
const ACTIVE_ORDER_CACHE_TTL = 30 * 1000
const EXPIRING_COUPONS_TTL = 2 * 60 * 1000
const PENDING_REVIEW_TTL = 2 * 60 * 1000
const MY_STATS_TTL = 5 * 60 * 1000
const DISH_STATS_TTL = 2 * 60 * 1000
const SPECIAL_DAYS_TTL = 5 * 60 * 1000
const PROFILE_TTL = 5 * 60 * 1000

function cloneData<T>(value: T): T {
  return JSON.parse(JSON.stringify(value))
}

function chinaTodayKey(): string {
  return new Date(Date.now() + 8 * 60 * 60 * 1000)
    .toISOString()
    .slice(0, 10)
}

function invalidateMenuCache() {
  menuCache = {}
}

// 初始化/重置数据后把所有内存与本地缓存清干净，避免刚写入的种子数据被旧缓存挡住
function resetAllCaches() {
  categoriesCache = null
  businessCache = null
  menuCache = {}
  kitchenStatusCache = null
  invalidateOrderCaches()
  expiringCouponsCache = null
  pendingReviewCache = null
  myStatsCache = null
  dishStatsCache = {}
  specialDaysCache = null
  mySpecialDaysCache = null
  mySpecialDaysWindowCache = {}
  myProfileCache = null
  invalidateDishCache()
}

export async function getCategories(): Promise<Category[]> {
  if (USE_CLOUD) {
    if (
      categoriesCache &&
      Date.now() - categoriesCache.at < 5 * 60 * 1000
    ) {
      return categoriesCache.data.map(item => ({ ...item }))
    }
    const data = await callApi<Category[]>('getCategories')
    categoriesCache = { at: Date.now(), data }
    return data.map(item => ({ ...item }))
  }
  return demo.getCategories()
}

export async function saveCategory(payload: {
  id?: string
  name: string
  color: string
}): Promise<Category> {
  if (USE_CLOUD) {
    const result = await callApi<Category>('saveCategory', payload)
    categoriesCache = null
    return result
  }
  return demo.saveCategory(payload)
}

export async function deleteCategory(id: string): Promise<{ id: string }> {
  if (USE_CLOUD) {
    const result = await callApi<{ id: string }>('deleteCategory', { id })
    categoriesCache = null
    return result
  }
  return demo.deleteCategory(id)
}

export async function moveCategory(
  id: string,
  direction: 'up' | 'down'
): Promise<{ moved: boolean }> {
  if (USE_CLOUD) {
    const result = await callApi<{ moved: boolean }>('moveCategory', {
      id,
      direction
    })
    categoriesCache = null
    return result
  }
  return demo.moveCategory(id, direction)
}

// 给菜品补一个卡通插画和 emoji，用作没有上传图片时的占位
function decorateDish(dish: Dish): Dish {
  if (dish) {
    return Object.assign({}, dish, {
      emoji: dishEmoji(dish.name, dish.categoryId),
      cartoon: DISH_ART[dish.name] || ''
    })
  }
  return dish
}

const DISH_CACHE_KEY = 'kfl_dishes_cache_v1'
const DISH_CACHE_TTL = 60 * 1000

function readDishCache(): { data: Dish[]; at: number } {
  try {
    const raw = wx.getStorageSync(DISH_CACHE_KEY)
    if (raw) {
      const parsed = JSON.parse(raw)
      if (parsed && Array.isArray(parsed.data) && parsed.data.length) {
        return { data: parsed.data, at: Number(parsed.at || 0) }
      }
    }
  } catch (e) {
    // 缓存损坏时忽略
  }
  return { data: [], at: 0 }
}

function writeDishCache(dishes: Dish[]) {
  try {
    wx.setStorageSync(
      DISH_CACHE_KEY,
      JSON.stringify({ at: Date.now(), data: dishes })
    )
  } catch (e) {
    // 存储失败不影响使用
  }
}

function invalidateDishCache() {
  try {
    wx.removeStorageSync(DISH_CACHE_KEY)
  } catch (e) {
    // 忽略
  }
}

export async function getDishes(): Promise<Dish[]> {
  if (USE_CLOUD) {
    const cached = readDishCache()
    if (cached.data.length && Date.now() - cached.at < DISH_CACHE_TTL) {
      return cached.data
    }
    try {
      const data = await callApi<Dish[]>('getDishes')
      const decorated = (data || []).map(decorateDish)
      writeDishCache(decorated)
      return decorated
    } catch (e) {
      // 云端读取失败（例如额度用尽）时，退回上次成功的菜单缓存
      if (cached.data.length) {
        return cached.data
      }
      throw e
    }
  }
  const data = await demo.getDishes()
  return data.map(decorateDish)
}

export async function getDish(id: string): Promise<Dish | null> {
  if (USE_CLOUD) {
    try {
      const data = await callApi<Dish | null>('getDish', { id })
      return data ? decorateDish(data) : null
    } catch (e) {
      const cached = readDishCache().data.find(item => item.id === id)
      if (cached) {
        return cached
      }
      throw e
    }
  }
  const dish = await demo.getDish(id)
  return dish ? decorateDish(dish) : null
}

export async function toggleDishStatus(id: string): Promise<Dish | null> {
  if (USE_CLOUD) {
    const result = await callApi<Dish | null>('toggleDishStatus', { id })
    invalidateDishCache()
    return result
  }
  return demo.toggleDishStatus(id)
}

export async function batchUpdateDishCategory(
  ids: string[],
  categoryId: string
): Promise<{ categoryId: string; updated: number }> {
  if (USE_CLOUD) {
    const result = await callApi<{ categoryId: string; updated: number }>(
      'batchUpdateDishCategory',
      { ids, categoryId }
    )
    invalidateDishCache()
    return result
  }
  return demo.batchUpdateDishCategory(ids, categoryId)
}

export async function saveDish(payload: DishInput): Promise<Dish> {
  if (USE_CLOUD) {
    const result = await callApi<Dish>('saveDish', payload)
    invalidateDishCache()
    return result
  }
  return demo.saveDish(payload)
}

export async function moveDish(
  id: string,
  direction: 'up' | 'down'
): Promise<{ moved: boolean }> {
  if (USE_CLOUD) {
    const result = await callApi<{ moved: boolean }>('moveDish', {
      id,
      direction
    })
    invalidateDishCache()
    return result
  }
  return demo.moveDish(id, direction)
}

export async function deleteDish(id: string): Promise<{ id: string }> {
  if (USE_CLOUD) {
    const result = await callApi<{ id: string }>('deleteDish', { id })
    invalidateDishCache()
    return result
  }
  return demo.deleteDish(id)
}

export async function getOrders(): Promise<Order[]> {
  if (USE_CLOUD) {
    return callApi<Order[]>('getOrders')
  }
  return demo.getOrders()
}

export async function getOrdersPage(
  before?: number,
  limit = 20,
  beforeId?: string
): Promise<{
  orders: Order[]
  hasMore: boolean
  nextBefore: number
  nextBeforeId?: string
}> {
  if (USE_CLOUD) {
    return callApi<{
      orders: Order[]
      hasMore: boolean
      nextBefore: number
      nextBeforeId?: string
    }>('getOrdersPage', { before, limit, beforeId })
  }
  return demo.getOrdersPage(before, limit, beforeId)
}

export async function getLastOrder(): Promise<Order | null> {
  if (USE_CLOUD) {
    if (
      lastOrderCache &&
      Date.now() - lastOrderCache.at < LAST_ORDER_CACHE_TTL
    ) {
      return cloneData(lastOrderCache.data)
    }
    const data = await callApi<Order | null>('getLastOrder')
    lastOrderCache = { at: Date.now(), data }
    return cloneData(data)
  }
  return demo.getLastOrder()
}

export async function getMyActiveOrder(): Promise<Order | null> {
  if (USE_CLOUD) {
    if (
      activeOrderCache &&
      Date.now() - activeOrderCache.at < ACTIVE_ORDER_CACHE_TTL
    ) {
      return cloneData(activeOrderCache.data)
    }
    const version = activeOrderCacheVersion
    const data = await callApi<Order | null>('getMyActiveOrder')
    if (version === activeOrderCacheVersion) {
      activeOrderCache = { at: Date.now(), data }
    }
    return cloneData(data)
  }
  return demo.getMyActiveOrder()
}

export async function getMyPendingReviewCount(): Promise<{ count: number }> {
  if (USE_CLOUD) {
    if (
      pendingReviewCache &&
      Date.now() - pendingReviewCache.at < PENDING_REVIEW_TTL
    ) {
      return { count: pendingReviewCache.count }
    }
    const data = await callApi<{ count: number }>('getMyPendingReviewCount')
    pendingReviewCache = { at: Date.now(), count: Number(data.count || 0) }
    return { count: pendingReviewCache.count }
  }
  return demo.getMyPendingReviewCount()
}

export async function getActiveOrders(): Promise<Order[]> {
  if (USE_CLOUD) {
    return callApi<Order[]>('getActiveOrders')
  }
  return demo.getActiveOrders()
}

export async function acceptPendingOrders(): Promise<{
  done: number
  total: number
}> {
  const result = USE_CLOUD
    ? await callApi<{ done: number; total: number }>('acceptPendingOrders')
    : await demo.acceptPendingOrders()
  invalidateOrderCaches()
  kitchenStatusCache = null
  return result
}

export async function getAllOrders(): Promise<Order[]> {
  if (USE_CLOUD) {
    return callApi<Order[]>('getAllOrders')
  }
  return demo.getAllOrders()
}

// 月报订单导出：按日期区间（YYYY-MM-DD，北京时间自然日）分页取全部订单
export async function getOrdersInRange(
  startDate: string,
  endDate: string
): Promise<Order[]> {
  if (USE_CLOUD) {
    try {
      return await callApi<Order[]>('getOrdersInRange', {
        startDate,
        endDate
      })
    } catch (e: any) {
      // 云端尚未部署新动作时退回 getAllOrders（最多最近 100 单），导出不至于直接报错
      if (String((e && e.message) || '').indexOf('未知操作') > -1) {
        const all = await getAllOrders()
        return all.filter(order => {
          const ts = Number(order.createdAt)
          if (!isFinite(ts) || ts <= 0) {
            return false
          }
          const key = dateInputString(new Date(ts))
          return key >= startDate && key <= endDate
        })
      }
      throw e
    }
  }
  return demo.getOrdersInRange(startDate, endDate)
}

export async function exportData(): Promise<BackupData> {
  if (USE_CLOUD) {
    return callApi<BackupData>('exportData')
  }
  return demo.exportData()
}

export async function getOrder(id: string): Promise<Order | null> {
  if (USE_CLOUD) {
    // 打开订单会清未读；先失效，避免在途的首页请求把旧未读写回缓存
    invalidateActiveOrderCache()
    const order = await callApi<Order | null>('getOrder', { id })
    if (order && order.viewerRole === 'customer') {
      invalidateActiveOrderCache()
    }
    return order
  }
  return demo.getOrder(id)
}

export async function createOrder(payload: CreateOrderPayload): Promise<Order> {
  const order = USE_CLOUD
    ? await callApi<Order>('createOrder', payload)
    : await demo.createOrder(payload)
  invalidateOrderCaches()
  invalidateDishCache()
  myStatsCache = null
  dishStatsCache = {}
  kitchenStatusCache = null
  return order
}

export async function cancelOrder(
  id: string,
  reason?: string
): Promise<Order | null> {
  const order = USE_CLOUD
    ? await callApi<Order | null>('cancelOrder', { id, reason })
    : await demo.cancelOrder(id, reason)
  invalidateOrderCaches()
  invalidateDishCache()
  myStatsCache = null
  dishStatsCache = {}
  kitchenStatusCache = null
  return order
}

export async function updateOrderNote(
  id: string,
  note: string
): Promise<Order | null> {
  const order = USE_CLOUD
    ? await callApi<Order | null>('updateOrderNote', { id, note })
    : await demo.updateOrderNote(id, note)
  invalidateOrderCaches()
  return order
}

export async function sendOrderMessage(
  id: string,
  content: string
): Promise<OrderMessage> {
  if (USE_CLOUD) {
    const res = await callApi<{ message: OrderMessage }>('sendOrderMessage', {
      id,
      content
    })
    invalidateActiveOrderCache()
    return res.message
  }
  return demo.sendOrderMessage(id, content)
}

export async function updateOrderSlot(
  id: string,
  meal: MealId,
  scheduledDate: string
): Promise<Order | null> {
  const order = USE_CLOUD
    ? await callApi<Order | null>('updateOrderSlot', {
        id,
        meal,
        scheduledDate
      })
    : await demo.updateOrderSlot(id, meal, scheduledDate)
  invalidateOrderCaches()
  // 改餐次/日期会改变「按用餐日期归周/归月」的统计与今天的排队数
  myStatsCache = null
  kitchenStatusCache = null
  return order
}

export async function urgeOrder(id: string): Promise<Order | null> {
  const order = USE_CLOUD
    ? await callApi<Order | null>('urgeOrder', { id })
    : await demo.urgeOrder(id)
  invalidateOrderCaches()
  return order
}

export async function rateOrder(
  id: string,
  rating: number,
  feedback: string,
  tags: string[] = [],
  images: string[] = []
): Promise<Order | null> {
  const order = USE_CLOUD
    ? await callApi<Order | null>('rateOrder', {
        id,
        rating,
        feedback,
        tags,
        images
      })
    : await demo.rateOrder(id, rating, feedback, tags, images)
  pendingReviewCache = null
  dishStatsCache = {}
  invalidateOrderCaches()
  return order
}

export async function replyRating(
  id: string,
  reply: string,
  ratedAt?: number
): Promise<Order | null> {
  const order = USE_CLOUD
    ? await callApi<Order | null>('replyRating', { id, reply, ratedAt })
    : await demo.replyRating(id, reply, ratedAt)
  invalidateOrderCaches()
  return order
}

export async function updateOrderStatus(
  id: string,
  status: OrderStatus,
  reason?: string
): Promise<Order | null> {
  const order = USE_CLOUD
    ? await callApi<Order | null>('updateOrderStatus', {
        id,
        status,
        reason
      })
    : await demo.updateOrderStatus(id, status, reason)
  invalidateOrderCaches()
  pendingReviewCache = null
  dishStatsCache = {}
  // 完成单计入本周统计；拒单（cancelled）会回补库存并影响累计/月统计
  myStatsCache = null
  kitchenStatusCache = null
  if (status === 'cancelled') {
    invalidateDishCache()
  }
  return order
}

export async function getMe(): Promise<MeInfo> {
  if (USE_CLOUD) {
    return callApi<MeInfo>('getMe')
  }
  return demo.getMe()
}

export async function initDb(): Promise<InitResult> {
  if (USE_CLOUD) {
    const result = await callApi<InitResult>('initDb')
    resetAllCaches()
    return result
  }
  return demo.initDb()
}

export async function createWish(content: string): Promise<Wish> {
  if (USE_CLOUD) {
    return callApi<Wish>('createWish', { content })
  }
  return demo.createWish(content)
}

export async function getWishes(): Promise<Wish[]> {
  if (USE_CLOUD) {
    return callApi<Wish[]>('getWishes')
  }
  return demo.getWishes()
}

export async function updateWish(payload: {
  id: string
  status?: WishStatus
  plannedDate?: string
  reply?: string
}): Promise<Wish> {
  if (USE_CLOUD) {
    return callApi<Wish>('updateWish', payload)
  }
  return demo.updateWish(payload)
}

export async function deleteWish(id: string): Promise<{ id: string }> {
  if (USE_CLOUD) {
    return callApi<{ id: string }>('deleteWish', { id })
  }
  return demo.deleteWish(id)
}

export async function getBusiness(): Promise<Business> {
  if (USE_CLOUD) {
    if (
      businessCache &&
      Date.now() - businessCache.at < BUSINESS_CACHE_TTL
    ) {
      return cloneData(businessCache.data)
    }
    const data = await callApi<Business>('getBusiness')
    businessCache = { at: Date.now(), data }
    return cloneData(data)
  }
  return demo.getBusiness()
}

export async function updateBusiness(payload: Business): Promise<Business> {
  if (USE_CLOUD) {
    const result = await callApi<Business>('updateBusiness', payload)
    businessCache = null
    invalidateMenuCache()
    return result
  }
  return demo.updateBusiness(payload)
}

export async function getMyProfile(force = false): Promise<UserProfile> {
  if (USE_CLOUD) {
    if (
      !force &&
      myProfileCache &&
      Date.now() - myProfileCache.at < PROFILE_TTL
    ) {
      return cloneData(myProfileCache.data)
    }
    const data = await callApi<UserProfile>('getMyProfile')
    myProfileCache = { at: Date.now(), data }
    return cloneData(data)
  }
  return demo.getMyProfile()
}

export async function getFavoritesCloud(): Promise<FavoritesCloudData> {
  if (USE_CLOUD) {
    return callApi<FavoritesCloudData>('getFavorites')
  }
  return demo.getFavorites()
}

export async function saveFavoritesCloud(
  payload: FavoritesCloudData
): Promise<FavoritesCloudData> {
  if (USE_CLOUD) {
    return callApi<FavoritesCloudData>('saveFavorites', payload)
  }
  return demo.saveFavorites(payload)
}

export async function getEatenCloud(): Promise<EatenCloudData> {
  if (USE_CLOUD) {
    return callApi<EatenCloudData>('getEaten')
  }
  return demo.getEaten()
}

export async function saveEatenCloud(
  payload: EatenCloudData
): Promise<EatenCloudData> {
  if (USE_CLOUD) {
    return callApi<EatenCloudData>('saveEaten', payload)
  }
  return demo.saveEaten(payload)
}

export async function saveMyProfile(
  payload: UserProfile
): Promise<UserProfile> {
  if (USE_CLOUD) {
    const result = await callApi<UserProfile>('saveMyProfile', payload)
    specialDaysCache = null
    mySpecialDaysCache = null
    mySpecialDaysWindowCache = {}
    myProfileCache = null
    return result
  }
  return demo.saveMyProfile(payload)
}

export async function getSpecialDays(force = false): Promise<SpecialDays> {
  if (USE_CLOUD) {
    const today = chinaTodayKey()
    if (
      !force &&
      specialDaysCache &&
      specialDaysCache.data.today === today &&
      Date.now() - specialDaysCache.at < SPECIAL_DAYS_TTL
    ) {
      return cloneData(specialDaysCache.data)
    }
    const data = await callApi<SpecialDays>('getSpecialDays')
    specialDaysCache = { at: Date.now(), data }
    return cloneData(data)
  }
  return demo.getSpecialDays()
}

export async function getMySpecialDays(
  force = false,
  windowDays?: number
): Promise<SpecialDays> {
  if (USE_CLOUD) {
    const today = chinaTodayKey()
    const customWindow =
      Number(windowDays) > 0
        ? Math.min(30, Math.round(Number(windowDays)))
        : 0
    if (
      !force &&
      !customWindow &&
      mySpecialDaysCache &&
      mySpecialDaysCache.data.today === today &&
      Date.now() - mySpecialDaysCache.at < SPECIAL_DAYS_TTL
    ) {
      return cloneData(mySpecialDaysCache.data)
    }
    if (customWindow) {
      const key = `${today}_${customWindow}`
      const hit = mySpecialDaysWindowCache[key]
      if (!force && hit && Date.now() - hit.at < SPECIAL_DAYS_TTL) {
        return cloneData(hit.data)
      }
      const data = await callApi<SpecialDays>('getMySpecialDays', {
        windowDays: customWindow
      })
      // 只保留当天的其它窗口缓存，避免不同窗口天数之间互相挤掉
      const kept: Record<string, { at: number; data: SpecialDays }> = {}
      Object.keys(mySpecialDaysWindowCache).forEach(existing => {
        if (existing.indexOf(today + '_') === 0) {
          kept[existing] = mySpecialDaysWindowCache[existing]
        }
      })
      kept[key] = { at: Date.now(), data }
      mySpecialDaysWindowCache = kept
      return cloneData(data)
    }
    const data = await callApi<SpecialDays>('getMySpecialDays', {})
    mySpecialDaysCache = { at: Date.now(), data }
    return cloneData(data)
  }
  return demo.getMySpecialDays(windowDays)
}

export async function getStats(): Promise<StoreStats> {
  if (USE_CLOUD) {
    return callApi<StoreStats>('getStats')
  }
  return demo.getStats()
}

export async function getKitchenReport(
  days = 30
): Promise<KitchenReport> {
  if (USE_CLOUD) {
    return callApi<KitchenReport>('getKitchenReport', { days })
  }
  return demo.getKitchenReport(days)
}

export async function getKitchenStatus(): Promise<KitchenStatus> {
  if (USE_CLOUD) {
    if (
      kitchenStatusCache &&
      Date.now() - kitchenStatusCache.at < KITCHEN_STATUS_TTL
    ) {
      return cloneData(kitchenStatusCache.data)
    }
    const data = await callApi<KitchenStatus>('getKitchenStatus')
    kitchenStatusCache = { at: Date.now(), data }
    return cloneData(data)
  }
  return demo.getKitchenStatus()
}

export async function getDishSales(name: string): Promise<DishSales> {
  if (USE_CLOUD) {
    return callApi<DishSales>('getDishSales', { name })
  }
  return demo.getDishSales(name)
}

export async function getDishStats(dishId: string): Promise<DishStats> {
  if (USE_CLOUD) {
    const cached = dishStatsCache[dishId]
    if (cached && Date.now() - cached.at < DISH_STATS_TTL) {
      return cloneData(cached.data)
    }
    const data = await callApi<DishStats>('getDishStats', { dishId })
    dishStatsCache[dishId] = { at: Date.now(), data }
    return cloneData(data)
  }
  return demo.getDishStats(dishId)
}

export async function getStockLogs(
  dishId: string,
  limit = 10
): Promise<StockLog[]> {
  if (USE_CLOUD) {
    return callApi<StockLog[]>('getStockLogs', { dishId, limit })
  }
  return demo.getStockLogs(dishId, limit)
}

export async function getMyStats(): Promise<MyStats> {
  if (USE_CLOUD) {
    if (myStatsCache && Date.now() - myStatsCache.at < MY_STATS_TTL) {
      return cloneData(myStatsCache.data)
    }
    const data = await callApi<MyStats>('getMyStats')
    myStatsCache = { at: Date.now(), data }
    return cloneData(data)
  }
  return demo.getMyStats()
}

export async function rollMenu(): Promise<any> {
  if (USE_CLOUD) {
    const result = await callApi<any>('rollMenu')
    invalidateMenuCache()
    // 滚动会把已售罄菜品恢复供应，本地菜品缓存必须一起失效
    invalidateDishCache()
    return result
  }
  return demo.rollMenu()
}

export async function createCoupon(payload: {
  title: string
  note: string
  expiresInDays?: number
}): Promise<Coupon> {
  const coupon = USE_CLOUD
    ? await callApi<Coupon>('createCoupon', payload)
    : await demo.createCoupon(payload)
  expiringCouponsCache = null
  return coupon
}

export async function getCoupons(): Promise<Coupon[]> {
  if (USE_CLOUD) {
    return callApi<Coupon[]>('getCoupons')
  }
  return demo.getCoupons()
}

export async function getMyExpiringCoupons(): Promise<{ count: number }> {
  if (USE_CLOUD) {
    if (
      expiringCouponsCache &&
      Date.now() - expiringCouponsCache.at < EXPIRING_COUPONS_TTL
    ) {
      return { count: expiringCouponsCache.count }
    }
    const data = await callApi<{ count: number }>('getMyExpiringCoupons')
    expiringCouponsCache = { at: Date.now(), count: Number(data.count || 0) }
    return { count: expiringCouponsCache.count }
  }
  return demo.getMyExpiringCoupons()
}

export async function claimCoupon(id: string): Promise<Coupon> {
  const coupon = USE_CLOUD
    ? await callApi<Coupon>('claimCoupon', { id })
    : await demo.claimCoupon(id)
  expiringCouponsCache = null
  return coupon
}

export async function useCoupon(id: string): Promise<Coupon> {
  const coupon = USE_CLOUD
    ? await callApi<Coupon>('useCoupon', { id })
    : await demo.useCoupon(id)
  expiringCouponsCache = null
  return coupon
}

export async function releaseCoupon(id: string): Promise<Coupon> {
  const coupon = USE_CLOUD
    ? await callApi<Coupon>('releaseCoupon', { id })
    : await demo.releaseCoupon(id)
  expiringCouponsCache = null
  return coupon
}

export async function deleteCoupon(id: string): Promise<{ id: string }> {
  const result = USE_CLOUD
    ? await callApi<{ id: string }>('deleteCoupon', { id })
    : await demo.deleteCoupon(id)
  expiringCouponsCache = null
  return result
}

export async function getMenuForDate(
  date: string,
  meal: MealId
): Promise<DailyMenu> {
  if (USE_CLOUD) {
    const key = date + '_' + meal
    const cached = menuCache[key]
    if (cached && Date.now() - cached.at < MENU_CACHE_TTL) {
      return cloneData(cached.data)
    }
    const data = await callApi<DailyMenu>('getMenuForDate', { date, meal })
    menuCache[key] = { at: Date.now(), data }
    return cloneData(data)
  }
  return demo.getMenuForDate(date, meal)
}

export async function getWeekMenus(): Promise<WeekMenus> {
  if (USE_CLOUD) {
    return callApi<WeekMenus>('getWeekMenus')
  }
  return demo.getWeekMenus()
}

export async function getMenuTemplates(): Promise<MenuTemplate[]> {
  if (USE_CLOUD) {
    return callApi<MenuTemplate[]>('getMenuTemplates')
  }
  return demo.getMenuTemplates()
}

export async function saveMenuTemplates(
  templates: MenuTemplate[]
): Promise<MenuTemplate[]> {
  if (USE_CLOUD) {
    return callApi<MenuTemplate[]>('saveMenuTemplates', { templates })
  }
  return demo.saveMenuTemplates(templates)
}

export async function saveMenu(payload: {
  date: string
  meal: MealId
  dishIds: string[]
  open: boolean
}): Promise<DailyMenu> {
  if (USE_CLOUD) {
    const result = await callApi<DailyMenu>('saveMenu', payload)
    invalidateMenuCache()
    return result
  }
  return demo.saveMenu(payload)
}

export async function deleteMenu(
  date: string,
  meal: MealId
): Promise<{ date: string; meal: MealId }> {
  if (USE_CLOUD) {
    const result = await callApi<{ date: string; meal: MealId }>(
      'deleteMenu',
      {
        date,
        meal
      }
    )
    invalidateMenuCache()
    return result
  }
  return demo.deleteMenu(date, meal)
}
