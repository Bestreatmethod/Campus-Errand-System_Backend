/**
 * 管理域服务（阶段 ①）：看板 / 订单 / 分账流水 / 骑手 / 提现审核 / 计价规则只读。
 *
 * 首期按用户 2026-11-24 决策：不做 RBAC 登录，操作人固定 operatorId='admin'。
 * 所有统计从 orders 与 withdrawals 实时派生，不引入第二份账本，保证与小程序端一致。
 */
import {
  DEFAULT_PRICING_RULE as P,
  DEFAULT_SPLIT_RULE as S,
  toCents,
  toYuan
} from '../../shared/domain/pricing.js'
import { ORDER_STATUS } from '../../shared/domain/order-status.js'
import { readDB } from './store.js'
import { auditWithdrawal } from './wallet-service.js'

export { auditWithdrawal }
export const ADMIN_OPERATOR = 'admin'

const money = c => Number(toYuan(c).toFixed(2))
const matchKeyword = (order, kw) => {
  if (!kw) return true
  const k = String(kw).toLowerCase()
  return [order.orderNo, order.userId, order.riderId, order.pickup?.address, order.delivery?.address]
    .some(v => String(v || '').toLowerCase().includes(k))
}
const matchDate = (createdAt, date) => !date || String(createdAt || '').startsWith(String(date))

function allLedgerRows (db) {
  const rows = []
  for (const o of (db.orders || [])) {
    for (const l of (o.splitLedger || [])) {
      rows.push({
        id: l.id ?? null,
        orderNo: o.orderNo,
        orderStatus: o.status,
        riderId: o.riderId,
        partyType: l.partyType,
        partyId: l.partyId,
        splitBasis: l.splitBasis,
        splitRate: l.splitRate,
        amount: l.amount,
        direction: l.direction,
        settlementStatus: l.settlementStatus,
        remark: l.remark || '',
        orderCreatedAt: o.createdAt,
        completedAt: o.completedAt || null
      })
    }
  }
  return rows.sort((a, b) => String(b.orderCreatedAt || '').localeCompare(String(a.orderCreatedAt || '')))
}

/** 看板：订单状态分布 + 金额汇总 + 待审提现（金额均来自既有账本，不重算） */
export function dashboard () {
  const db = readDB()
  const orders = db.orders || []
  const statusCounts = {}
  for (const s of Object.values(ORDER_STATUS)) statusCounts[s] = 0
  let totalPay = 0
  let riderIncome = 0
  let platformIncome = 0
  const today = new Date().toISOString().slice(0, 10)

  for (const o of orders) {
    statusCounts[o.status] = (statusCounts[o.status] || 0) + 1
    if (o.status !== ORDER_STATUS.CANCELLED && o.status !== ORDER_STATUS.CLOSED) {
      totalPay += toCents(o.snapshot?.payAmount)
    }
    for (const l of (o.splitLedger || [])) {
      if (l.direction !== 1) continue
      if (l.partyType === 'RIDER') riderIncome += toCents(l.amount)
      if (l.partyType === 'PLATFORM') platformIncome += toCents(l.amount)
    }
  }

  const pending = (db.withdrawals || []).filter(w => w.status === 'PENDING')
  const pendingAmount = pending.reduce((s, w) => s + toCents(w.amount), 0)

  return {
    orderTotal: orders.length,
    todayNew: orders.filter(o => String(o.createdAt || '').startsWith(today)).length,
    statusCounts,
    totalPay: money(totalPay),
    riderIncome: money(riderIncome),
    platformIncome: money(platformIncome),
    pendingWithdrawalCount: pending.length,
    pendingWithdrawalAmount: money(pendingAmount),
    riderCount: new Set(orders.map(o => o.riderId).filter(Boolean)).size,
    generatedAt: new Date().toISOString()
  }
}

/** 订单列表：状态 / 关键字 / 日期筛选 */
export function adminOrders (query = {}) {
  return readDB().orders
    .filter(o => !query.status || o.status === query.status)
    .filter(o => matchKeyword(o, query.keyword))
    .filter(o => matchDate(o.createdAt, query.date))
}

/** 分账流水摊平：按方 / 结算状态 / 关键字筛选 */
export function adminLedgers (query = {}) {
  return allLedgerRows(readDB())
    .filter(l => !query.partyType || l.partyType === query.partyType)
    .filter(l => !query.settlementStatus || l.settlementStatus === query.settlementStatus)
    .filter(l => !query.keyword || [l.orderNo, l.riderId, l.partyId]
      .some(v => String(v || '').toLowerCase().includes(String(query.keyword).toLowerCase())))
    .filter(l => matchDate(l.orderCreatedAt, query.date))
}

/** 骑手列表：从订单 riderId 去重派生，不做独立骑手档案（首期） */
export function adminRiders () {
  const db = readDB()
  const map = new Map()
  for (const o of (db.orders || [])) {
    if (!o.riderId) continue
    const r = map.get(o.riderId) || {
      riderId: o.riderId,
      orderCount: 0,
      completedCount: 0,
      income: 0,
      withdrawn: 0,
      lastOrderAt: null
    }
    r.orderCount++
    if (o.status === ORDER_STATUS.COMPLETED) r.completedCount++
    for (const l of (o.splitLedger || [])) {
      if (l.partyType === 'RIDER' && l.direction === 1 && l.settlementStatus === 'SETTLABLE') {
        r.income += toCents(l.amount)
      }
    }
    if (!r.lastOrderAt || String(o.createdAt) > String(r.lastOrderAt)) r.lastOrderAt = o.createdAt
    map.set(o.riderId, r)
  }
  for (const w of (db.withdrawals || [])) {
    const r = map.get(w.riderId)
    if (r && w.status === 'PAID') r.withdrawn += toCents(w.amount)
  }
  return [...map.values()]
    .map(r => ({ ...r, income: money(r.income), withdrawn: money(r.withdrawn) }))
    .sort((a, b) => b.orderCount - a.orderCount)
}

/** 提现申请列表（管理端） */
export function adminWithdrawals (query = {}) {
  return (readDB().withdrawals || [])
    .filter(w => !query.status || w.status === query.status)
    .filter(w => !query.riderId || w.riderId === query.riderId)
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
}

/**
 * 计价 / 分成规则只读。
 * 注意：distanceTiers 的 Infinity 不能 JSON 序列化，转成 null + 可读标签。
 */
export function pricingRules () {
  return {
    available: true,
    pricing: {
      ruleVersion: P.ruleVersion,
      baseFee: money(P.baseFeeCents),
      baseDistanceKm: P.baseDistanceKm,
      distanceTiers: P.distanceTiers.map(t => ({
        fromKm: t.fromKm,
        toKm: t.toKm === Infinity ? null : t.toKm,
        toKmLabel: t.toKm === Infinity ? '以上' : `${t.toKm}km`,
        perKmFee: money(t.perKmCents)
      })),
      nightFee: money(P.nightFeeCents),
      nightFromHour: P.nightFromHour,
      nightToHour: P.nightToHour,
      goodsFeeTiers: P.goodsFeeTiers.map(t => ({ maxKg: t.maxKg, fee: money(t.feeCents) })),
      over5kgPerKgFee: money(P.over5kgPerKgCents),
      maxWeightKg: P.maxWeightKg,
      distanceRoundToKm: P.distanceRoundToKm
    },
    split: {
      ruleVersion: S.ruleVersion,
      riderSplitRate: S.riderSplitRate,
      platformSplitRate: S.platformSplitRate,
      splitBasisType: S.splitBasisType,
      tipToRider: S.tipToRider,
      minWithdraw: money(100),
      realMoney: false
    },
    note: '规则只读；已生成订单使用下单时快照，后续调规则只影响新订单。首期模拟支付，审核不产生真实资金。'
  }
}
