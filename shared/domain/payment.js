/**
 * 支付适配器 —— 建模层与资金层分离
 * 依据：docs/P0-设计说明.md §3.1 / §7
 *
 * 首期使用 MockPaymentProvider：只在本地把支付置为成功，
 * 不产生任何真实资金流动，也不发起真实资金分账。
 * 将来接微信支付 / 持牌机构清算时，只需实现同样接口并 setPaymentProvider，
 * 业务代码不需要改动。
 *
 * 合规提示：骑手分成普遍 65%-90%，超过微信原生分账 30% 上限；
 * 真实订单分账须走持牌机构清算（监管专户）或改为劳务结算，禁止二清。
 */

export const PAY_CHANNEL = Object.freeze({
  MOCK: 'MOCK',
  WECHAT: 'WECHAT_PAY',
  CLEARING: 'LICENSED_CLEARING'
})

/** 支付适配器接口：pay(order) / refund(order) */
export class MockPaymentProvider {
  constructor () {
    this.channel = PAY_CHANNEL.MOCK
  }

  async pay (order) {
    // 首期：模拟支付成功，延迟仅用于贴近真实交互体验
    await Promise.resolve()
    const transactionId = `MOCK-${order.orderNo || Date.now()}`
    return {
      success: true,
      channel: this.channel,
      transactionId,
      paidAmount: order.payAmount,
      paidAt: new Date().toISOString(),
      isRealMoney: false
    }
  }

  async refund (order, refundAmount) {
    await Promise.resolve()
    return {
      success: true,
      channel: this.channel,
      transactionId: `MOCK-REFUND-${order.orderNo}`,
      refundAmount: refundAmount ?? order.payAmount,
      refundedAt: new Date().toISOString(),
      isRealMoney: false
    }
  }
}

/**
 * 真实微信支付适配器（占位，后续阶段实现）
 * 需要：微信支付商户号、支付备案、回调验签、订单金额与快照校验。
 * 注意：仅替换本文件实现，不要改计价/分账/状态机代码。
 */
export class WechatPaymentProvider {
  constructor () {
    this.channel = PAY_CHANNEL.WECHAT
    throw new Error('WechatPaymentProvider 尚未实现：首期不接真实资金通道')
  }
}

let currentProvider = new MockPaymentProvider()

export function setPaymentProvider (provider) {
  if (!provider || typeof provider.pay !== 'function' || typeof provider.refund !== 'function') {
    throw new Error('支付适配器必须实现 pay() 与 refund()')
  }
  currentProvider = provider
}

export function getPaymentProvider () {
  return currentProvider
}

export const pay = (order) => currentProvider.pay(order)
export const refund = (order, refundAmount) => currentProvider.refund(order, refundAmount)
