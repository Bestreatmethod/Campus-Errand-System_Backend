/**
 * 计价 + 金额快照 + 订单分账账本（纯函数，不依赖网络/数据库）
 * 依据：docs/P0-设计说明.md §3 / §4
 *
 * 用户 2026-11-10 拍板：按「订单分账」建模。
 * 注意：分账账本是内部记账口径，首期模拟支付下不发起任何真实资金分账。
 *
 * 所有计算以「分」为整数单位，避免浮点误差；对外输出以「元」为单位。
 */

export const DEFAULT_PRICING_RULE = Object.freeze({
  ruleVersion: 'PRICING_V1',
  baseFeeCents: 500,          // ¥5.00，含 3km
  baseDistanceKm: 3,
  distanceTiers: [            // perKmCents：每公里单价（分）
    { fromKm: 3, toKm: 5, perKmCents: 150 },
    { fromKm: 5, toKm: 10, perKmCents: 200 },
    { fromKm: 10, toKm: Infinity, perKmCents: 250 }
  ],
  nightFeeCents: 300,         // 22:00-06:00 加 ¥3.00
  nightFromHour: 22,
  nightToHour: 6,
  goodsFeeTiers: [            // 按重量档位（分）
    { maxKg: 1, feeCents: 0 },
    { maxKg: 3, feeCents: 200 },
    { maxKg: 5, feeCents: 500 }
  ],
  over5kgPerKgCents: 200,
  maxWeightKg: 20,
  distanceRoundToKm: 0.1
})

export const DEFAULT_SPLIT_RULE = Object.freeze({
  ruleVersion: 'SPLIT_V1',
  riderSplitRate: 0.8,        // 用户 2026-11-10 确认采用的默认值
  platformSplitRate: 0.2,
  splitBasisType: 'DELIVERY_FEE_MINUS_COUPON',
  tipToRider: true
})

export const toCents = (yuan) => Math.round(Number(yuan || 0) * 100)
export const toYuan = (cents) => Math.round(cents) / 100
export const fmtYuan = (cents) => (Math.round(cents) / 100).toFixed(2)

function roundUpDistance (km, step) {
  if (km <= 0) return 0
  return Math.ceil((km - 1e-9) / step) * step
}

/**
 * 两点球面直线距离（Haversine，单位 km，保留 2 位小数）。
 * 零 Key 方案：只按经纬度估算直线距离，非真实道路里程，UI 需如实标注。
 * 任一坐标缺失/非法返回 null —— 调用方据此保留手填距离，不阻断下单。
 * @param {{lng,lat}} p1 取件点
 * @param {{lng,lat}} p2 送达点
 */
export function calcDistanceKm (p1, p2) {
  // 先排除 null/undefined/空串：Number(null)=0 会被误当成 0° 经纬度算出荒谬距离
  const raw = [p1?.lng, p1?.lat, p2?.lng, p2?.lat]
  if (raw.some(v => v === null || v === undefined || v === '' || !Number.isFinite(Number(v)))) return null
  const [lng1, lat1, lng2, lat2] = raw.map(Number)
  if (Math.abs(lng1) > 180 || Math.abs(lng2) > 180 || Math.abs(lat1) > 90 || Math.abs(lat2) > 90) return null
  const R = 6371 // 地球平均半径 km
  const rad = d => d * Math.PI / 180
  const dLat = rad(lat2 - lat1)
  const dLng = rad(lng2 - lng1)
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLng / 2) ** 2
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))
  return Math.round(R * c * 100) / 100
}

export function calcDistanceFeeCents (distanceKm, rule = DEFAULT_PRICING_RULE) {
  const km = roundUpDistance(Math.max(0, Number(distanceKm) || 0), rule.distanceRoundToKm)
  if (km <= rule.baseDistanceKm) return 0
  let fee = 0
  for (const tier of rule.distanceTiers) {
    const upper = Math.min(km, tier.toKm)
    const span = upper - tier.fromKm
    if (span > 0) fee += span * tier.perKmCents
  }
  return Math.round(fee)
}

export function calcGoodsFeeCents (weightKg, rule = DEFAULT_PRICING_RULE) {
  const kg = Math.max(0, Number(weightKg) || 0)
  if (kg > rule.maxWeightKg) {
    throw new Error(`物品重量超过 ${rule.maxWeightKg}kg 上限，不允许下单`)
  }
  for (const tier of rule.goodsFeeTiers) {
    if (kg <= tier.maxKg) return tier.feeCents
  }
  // 超过 5kg：基础档 ¥5.00 + 超出部分每 kg ¥2.00（向上取整到整 kg）
  return rule.goodsFeeTiers[rule.goodsFeeTiers.length - 1].feeCents +
    Math.ceil(kg - 5) * rule.over5kgPerKgCents
}

export function isNight (date = new Date(), rule = DEFAULT_PRICING_RULE) {
  const h = new Date(date).getHours()
  return h >= rule.nightFromHour || h < rule.nightToHour
}

/**
 * 计价并生成金额快照。
 * @param {object} input { distanceKm, weightKg, tipYuan, couponYuan, createdAt, pricingRule, splitRule }
 * @returns 金额快照（元）+ 明细数组，可直接写入 order_amount_detail
 */
export function quote (input = {}) {
  const pricingRule = input.pricingRule || DEFAULT_PRICING_RULE
  const splitRule = input.splitRule || DEFAULT_SPLIT_RULE
  const createdAt = input.createdAt || new Date()

  const items = []
  const push = (code, name, direction, cents) => {
    items.push({ itemCode: code, itemName: name, direction, amount: toYuan(cents), amountCents: Math.round(cents) })
  }

  push('BASE_FEE', '基础配送费', 1, pricingRule.baseFeeCents)
  const distanceFee = calcDistanceFeeCents(input.distanceKm, pricingRule)
  if (distanceFee) push('DISTANCE_FEE', '距离费', 1, distanceFee)
  const nightFee = isNight(createdAt, pricingRule) ? pricingRule.nightFeeCents : 0
  if (nightFee) push('NIGHT_FEE', '时段加价', 1, nightFee)
  const goodsFee = calcGoodsFeeCents(input.weightKg, pricingRule)
  if (goodsFee) push('GOODS_FEE', '物品附加费', 1, goodsFee)

  const deliveryFee = pricingRule.baseFeeCents + distanceFee + nightFee + goodsFee
  const tip = toCents(input.tipYuan)
  if (tip > 0) push('TIP', '小费', 1, tip)

  const gross = deliveryFee + tip
  // 优惠券抵扣上限为配送费合计
  const coupon = Math.min(toCents(input.couponYuan), deliveryFee)
  if (coupon > 0) push('COUPON', '优惠券', -1, coupon)

  const payAmount = gross - coupon
  const splitBasis = deliveryFee - coupon   // 分账基数：不含小费，已扣券
  const riderAmount = Math.round(splitBasis * splitRule.riderSplitRate) + (splitRule.tipToRider ? tip : 0)
  const platformAmount = payAmount - riderAmount  // 配平项，保证账平

  const result = {
    items: items.map(({ amountCents, ...rest }) => rest),
    deliveryFee: toYuan(deliveryFee),
    distanceFee: toYuan(distanceFee),
    nightFee: toYuan(nightFee),
    goodsFee: toYuan(goodsFee),
    tipAmount: toYuan(tip),
    grossAmount: toYuan(gross),
    couponAmount: toYuan(coupon),
    payAmount: toYuan(payAmount),
    splitBasis: toYuan(splitBasis),
    riderAmount: toYuan(riderAmount),
    platformAmount: toYuan(platformAmount),
    pricingRuleVersion: pricingRule.ruleVersion,
    splitRuleVersion: splitRule.ruleVersion,
    splitRule: {
      ruleVersion: splitRule.ruleVersion,
      riderSplitRate: splitRule.riderSplitRate,
      platformSplitRate: splitRule.platformSplitRate,
      splitBasisType: splitRule.splitBasisType,
      tipToRider: splitRule.tipToRider
    },
    createdAt: new Date(createdAt).toISOString(),
    // 内部计算用（分），便于账本生成与校验，不写入数据库
    _cents: { payAmount, deliveryFee, coupon, tip, splitBasis, riderAmount, platformAmount }
  }
  assertBalanced(result)
  return result
}

/** 账平约束：Σ(ledger.amount) = pay_amount；不平则拒单 */
export function assertBalanced (q) {
  const sum = q._cents.riderAmount + q._cents.platformAmount
  if (sum !== q._cents.payAmount) {
    throw new Error(`分账不平：${sum} 分 ≠ 实付 ${q._cents.payAmount} 分`)
  }
  if (q._cents.platformAmount < 0) {
    throw new Error('平台分账为负，请检查优惠券与分成比例配置')
  }
  return true
}

/**
 * 生成订单分账明细（按订单维度）。
 * 平台分账为配平项；后续调规则只影响新订单，本快照不再重算。
 */
export function buildSplitLedger (q, { orderNo, riderId = null } = {}) {
  assertBalanced(q)
  const c = q._cents
  return [
    {
      orderNo,
      partyType: 'RIDER',
      partyId: riderId,
      splitBasis: toYuan(c.splitBasis),
      splitRate: q.splitRule.riderSplitRate,
      amount: toYuan(c.riderAmount),
      direction: 1,
      settlementStatus: 'PENDING',
      remark: '骑手分账 = 分账基数 × 骑手比例 + 小费'
    },
    {
      orderNo,
      partyType: 'PLATFORM',
      partyId: null,
      splitBasis: toYuan(c.splitBasis),
      splitRate: null,
      amount: toYuan(c.platformAmount),
      direction: 1,
      settlementStatus: 'PENDING',
      remark: '平台分账（配平项），保证 Σ(ledger) = 用户实付'
    }
  ]
}

/** 退款：按原分账记录生成负数冲账记录，不删改原记录 */
export function buildRefundLedger (originalLedger, { full = true, refundAmount = null } = {}) {
  const total = originalLedger.reduce((s, l) => s + toCents(l.amount), 0)
  // 未指定部分金额时默认全额，避免静默生成 0 元冲账记录
  const target = full || refundAmount == null ? total : toCents(refundAmount)
  if (target > total) throw new Error('退款金额超过可分账总额')
  const ratio = total > 0 ? target / total : 0
  return originalLedger.map(l => ({
    orderNo: l.orderNo,
    partyType: l.partyType,
    partyId: l.partyId,
    splitBasis: l.splitBasis,
    splitRate: l.splitRate,
    amount: -toYuan(Math.round(toCents(l.amount) * ratio)),
    direction: -1,
    settlementStatus: 'REVERSED',
    refundOfLedgerId: l.id || null,
    remark: '退款冲账（原记录保留）'
  }))
}
