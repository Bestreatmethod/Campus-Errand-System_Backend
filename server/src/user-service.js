/**
 * 用户域（阶段 ③）：地址簿 CRUD + 订单评价。
 *
 * 口径（与 docs/B路线-功能补强方案.md §5.3 一致）：
 *   - 地址按 userId 隔离（首期固定 demo-user）；默认地址全账户唯一。
 *   - 评价仅 COMPLETED 订单可提交，一单一评，重复提交返回 409。
 *   - 评价不改动订单状态与金额快照，只追加 evaluations 记录。
 *
 * 沿用 httpError(status,msg) 与 readDB/writeDB，不引入新依赖。
 */
import { readDB, writeDB, nextAddressId, nextEvaluationId } from './store.js'
import { httpError } from './order-service.js'
import { ORDER_STATUS } from '../../shared/domain/order-status.js'

const now = () => new Date().toISOString()
const clean = v => String(v ?? '').trim()

function requireUser (userId) {
  if (!userId) throw httpError(400, '缺少 userId')
  return userId
}

// ==================== 地址簿 ====================

export function listAddresses (userId) {
  const uid = requireUser(userId)
  return readDB().addresses
    .filter(a => a.userId === uid)
    .sort((a, b) => (b.isDefault ? 1 : 0) - (a.isDefault ? 1 : 0) || String(b.createdAt).localeCompare(String(a.createdAt)))
}

export function getAddress (id, userId) {
  const uid = requireUser(userId)
  const a = readDB().addresses.find(x => x.id === id && x.userId === uid)
  if (!a) throw httpError(404, '地址不存在')
  return a
}

/** 新增地址；isDefault=true 时清掉本账户其它默认标记 */
export function createAddress (userId, body = {}) {
  const uid = requireUser(userId)
  const contact = clean(body.contact)
  const phone = clean(body.phone)
  const address = clean(body.address)
  if (!contact || !phone || !address) throw httpError(400, '联系人、手机号、地址不能为空')
  if (!/^1\d{10}$/.test(phone)) throw httpError(400, '手机号格式不正确')

  const db = readDB()
  const isDefault = !!body.isDefault || db.addresses.filter(a => a.userId === uid).length === 0
  if (isDefault) {
    for (const a of db.addresses) {
      if (a.userId === uid && a.isDefault) { a.isDefault = false; a.updatedAt = now() }
    }
  }
  const item = {
    id: nextAddressId(db),
    userId: uid,
    label: clean(body.label) || '其他',
    contact,
    phone,
    address,
    detail: clean(body.detail),
    isDefault,
    createdAt: now(),
    updatedAt: now()
  }
  db.addresses.unshift(item)
  writeDB(db)
  return item
}

/** 编辑地址；若设为默认则清掉本账户其它默认标记 */
export function updateAddress (id, userId, body = {}) {
  const uid = requireUser(userId)
  const db = readDB()
  const idx = db.addresses.findIndex(x => x.id === id && x.userId === uid)
  if (idx < 0) throw httpError(404, '地址不存在')
  const cur = db.addresses[idx]

  const contact = body.contact !== undefined ? clean(body.contact) : cur.contact
  const phone = body.phone !== undefined ? clean(body.phone) : cur.phone
  const address = body.address !== undefined ? clean(body.address) : cur.address
  if (!contact || !phone || !address) throw httpError(400, '联系人、手机号、地址不能为空')
  if (!/^1\d{10}$/.test(phone)) throw httpError(400, '手机号格式不正确')

  const isDefault = body.isDefault !== undefined ? !!body.isDefault : cur.isDefault
  if (isDefault) {
    for (const a of db.addresses) {
      if (a.id !== id && a.userId === uid && a.isDefault) { a.isDefault = false; a.updatedAt = now() }
    }
  }
  const updated = {
    ...cur,
    label: body.label !== undefined ? clean(body.label) || '其他' : cur.label,
    contact, phone, address,
    detail: body.detail !== undefined ? clean(body.detail) : cur.detail,
    isDefault,
    updatedAt: now()
  }
  db.addresses[idx] = updated
  writeDB(db)
  return updated
}

/** 删除地址；若删的是默认地址，自动把本账户剩余最新一条设为默认 */
export function deleteAddress (id, userId) {
  const uid = requireUser(userId)
  const db = readDB()
  const idx = db.addresses.findIndex(x => x.id === id && x.userId === uid)
  if (idx < 0) throw httpError(404, '地址不存在')
  const wasDefault = db.addresses[idx].isDefault
  db.addresses.splice(idx, 1)
  if (wasDefault) {
    const rest = db.addresses.filter(a => a.userId === uid)
      .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
    if (rest.length) { rest[0].isDefault = true; rest[0].updatedAt = now() }
  }
  writeDB(db)
  return { deleted: true, id }
}

// ==================== 订单评价 ====================

export function getEvaluation (orderNo) {
  if (!orderNo) throw httpError(400, '缺少订单号')
  return readDB().evaluations.find(e => e.orderNo === orderNo) || null
}

/** 提交评价：仅 COMPLETED 可评，一单一评 */
export function submitEvaluation (orderNo, body = {}) {
  if (!orderNo) throw httpError(400, '缺少订单号')
  const db = readDB()
  const order = db.orders.find(o => o.orderNo === orderNo)
  if (!order) throw httpError(404, '订单不存在')
  if (order.status !== ORDER_STATUS.COMPLETED) throw httpError(400, '仅已完成的订单可评价')

  if (db.evaluations.some(e => e.orderNo === orderNo)) {
    throw httpError(409, '该订单已评价，不可重复提交')
  }
  const rating = Number(body.rating)
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) throw httpError(400, '评分须为 1–5 的整数')

  const item = {
    id: nextEvaluationId(db),
    orderNo,
    userId: order.userId || 'demo-user',
    riderId: order.riderId || null,
    rating,
    content: clean(body.content),
    tags: Array.isArray(body.tags) ? body.tags.slice(0, 5) : [],
    createdAt: now()
  }
  db.evaluations.unshift(item)
  writeDB(db)
  return item
}

/** 我的评价列表（按提交时间倒序） */
export function listMyEvaluations (userId) {
  const uid = requireUser(userId)
  return readDB().evaluations
    .filter(e => e.userId === uid)
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
}

/** 骑手收到的评价列表（按 riderId 过滤，按提交时间倒序） */
export function listRiderEvaluations (riderId) {
  if (!riderId) throw httpError(400, '缺少 riderId')
  return readDB().evaluations
    .filter(e => e.riderId === riderId)
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
}
