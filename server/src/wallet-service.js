/**
 * 骑手钱包（阶段 ②）：收入不单独记账，全部从订单分账账本派生。
 *
 * 口径（与 docs/B路线-功能补强方案.md §4.1 一致）：
 *   累计收益 = 该骑手 direction=1 且 SETTLABLE 的 RIDER 分账之和
 *   冻结金额 = PENDING / APPROVED 的提现申请金额之和
 *   已提现   = PAID 的提现申请金额之和
 *   可提现   = 累计收益 − 冻结 − 已提现
 *
 * 建模层 ≠ 资金层：申请与审核均不产生真实资金流动；
 * 后台只做「标记已线下打款」，不调用任何支付/转账接口。
 */
import { toCents, toYuan } from '../../shared/domain/pricing.js'
import { readDB, writeDB, nextWithdrawalId } from './store.js'
import { httpError } from './order-service.js'

/** 最小提现额：用户 2026-11-24 确认采用 ¥1.00 */
export const MIN_WITHDRAW_CENTS = 100

const cents = v => toCents(v)
const money = v => Number(toYuan(v).toFixed(2))

/** 该骑手所有「已入账」的骑手分账明细（带订单上下文） */
export function riderIncomeEntries (db, riderId) {
  if (!riderId) return []
  const out = []
  for (const o of (db.orders || [])) {
    for (const l of (o.splitLedger || [])) {
      if (l.partyType !== 'RIDER' || l.partyId !== riderId) continue
      if (l.direction !== 1 || l.settlementStatus !== 'SETTLABLE') continue
      out.push({
        id: l.id ?? null,
        orderNo: o.orderNo,
        // l.amount 已是「元」；money() 接收的是「分」，这里直接取数值，避免重复除 100
        amount: Number(Number(l.amount || 0).toFixed(2)),
        amountCents: cents(l.amount),
        splitBasis: l.splitBasis,
        splitRate: l.splitRate,
        status: o.status,
        pickup: o.pickup?.address || '',
        delivery: o.delivery?.address || '',
        goodsType: o.goodsType || '',
        completedAt: o.completedAt || o.createdAt || null,
        createdAt: o.createdAt || null
      })
    }
  }
  return out.sort((a, b) => String(b.completedAt || '').localeCompare(String(a.completedAt || '')))
}

function withdrawalAmounts (db, riderId) {
  let frozen = 0
  let withdrawn = 0
  for (const w of (db.withdrawals || [])) {
    if (w.riderId !== riderId) continue
    const c = cents(w.amount)
    if (w.status === 'PENDING' || w.status === 'APPROVED') frozen += c
    if (w.status === 'PAID') withdrawn += c
  }
  return { frozen, withdrawn }
}

/** 钱包概览：金额单位「元」，内部先按整数分计算避免浮点误差 */
export function getWallet (riderId) {
  if (!riderId) throw httpError(400, '缺少 riderId')
  const db = readDB()
  const flows = riderIncomeEntries(db, riderId)
  const totalIncome = flows.reduce((s, f) => s + f.amountCents, 0)
  const { frozen, withdrawn } = withdrawalAmounts(db, riderId)
  return {
    riderId,
    totalIncome: money(totalIncome),
    frozen: money(frozen),
    withdrawn: money(withdrawn),
    available: money(totalIncome - frozen - withdrawn),
    minWithdraw: money(MIN_WITHDRAW_CENTS),
    flows: flows.map(({ amountCents, ...f }) => f),
    flowCount: flows.length
  }
}

/** 按单分账流水（与 wallet.flows 同源） */
export function getIncome (riderId) {
  const { flows } = getWallet(riderId)
  return flows
}

/** 我的提现申请单 */
export function listMyWithdrawals (riderId) {
  if (!riderId) throw httpError(400, '缺少 riderId')
  return readDB().withdrawals
    .filter(w => w.riderId === riderId)
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
}

/** 发起提现申请：仅在可提现余额内冻结，不产生资金流动 */
export function applyWithdrawal (riderId, body = {}) {
  if (!riderId) throw httpError(400, '缺少 riderId')
  const amountCents = cents(body.amount)
  if (!Number.isFinite(amountCents) || amountCents <= 0) throw httpError(400, '提现金额不合法')
  if (amountCents < MIN_WITHDRAW_CENTS) throw httpError(400, `最低提现金额为 ¥${money(MIN_WITHDRAW_CENTS).toFixed(2)}`)

  const db = readDB()
  const flows = riderIncomeEntries(db, riderId)
  const totalIncome = flows.reduce((s, f) => s + f.amountCents, 0)
  const { frozen, withdrawn } = withdrawalAmounts(db, riderId)
  const available = totalIncome - frozen - withdrawn
  if (amountCents > available) {
    throw httpError(400, `可提现余额不足（当前 ¥${money(available).toFixed(2)}）`)
  }

  const item = {
    id: nextWithdrawalId(db),
    riderId,
    amount: money(amountCents),
    status: 'PENDING',
    payChannel: null,
    auditRemark: '',
    operatorId: null,
    auditedAt: null,
    paidAt: null,
    createdAt: new Date().toISOString()
  }
  db.withdrawals.unshift(item)
  writeDB(db)
  return item
}

/** 管理端提现审核（阶段 ①② 共用的闭环） */
export function auditWithdrawal (id, action, operatorId = 'admin', remark = '') {
  if (!id || !action) throw httpError(400, '缺少提现单号或审核动作')
  const db = readDB()
  const w = db.withdrawals.find(x => x.id === id)
  if (!w) throw httpError(404, '提现申请不存在')

  const now = new Date().toISOString()
  if (action === 'APPROVE') {
    if (w.status !== 'PENDING') throw httpError(400, `当前状态 ${w.status} 不可通过审核`)
    w.status = 'APPROVED'
    w.operatorId = operatorId
    w.auditedAt = now
    w.auditRemark = remark || '审核通过，待人工打款'
  } else if (action === 'REJECT') {
    if (w.status !== 'PENDING') throw httpError(400, `当前状态 ${w.status} 不可驳回`)
    w.status = 'REJECTED'
    w.operatorId = operatorId
    w.auditedAt = now
    w.auditRemark = remark || '审核驳回'
  } else if (action === 'MARK_PAID') {
    if (w.status !== 'APPROVED') throw httpError(400, '仅「审核通过」的申请可标记已打款')
    w.status = 'PAID'
    w.operatorId = operatorId
    w.paidAt = now
    w.payChannel = 'OFFLINE'
    w.auditRemark = remark || '已线下打款（本系统不发起资金转移）'
  } else {
    throw httpError(400, `未知审核动作：${action}`)
  }

  writeDB(db)
  return w
}
