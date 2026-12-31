/**
 * 骑手实时位置服务（零 Key 微信原生方案，非资金/非状态链路）
 *
 * 设计口径：
 *  - 位置只作为「配送体验增强」，不参与状态机、金额快照与分账；
 *  - 数据内嵌在订单对象的 riderLocation 字段（不单建集合），随订单读写；
 *  - 仅当前接单骑手可上报，避免他人篡改；
 *  - 定位中断 / 后端不可达时，前端降级为「最近上报时间 + 静态位置」，不阻断抢单与流转。
 */
import { readDB, writeDB } from './store.js'
import { ORDER_STATUS } from '../../shared/domain/order-status.js'
import { httpError } from './order-service.js'

/** 上报骑手位置：仅订单当前骑手、且处于配送中（ACCEPTED/PICKED）可写 */
export function reportLocation (orderNo, body = {}) {
  const db = readDB()
  const idx = db.orders.findIndex(o => o.orderNo === orderNo)
  if (idx < 0) throw httpError(404, '订单不存在')

  const order = db.orders[idx]
  const riderId = body.riderId
  if (!riderId) throw httpError(400, '缺少骑手标识')
  if (!order.riderId || order.riderId !== riderId) {
    throw httpError(403, '仅当前接单骑手可上报位置')
  }
  if (order.status !== ORDER_STATUS.ACCEPTED && order.status !== ORDER_STATUS.PICKED) {
    throw httpError(400, '订单不在配送中，无需上报位置')
  }
  const lng = Number(body.lng)
  const lat = Number(body.lat)
  if (!Number.isFinite(lng) || !Number.isFinite(lat) || Math.abs(lng) > 180 || Math.abs(lat) > 90) {
    throw httpError(400, '坐标不合法')
  }

  const location = {
    lng,
    lat,
    accuracy: Number.isFinite(Number(body.accuracy)) ? Number(body.accuracy) : null,
    reportedAt: new Date().toISOString()
  }
  db.orders[idx].riderLocation = location
  writeDB(db)
  return location
}

/** 读取骑手位置（用户端订单详情用）；无上报时返回 null，前端据此降级展示 */
export function getLocation (orderNo) {
  const order = readDB().orders.find(o => o.orderNo === orderNo)
  if (!order) throw httpError(404, '订单不存在')
  return order.riderLocation || null
}
