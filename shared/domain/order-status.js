/**
 * 订单状态机 —— 唯一状态定义源
 * 依据：docs/P0-设计说明.md §2
 *
 * 约束：状态流转只在服务端/领域层集中判定，页面只做展示；
 *      每次迁移必须写 order_status_log；终态不可再变更。
 */

export const ORDER_STATUS = Object.freeze({
  PENDING: 'PENDING',       // 待接单
  ACCEPTED: 'ACCEPTED',     // 已接单
  PICKED: 'PICKED',         // 已取件/配送中
  DELIVERED: 'DELIVERED',   // 已送达
  COMPLETED: 'COMPLETED',   // 已完成
  CANCELLED: 'CANCELLED',   // 已取消
  CLOSED: 'CLOSED'          // 异常关闭
})

export const STATUS_LABEL = Object.freeze({
  PENDING: '待接单',
  ACCEPTED: '已接单',
  PICKED: '配送中',
  DELIVERED: '已送达',
  COMPLETED: '已完成',
  CANCELLED: '已取消',
  CLOSED: '异常关闭'
})

export const TERMINAL_STATUS = Object.freeze([
  ORDER_STATUS.COMPLETED,
  ORDER_STATUS.CANCELLED,
  ORDER_STATUS.CLOSED
])

/**
 * 合法流转表：from 为 null 表示创建。
 * action 用于区分同状态迁移（改派、超时释放），避免只靠 from/to 判断。
 * amountAction 描述金额/分账动作，供调用方生成账本或冲账记录。
 */
export const TRANSITIONS = Object.freeze([
  {
    from: null, to: ORDER_STATUS.PENDING, action: 'CREATE',
    operatorType: 'USER', remark: '下单支付成功',
    notify: '订阅消息：支付成功',
    amountAction: 'GENERATE_SNAPSHOT'
  },
  {
    from: ORDER_STATUS.PENDING, to: ORDER_STATUS.ACCEPTED, action: 'GRAB',
    operatorType: 'RIDER', remark: '骑手接单',
    notify: '订阅消息：骑手接单', amountAction: 'BIND_RIDER'
  },
  {
    from: ORDER_STATUS.PENDING, to: ORDER_STATUS.ACCEPTED, action: 'ADMIN_ASSIGN',
    operatorType: 'ADMIN', remark: '后台手动派单',
    notify: '站内消息', amountAction: 'BIND_RIDER'
  },
  {
    from: ORDER_STATUS.PENDING, to: ORDER_STATUS.CANCELLED, action: 'USER_CANCEL',
    operatorType: 'USER', remark: '用户取消（未接单）',
    notify: '站内消息', amountAction: 'REFUND_FULL'
  },
  {
    from: ORDER_STATUS.PENDING, to: ORDER_STATUS.CLOSED, action: 'TIMEOUT_CLOSE',
    operatorType: 'SYSTEM', remark: '超时/异常关闭',
    notify: '短信兜底', amountAction: 'REFUND_FULL'
  },
  {
    from: ORDER_STATUS.PENDING, to: ORDER_STATUS.PENDING, action: 'RELEASE_TO_POOL',
    operatorType: 'SYSTEM', remark: '派单超时释放至抢单池',
    notify: '无', amountAction: 'NONE'
  },
  {
    from: ORDER_STATUS.ACCEPTED, to: ORDER_STATUS.PICKED, action: 'PICK',
    operatorType: 'RIDER', remark: '骑手已取件',
    notify: '订阅消息：已取件', amountAction: 'NONE'
  },
  {
    from: ORDER_STATUS.ACCEPTED, to: ORDER_STATUS.CANCELLED, action: 'USER_CANCEL_ACCEPTED',
    operatorType: 'USER', remark: '用户取消（已接单）',
    notify: '站内消息', amountAction: 'REFUND_PARTIAL'
  },
  {
    from: ORDER_STATUS.ACCEPTED, to: ORDER_STATUS.ACCEPTED, action: 'REASSIGN',
    operatorType: 'ADMIN', remark: '后台改派（新增 rider_task，不改状态）',
    notify: '站内消息', amountAction: 'REVERSE_AND_REBIND'
  },
  {
    from: ORDER_STATUS.PICKED, to: ORDER_STATUS.DELIVERED, action: 'DELIVER',
    operatorType: 'RIDER', remark: '骑手已送达',
    notify: '订阅消息：已送达', amountAction: 'NONE'
  },
  {
    from: ORDER_STATUS.PICKED, to: ORDER_STATUS.CLOSED, action: 'EXCEPTION_CLOSE',
    operatorType: 'ADMIN', remark: '异常关闭',
    notify: '短信 + 站内消息', amountAction: 'ARBITRATION'
  },
  {
    from: ORDER_STATUS.DELIVERED, to: ORDER_STATUS.COMPLETED, action: 'CONFIRM',
    operatorType: 'USER', remark: '用户确认完成',
    notify: '站内消息', amountAction: 'MARK_SETTLABLE'
  },
  {
    from: ORDER_STATUS.DELIVERED, to: ORDER_STATUS.COMPLETED, action: 'AUTO_CONFIRM',
    operatorType: 'SYSTEM', remark: '送达后 24h 自动确认',
    notify: '站内消息', amountAction: 'MARK_SETTLABLE'
  },
  {
    from: ORDER_STATUS.DELIVERED, to: ORDER_STATUS.CLOSED, action: 'DISPUTE_CLOSE',
    operatorType: 'ADMIN', remark: '送达争议申诉',
    notify: '站内消息', amountAction: 'HOLD_SETTLEMENT'
  }
])

export function isTerminal (status) {
  return TERMINAL_STATUS.includes(status)
}

export function findTransition (from, to, action) {
  return TRANSITIONS.find(t => t.from === from && t.to === to && t.action === action) || null
}

export function canTransition (from, to, action) {
  if (isTerminal(from)) return false
  return !!findTransition(from, to, action)
}

/** 校验失败直接抛错，避免各端页面自行判断状态 */
export function assertTransition (from, to, action) {
  const t = findTransition(from, to, action)
  if (!t) {
    throw new Error(`非法状态流转：${from || '∅'} --${action}--> ${to}`)
  }
  if (isTerminal(from)) {
    throw new Error(`终态不可变更：${from}`)
  }
  return t
}

export function availableActions (from) {
  if (isTerminal(from)) return []
  return TRANSITIONS.filter(t => t.from === from)
}

/** 生成一条 order_status_log 记录（持久化前调用） */
export function buildStatusLog (orderNo, transition, operatorId = null, remark = null) {
  return {
    orderNo,
    fromStatus: transition.from,
    toStatus: transition.to,
    operatorType: transition.operatorType,
    operatorId,
    remark: remark || transition.remark,
    createdAt: new Date().toISOString()
  }
}
