/**
 * 账号与实名服务（阶段 ④）
 *
 * 首期定位：本地零依赖后端的「模拟登录」——不接微信服务器，
 * 用稳定的 code（前端存 localStorage 的 deviceId）派生 openid 建档，
 * 首次登录自动建档、重复登录返回同一身份，从此不再多人串号。
 *
 * 真实上线替换点（仅此一处）：codeToOpenid() 改为调用微信 code2session
 *   GET https://api.weixin.qq.com/sns/jscode2session?appid=&secret=&js_code=&grant_type=authorization_code
 * 拿到真实 openid/unionid 后，下面所有建档/登录逻辑无需改动。
 *
 * 注意：token 为本地演示级（HMAC 签名 + 固定密钥），仅用于区分身份，
 *      不具备生产环境鉴权强度；真实上线应换服务端会话 + HTTPS + 过期机制。
 */
import crypto from 'node:crypto'
import { readDB, writeDB, nextUserId, nextRiderId, nextVerifyId } from './store.js'
import { httpError } from './order-service.js'

const TOKEN_SECRET = 'errand-local-demo-token-v1'
const VERIFY_STATUS = { PENDING: 0, APPROVED: 1, REJECTED: 2 }

/** 微信 code → openid。真实环境在此接入 code2session（见文件头说明）。 */
function codeToOpenid (code) {
  const seed = String(code || '').trim()
  if (!seed) return null
  return 'mock_' + crypto.createHash('sha256').update(seed).digest('hex').slice(0, 24)
}

function normalizeMobile (mobile) {
  const s = String(mobile || '').trim()
  return /^1\d{10}$/.test(s) ? s : ''
}

function signToken (payload) {
  const p = Buffer.from(JSON.stringify({ ...payload, ts: Date.now() })).toString('base64url')
  const sig = crypto.createHmac('sha256', TOKEN_SECRET).update(p).digest('base64url')
  return `${p}.${sig}`
}

function verifyToken (token) {
  if (typeof token !== 'string') return null
  const [p, sig] = token.split('.')
  if (!p || !sig) return null
  const expect = crypto.createHmac('sha256', TOKEN_SECRET).update(p).digest('base64url')
  if (sig !== expect) return null
  try {
    return JSON.parse(Buffer.from(p, 'base64url').toString('utf8'))
  } catch {
    return null
  }
}

function publicUser (u) {
  if (!u) return null
  return {
    userId: u.id, openid: u.openid, unionid: u.unionid || null,
    mobile: u.mobile || '', nickname: u.nickname || '', avatar: u.avatar || '',
    status: u.status, createdAt: u.createdAt
  }
}

function publicRider (r) {
  if (!r) return null
  return {
    riderId: r.id, openid: r.openid || '', mobile: r.mobile || '',
    realName: r.realName || '', verifyStatus: r.verifyStatus ?? 0,
    workStatus: r.workStatus ?? 0, status: r.status,
    createdAt: r.createdAt
  }
}

/** 骑手是否已实名。demo 演示账号视为已实名，保护既有验收流程与历史订单。 */
export function isRiderVerified (riderId) {
  if (!riderId) return false
  if (riderId === 'demo-rider' || riderId === 'demo-rider-2') return true
  const db = readDB()
  const r = db.riders.find(x => x.id === riderId)
  return !!r && (r.verifyStatus === VERIFY_STATUS.APPROVED)
}

/** 抢单前的实名拦截：未实名骑手不可接单（后台派单不拦，由人工判断） */
export function assertRiderVerified (riderId) {
  if (!isRiderVerified(riderId)) throw httpError(403, '骑手未实名认证通过，暂不能抢单')
}

// ---------------- 用户 ----------------

export function loginUser (body = {}) {
  const openid = codeToOpenid(body.code) || (normalizeMobile(body.mobile) ? `mock_mobile_${normalizeMobile(body.mobile)}` : null)
  const mobile = normalizeMobile(body.mobile)
  if (!openid && !mobile) throw httpError(400, '缺少微信 code 或手机号，无法登录')

  const db = readDB()
  let user = db.users.find(u => (openid && u.openid === openid) || (mobile && u.mobile === mobile))
  if (!user) {
    user = {
      id: nextUserId(db),
      openid: openid || '',
      unionid: body.unionid || null,
      mobile,
      nickname: String(body.nickname || '').trim() || `用户${String(db.userSeq).padStart(3, '0')}`,
      avatar: body.avatar || '',
      balance: 0,
      status: 1,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    }
    db.users.push(user)
  } else if (mobile && !user.mobile) {
    user.mobile = mobile
    user.updatedAt = new Date().toISOString()
  }
  writeDB(db)
  return { token: signToken({ type: 'user', id: user.id }), user: publicUser(user) }
}

// ---------------- 骑手 ----------------

export function loginRider (body = {}) {
  const openid = codeToOpenid(body.code) || (normalizeMobile(body.mobile) ? `mock_mobile_r_${normalizeMobile(body.mobile)}` : null)
  const mobile = normalizeMobile(body.mobile)
  if (!openid && !mobile) throw httpError(400, '缺少微信 code 或手机号，无法登录')

  const db = readDB()
  let rider = db.riders.find(r => (openid && r.openid === openid) || (mobile && r.mobile === mobile))
  if (!rider) {
    rider = {
      id: nextRiderId(db),
      openid: openid || '',
      mobile,
      realName: '',
      idCardNo: '',
      verifyStatus: VERIFY_STATUS.PENDING,
      workStatus: 0,
      balance: 0,
      deposit: 0,
      rating: 5,
      status: 1,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    }
    db.riders.push(rider)
  } else if (mobile && !rider.mobile) {
    rider.mobile = mobile
    rider.updatedAt = new Date().toISOString()
  }
  writeDB(db)
  return { token: signToken({ type: 'rider', id: rider.id }), rider: publicRider(rider) }
}

/** 骑手提交实名：追加记录并把骑手状态重置为待审（驳回后可重新提交） */
export function submitVerify (riderId, body = {}) {
  const db = readDB()
  const rider = db.riders.find(r => r.id === riderId)
  if (!rider) throw httpError(404, '骑手账号不存在')
  if (rider.verifyStatus === VERIFY_STATUS.APPROVED) throw httpError(409, '已实名认证通过，无需重复提交')

  const realName = String(body.realName || '').trim()
  const idCardNo = String(body.idCardNo || '').trim()
  if (!realName || !idCardNo) throw httpError(400, '请填写真实姓名与证件号')

  const record = {
    id: nextVerifyId(db),
    riderId,
    realName,
    idCardNo,
    idCardFront: String(body.idCardFront || '').trim(),
    idCardBack: String(body.idCardBack || '').trim(),
    verifyStatus: VERIFY_STATUS.PENDING,
    remark: '',
    operatorId: null,
    createdAt: new Date().toISOString(),
    auditedAt: null
  }
  db.verifyRecords.push(record)
  rider.realName = realName
  rider.idCardNo = idCardNo
  rider.verifyStatus = VERIFY_STATUS.PENDING
  rider.updatedAt = new Date().toISOString()
  writeDB(db)
  return record
}

/** 骑手查自己的实名状态（含历史记录） */
export function getMyVerify (riderId) {
  const db = readDB()
  const rider = db.riders.find(r => r.id === riderId)
  const records = db.verifyRecords.filter(v => v.riderId === riderId)
  return {
    rider: publicRider(rider),
    verifyStatus: rider?.verifyStatus ?? 0,
    records
  }
}

/** 后台审核：APPROVE / REJECT，仅改认证状态与审计字段，不碰金额 */
export function auditVerify (verifyId, action, operatorId = 'admin', remark = '') {
  const db = readDB()
  const record = db.verifyRecords.find(v => v.id === verifyId)
  if (!record) throw httpError(404, '实名记录不存在')
  if (action !== 'APPROVE' && action !== 'REJECT') throw httpError(400, '非法审核动作')
  if (record.verifyStatus !== VERIFY_STATUS.PENDING) throw httpError(409, '该实名记录已审核')

  const now = new Date().toISOString()
  record.verifyStatus = action === 'APPROVE' ? VERIFY_STATUS.APPROVED : VERIFY_STATUS.REJECTED
  record.remark = String(remark || '')
  record.operatorId = operatorId
  record.auditedAt = now

  const rider = db.riders.find(r => r.id === record.riderId)
  if (rider) {
    rider.verifyStatus = record.verifyStatus
    rider.updatedAt = now
  }
  writeDB(db)
  return record
}

/** 后台实名审核列表 */
export function listVerifications (query = {}) {
  const db = readDB()
  let list = db.verifyRecords.slice()
  if (query.status !== undefined && query.status !== '') {
    list = list.filter(v => String(v.verifyStatus) === String(query.status))
  }
  return list.map(v => ({
    ...v,
    riderMobile: db.riders.find(r => r.id === v.riderId)?.mobile || ''
  }))
}

// ---------------- 登录态恢复 ----------------

/** 前端用 token 恢复身份（页面刷新后不必重新登录） */
export function me (token) {
  const payload = verifyToken(token)
  if (!payload) throw httpError(401, '登录态无效，请重新登录')
  const db = readDB()
  if (payload.type === 'user') {
    const u = db.users.find(x => x.id === payload.id)
    if (!u) throw httpError(404, '用户账号不存在')
    return { type: 'user', profile: publicUser(u) }
  }
  if (payload.type === 'rider') {
    const r = db.riders.find(x => x.id === payload.id)
    if (!r) throw httpError(404, '骑手账号不存在')
    return { type: 'rider', profile: publicRider(r) }
  }
  throw httpError(401, '无法识别的登录态')
}

export { VERIFY_STATUS }
