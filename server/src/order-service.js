/**
 * 订单业务层（权威数据源）
 * 复用 shared/domain 的状态机 / 计价 / 分账，保证用户端、骑手端、服务端口径一致。
 *
 * 规则：金额快照只在下单时生成一次；每次状态迁移写 statusLogs；
 *      抢单用状态条件兜底（等价 DB 条件更新 affectedRows=0）；
 *      退款用负数冲账；改派新增 riderTasks，不改状态与历史快照。
 */
import { ORDER_STATUS, assertTransition, buildStatusLog } from '../../shared/domain/order-status.js'
import { quote, calcDistanceKm, buildSplitLedger, buildRefundLedger } from '../../shared/domain/pricing.js'
import { pay } from '../../shared/domain/payment.js'
import { readDB, writeDB, emptyDB } from './store.js'

export function httpError (status, message) {
  const e = new Error(message)
  e.status = status
  return e
}

/**
 * 服务端权威距离：两点坐标齐全时用球面距离重算（不盲信客户端传值，防篡改）；
 * 无坐标则退回客户端手填值。与前端 create.vue 用同一 calcDistanceKm，口径一致。
 */
export function resolveDistanceKm (form = {}) {
  const auto = calcDistanceKm(
    { lng: form.pickupLng, lat: form.pickupLat },
    { lng: form.deliveryLng, lat: form.deliveryLat }
  )
  return auto != null && auto > 0 ? auto : (Number(form.distanceKm) || 0)
}

const pad = n => String(n).padStart(2, '0')
function genOrderNo (db) {
  db.seq = (db.seq || 0) + 1
  const d = new Date()
  return `E${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}${String(db.seq).padStart(4, '0')}`
}

/** 计价预览：服务端重新计算，不信任客户端传来的金额 */
export function quotePreview (input = {}) {
  const q = quote({
    distanceKm: resolveDistanceKm(input),
    weightKg: input.weightKg,
    tipYuan: input.tipYuan,
    couponYuan: input.couponYuan,
    createdAt: new Date()
  })
  const { _cents, ...rest } = q
  return rest
}

export async function createOrder (form = {}) {
  if (!form.pickupAddress || !form.deliveryAddress) {
    throw httpError(400, '请填写取件与送达地址')
  }
  // 服务端重新计价，金额快照以服务端为准（含坐标重算距离）
  const distanceKm = resolveDistanceKm(form)
  const q = quote({
    distanceKm,
    weightKg: form.weightKg,
    tipYuan: form.tipYuan,
    couponYuan: form.couponYuan,
    createdAt: new Date()
  })

  const db = readDB()
  const orderNo = genOrderNo(db)
  const payment = await pay({ orderNo, payAmount: q.payAmount })
  if (!payment.success) throw httpError(400, '支付失败，订单未创建')

  const t = assertTransition(null, ORDER_STATUS.PENDING, 'CREATE')
  const { _cents, ...snapshot } = q
  const order = {
    orderNo,
    userId: form.userId || 'demo-user',
    riderId: null,
    taskType: form.taskType || 'send',
    status: ORDER_STATUS.PENDING,
    pickup: { address: form.pickupAddress, lng: form.pickupLng ?? null, lat: form.pickupLat ?? null },
    delivery: { address: form.deliveryAddress, lng: form.deliveryLng ?? null, lat: form.deliveryLat ?? null },
    distanceKm,
    goodsType: form.goodsType || '文件',
    weightKg: Number(form.weightKg) || 0,
    remark: form.remark || '',
    snapshot,
    splitRuleSnapshot: q.splitRule,
    splitLedger: buildSplitLedger(q, { orderNo }).map((l, i) => ({ ...l, id: i + 1 })),
    statusLogs: [buildStatusLog(orderNo, t, form.userId || 'demo-user')],
    riderTasks: [],
    payment,
    paidAt: payment.paidAt,
    createdAt: new Date().toISOString(),
    acceptedAt: null,
    pickedAt: null,
    deliveredAt: null,
    completedAt: null,
    cancelledAt: null
  }

  db.orders.unshift(order)
  writeDB(db)
  return order
}

export function listOrders (query = {}) {
  let list = readDB().orders
  if (query.status) list = list.filter(o => o.status === query.status)
  if (query.userId) list = list.filter(o => o.userId === query.userId)
  if (query.riderId) list = list.filter(o => o.riderId === query.riderId)
  return list
}

export function getOrder (orderNo) {
  const o = readDB().orders.find(x => x.orderNo === orderNo)
  if (!o) throw httpError(404, '订单不存在')
  return o
}

/** 抢单大厅：真实可用的接单渠道，只展示 PENDING */
export function riderPool () {
  return readDB().orders.filter(o => o.status === ORDER_STATUS.PENDING)
}

export function riderTasks (riderId) {
  if (!riderId) return []
  return readDB().orders.filter(o => o.riderId === riderId)
}

/** 统一状态迁移入口 */
export function transition (orderNo, ctx = {}) {
  const { to, action, operatorId = null, riderId = null, remark = null } = ctx
  if (!to || !action) throw httpError(400, '缺少 to / action')

  const db = readDB()
  const idx = db.orders.findIndex(o => o.orderNo === orderNo)
  if (idx < 0) throw httpError(404, '订单不存在')
  const order = db.orders[idx]

  let t
  try {
    t = assertTransition(order.status, to, action)
  } catch (e) {
    throw httpError(400, e.message)
  }

  order.statusLogs.push(buildStatusLog(orderNo, t, operatorId, remark))
  order.status = t.to
  const now = new Date().toISOString()

  switch (t.amountAction) {
    case 'BIND_RIDER': {
      // 等价 UPDATE ... WHERE status='PENDING'；已被接走则返回「手慢了」
      if (order.riderId) throw httpError(409, '手慢了，订单已被接走')
      order.riderId = riderId || 'demo-rider'
      order.acceptedAt = now
      order.riderTasks.push({
        riderId: order.riderId,
        assignType: action === 'ADMIN_ASSIGN' ? 'ADMIN' : 'GRAB',
        status: 'ACTIVE', assignedAt: now
      })
      order.splitLedger = order.splitLedger.map(l => l.partyType === 'RIDER' && l.direction === 1
        ? { ...l, partyId: order.riderId } : l)
      break
    }
    case 'REVERSE_AND_REBIND': {
      const oldRider = order.riderId
      order.riderTasks = order.riderTasks.map(r => r.status === 'ACTIVE'
        ? { ...r, status: 'REASSIGNED', releasedAt: now } : r)
      order.riderTasks.push({
        riderId: riderId || 'demo-rider-2', assignType: 'ADMIN', status: 'ACTIVE',
        reason: `由 ${oldRider} 改派`, assignedAt: now
      })
      order.riderId = riderId || 'demo-rider-2'
      break
    }
    case 'REFUND_FULL':
    case 'REFUND_PARTIAL': {
      // 首期取消统一全额退款；部分退款规则确定后传入 refundAmount 即可
      const refundAmount = order.snapshot.payAmount
      const refunds = buildRefundLedger(order.splitLedger.filter(l => l.direction === 1), { full: true })
      order.splitLedger = order.splitLedger.concat(refunds.map((l, i) => ({ ...l, id: order.splitLedger.length + i + 1 })))
      order.cancelledAt = now
      order.refund = {
        amount: refundAmount, at: now, type: t.amountAction,
        note: '首期统一全额退款；部分退款规则待产品确认'
      }
      break
    }
    case 'MARK_SETTLABLE':
      order.splitLedger = order.splitLedger.map(l => l.direction === 1
        ? { ...l, settlementStatus: 'SETTLABLE' } : l)
      order.completedAt = now
      break
    default:
      break
  }

  if (t.to === ORDER_STATUS.PICKED) order.pickedAt = now
  if (t.to === ORDER_STATUS.DELIVERED) order.deliveredAt = now

  db.orders[idx] = order
  writeDB(db)
  return order
}

export function grab (orderNo, riderId) {
  // 等价 DB 条件更新 affectedRows=0：已被接走时明确返回 409「手慢了」，
  // 而不是让状态机给出含糊的「非法流转」。
  const o = getOrder(orderNo)
  if (o.riderId || o.status !== ORDER_STATUS.PENDING) {
    throw httpError(409, '手慢了，订单已被接走')
  }
  return transition(orderNo, {
    to: ORDER_STATUS.ACCEPTED, action: 'GRAB',
    riderId, operatorId: riderId
  })
}

/** 后台手动派单 / 改派：PENDING 用 ADMIN_ASSIGN，ACCEPTED 用 REASSIGN */
export function adminAssign (orderNo, riderId) {
  const o = getOrder(orderNo)
  if (o.status === ORDER_STATUS.PENDING) {
    return transition(orderNo, {
      to: ORDER_STATUS.ACCEPTED, action: 'ADMIN_ASSIGN',
      riderId, operatorId: 'admin'
    })
  }
  if (o.status === ORDER_STATUS.ACCEPTED) {
    return transition(orderNo, {
      to: ORDER_STATUS.ACCEPTED, action: 'REASSIGN',
      riderId, operatorId: 'admin', remark: '后台改派'
    })
  }
  throw httpError(400, `当前状态 ${o.status} 不可派单`)
}

export function cancelOrder (orderNo, ctx = {}) {
  const o = getOrder(orderNo)
  const action = o.status === ORDER_STATUS.PENDING ? 'USER_CANCEL' : 'USER_CANCEL_ACCEPTED'
  return transition(orderNo, {
    to: ORDER_STATUS.CANCELLED, action,
    operatorId: ctx.operatorId || null,
    remark: ctx.remark || null
  })
}

export function confirmOrder (orderNo, ctx = {}) {
  return transition(orderNo, {
    to: ORDER_STATUS.COMPLETED, action: 'CONFIRM',
    operatorId: ctx.operatorId || null
  })
}

export function resetAll () {
  // 用完整 v2 空库结构，避免清空后 db.json 丢掉 withdrawals 等集合字段
  writeDB(emptyDB())
  return { cleared: true }
}
