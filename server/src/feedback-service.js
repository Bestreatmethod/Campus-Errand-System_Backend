/**
 * 轻量反馈工单：用户「售后与异常反馈」/ 骑手「异常上报」共用。
 * 纯记录型轻量功能：提交后进入待处理队列，后台可查看；不碰资金、不改订单状态。
 * role 区分来源：USER（用户售后）/ RIDER（骑手异常）。
 */
import { readDB, writeDB, nextFeedbackId } from './store.js'
import { httpError } from './order-service.js'

const ROLES = ['USER', 'RIDER']
const STATUSES = ['OPEN', 'PROCESSING', 'RESOLVED']

/** 提交反馈 */
export function submitFeedback (body = {}) {
  const role = body.role
  if (!ROLES.includes(role)) throw httpError(400, '反馈来源不合法')
  const content = String(body.content || '').trim()
  if (!content) throw httpError(400, '请填写反馈内容')
  if (content.length > 500) throw httpError(400, '反馈内容不能超过 500 字')

  const db = readDB()
  const item = {
    id: nextFeedbackId(db),
    role,
    actorId: String(body.actorId || (role === 'RIDER' ? 'demo-rider' : 'demo-user')),
    orderNo: body.orderNo || null,
    type: String(body.type || '其他').slice(0, 20),
    content,
    status: 'OPEN',
    createdAt: new Date().toISOString(),
    handledAt: null,
    handleRemark: ''
  }
  db.feedbacks.unshift(item)
  writeDB(db)
  return item
}

/** 我的反馈列表：按来源 + actorId 过滤 */
export function listFeedbacks (query = {}) {
  let list = readDB().feedbacks
  if (query.role) list = list.filter(f => f.role === query.role)
  if (query.actorId) list = list.filter(f => f.actorId === query.actorId)
  return list
}

/** 后台：全部反馈（可选按状态过滤） */
export function listAllFeedbacks (status) {
  let list = readDB().feedbacks
  if (status) list = list.filter(f => f.status === status)
  return list
}

/** 后台：更新处理状态 */
export function updateFeedbackStatus (id, body = {}) {
  const status = body.status
  if (!STATUSES.includes(status)) throw httpError(400, '处理状态不合法')
  const db = readDB()
  const item = db.feedbacks.find(f => f.id === id)
  if (!item) throw httpError(404, '反馈工单不存在')
  item.status = status
  item.handleRemark = String(body.handleRemark || '').slice(0, 200)
  item.handledAt = new Date().toISOString()
  writeDB(db)
  return item
}
