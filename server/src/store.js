/**
 * 轻量持久化：本地 JSON 文件，零依赖。
 * 后续切 MySQL 时只需替换本文件的 readDB / writeDB 实现，
 * 业务层（order-service.js）与 shared/domain 不用改。
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const DEFAULT_DATA_DIR = path.resolve(HERE, '../data')
// 验证隔离：设置 ERRAND_DB_FILE 指向独立文件，避免测试脚本 reset 到用户真实数据。
// 未设置时仍用默认 server/data/db.json，行为与此前完全一致。
const DB_FILE = process.env.ERRAND_DB_FILE
  ? path.resolve(process.env.ERRAND_DB_FILE)
  : path.join(DEFAULT_DATA_DIR, 'db.json')
const DATA_DIR = path.dirname(DB_FILE)

export const dbPath = DB_FILE

// v2：在订单集合之外增补三类轻量集合，字段与 docs/schema.sql 一一对应。
// 钱包不单建集合，仍从 orders[].splitLedger 派生，避免重复记账。
export const emptyDB = () => ({
  orders: [],
  seq: 0,
  addresses: [],
  withdrawals: [],
  evaluations: [],
  withdrawalSeq: 0,
  addressSeq: 0,
  evaluationSeq: 0,
  // 账号体系（阶段 ④）：用户 / 骑手 / 骑手实名记录
  users: [],
  riders: [],
  verifyRecords: [],
  userSeq: 0,
  riderSeq: 0,
  verifySeq: 0,
  // 反馈工单（用户售后 / 骑手异常上报，轻量实现）
  feedbacks: [],
  feedbackSeq: 0
})

export function readDB () {
  try {
    if (!fs.existsSync(DB_FILE)) return emptyDB()
    const raw = fs.readFileSync(DB_FILE, 'utf8')
    if (!raw.trim()) return emptyDB()
    const db = JSON.parse(raw)
    return {
      orders: Array.isArray(db.orders) ? db.orders : [],
      seq: db.seq || 0,
      addresses: Array.isArray(db.addresses) ? db.addresses : [],
      withdrawals: Array.isArray(db.withdrawals) ? db.withdrawals : [],
      evaluations: Array.isArray(db.evaluations) ? db.evaluations : [],
      withdrawalSeq: db.withdrawalSeq || 0,
      addressSeq: db.addressSeq || 0,
      evaluationSeq: db.evaluationSeq || 0,
      users: Array.isArray(db.users) ? db.users : [],
      riders: Array.isArray(db.riders) ? db.riders : [],
      verifyRecords: Array.isArray(db.verifyRecords) ? db.verifyRecords : [],
      userSeq: db.userSeq || 0,
      riderSeq: db.riderSeq || 0,
      verifySeq: db.verifySeq || 0,
      feedbacks: Array.isArray(db.feedbacks) ? db.feedbacks : [],
      feedbackSeq: db.feedbackSeq || 0
    }
  } catch (e) {
    console.warn('[store] 读取失败，使用空库：', e.message)
    return emptyDB()
  }
}

/** 生成 withdrawals 集合内的自增编号（与订单号序列隔离） */
export function nextWithdrawalId (db) {
  db.withdrawalSeq = (db.withdrawalSeq || 0) + 1
  return `WD${String(db.withdrawalSeq).padStart(6, '0')}`
}

/** 生成 addresses / evaluations 集合内的自增编号（各自独立序列） */
export function nextAddressId (db) {
  db.addressSeq = (db.addressSeq || 0) + 1
  return `AD${String(db.addressSeq).padStart(6, '0')}`
}
export function nextEvaluationId (db) {
  db.evaluationSeq = (db.evaluationSeq || 0) + 1
  return `EV${String(db.evaluationSeq).padStart(6, '0')}`
}

/** 账号体系：用户/骑手/实名记录各自独立的自增序列 */
export function nextUserId (db) {
  db.userSeq = (db.userSeq || 0) + 1
  return `U${String(db.userSeq).padStart(6, '0')}`
}
export function nextRiderId (db) {
  db.riderSeq = (db.riderSeq || 0) + 1
  return `R${String(db.riderSeq).padStart(6, '0')}`
}
export function nextVerifyId (db) {
  db.verifySeq = (db.verifySeq || 0) + 1
  return `VR${String(db.verifySeq).padStart(6, '0')}`
}
export function nextFeedbackId (db) {
  db.feedbackSeq = (db.feedbackSeq || 0) + 1
  return `FB${String(db.feedbackSeq).padStart(6, '0')}`
}

/** 原子写：先写临时文件再 rename，避免进程中断写坏数据 */
export function writeDB (db) {
  fs.mkdirSync(DATA_DIR, { recursive: true })
  const tmp = `${DB_FILE}.tmp`
  fs.writeFileSync(tmp, JSON.stringify(db, null, 2), 'utf8')
  fs.renameSync(tmp, DB_FILE)
}
