/**
 * 跑腿小程序 · 轻量本地后端（零依赖 Node HTTP）
 *
 * 启动：node index.js   或   npm start   （默认 http://localhost:3000）
 * 作用：用户端与骑手端共享同一份订单数据；服务端复用 shared/domain，
 *      是金额快照与状态流转的权威来源。
 *
 * 真机调试：服务显式监听 0.0.0.0，启动日志会打印局域网 IP；
 *          在两端「我的 → 联调设置」把后端地址填成该 IP（无需改代码重新编译），
 *          并在微信开发者工具勾选「不校验合法域名」。
 */
import http from 'node:http'
import os from 'node:os'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import * as svc from './src/order-service.js'
import * as wallet from './src/wallet-service.js'
import * as admin from './src/admin-service.js'
import * as user from './src/user-service.js'
import * as auth from './src/auth-service.js'
import * as location from './src/location-service.js'
import * as feedback from './src/feedback-service.js'
import { dbPath } from './src/store.js'

const PORT = Number(process.env.PORT || 3000)
const HERE = path.dirname(fileURLToPath(import.meta.url))
const ADMIN_DIST = path.resolve(HERE, '../admin/dist')
const ADMIN_OPERATOR = admin.ADMIN_OPERATOR

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2'
}

/** 同源托管管理后台产物：GET /admin/ → index.html；资产按 MIME 返回；SPA 回退 */
function serveAdmin (res, pathname) {
  if (!pathname.startsWith('/admin')) return false
  if (!fs.existsSync(path.join(ADMIN_DIST, 'index.html'))) {
    sendJson(res, 404, { ok: false, error: '管理后台尚未构建，请先在 admin/ 执行 npm install && npm run build' })
    return true
  }
  let rel = pathname.replace(/^\/admin\/?/, '')
  if (!rel || !path.extname(rel)) rel = 'index.html'
  let file = path.resolve(ADMIN_DIST, rel)
  // 路径穿越防护
  if (file !== ADMIN_DIST && !file.startsWith(ADMIN_DIST + path.sep)) {
    sendJson(res, 403, { ok: false, error: '禁止访问' })
    return true
  }
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) file = path.join(ADMIN_DIST, 'index.html')
  const ext = path.extname(file).toLowerCase()
  const body = fs.readFileSync(file)
  res.writeHead(200, {
    'Content-Type': MIME[ext] || 'application/octet-stream',
    'Content-Length': body.length,
    'Cache-Control': 'no-cache',
    'Access-Control-Allow-Origin': '*'
  })
  res.end(body)
  return true
}

function sendJson (res, status, payload) {
  const body = JSON.stringify(payload)
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET,POST,PUT,DELETE,OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type,X-Token'
  })
  res.end(body)
}

function readBody (req) {
  return new Promise((resolve, reject) => {
    let buf = ''
    req.on('data', chunk => {
      buf += chunk
      if (buf.length > 1e6) reject(new Error('请求体过大'))
    })
    req.on('end', () => {
      if (!buf.trim()) return resolve({})
      try { resolve(JSON.parse(buf)) } catch (e) { reject(new Error('请求体不是合法 JSON')) }
    })
    req.on('error', reject)
  })
}

async function route (method, pathname, query, body, headers = {}) {
  const q = Object.fromEntries(query.entries())
  const token = headers['x-token'] || q.token || ''

  // 账号与实名域（阶段 ④）
  if (method === 'POST' && pathname === '/api/user/login') return auth.loginUser(body)
  if (method === 'POST' && pathname === '/api/rider/login') return auth.loginRider(body)
  if (method === 'GET' && pathname === '/api/auth/me') return auth.me(token)
  if (method === 'POST' && pathname === '/api/rider/verify') return auth.submitVerify(body.riderId, body)
  if (method === 'GET' && pathname === '/api/rider/verify') return auth.getMyVerify(q.riderId)
  if (method === 'GET' && pathname === '/api/admin/verifications') return auth.listVerifications(q)
  let vm
  if (method === 'POST' && (vm = pathname.match(/^\/api\/admin\/verifications\/([^/]+)\/audit$/))) {
    return auth.auditVerify(decodeURIComponent(vm[1]), body.action, ADMIN_OPERATOR, body.remark || '')
  }

  if (method === 'GET' && pathname === '/') {
    return { service: 'errand-local-server', docs: '/api/health', dbPath }
  }
  if (method === 'GET' && pathname === '/api/health') {
    return { status: 'ok', time: new Date().toISOString(), orders: svc.listOrders().length }
  }

  // 计价 / 下单 / 订单查询
  if (method === 'POST' && pathname === '/api/pricing/quote') return svc.quotePreview(body)
  if (method === 'POST' && pathname === '/api/orders') return svc.createOrder(body)
  if (method === 'GET' && pathname === '/api/orders') return svc.listOrders(q)
  if (method === 'GET' && pathname === '/api/rider/pool') return svc.riderPool()
  if (method === 'GET' && pathname === '/api/rider/tasks') return svc.riderTasks(q.riderId)
  if (method === 'POST' && pathname === '/api/demo/reset') return svc.resetAll()

  // 管理域（阶段 ①）：后台看板 / 订单 / 分账流水 / 骑手 / 计价规则
  if (method === 'GET' && pathname === '/api/admin/dashboard') return admin.dashboard()
  if (method === 'GET' && pathname === '/api/admin/orders') return admin.adminOrders(q)
  if (method === 'GET' && pathname === '/api/admin/ledgers') return admin.adminLedgers(q)
  if (method === 'GET' && pathname === '/api/admin/riders') return admin.adminRiders()
  if (method === 'GET' && pathname === '/api/admin/pricing-rules') return admin.pricingRules()
  if (method === 'GET' && pathname === '/api/admin/withdrawals') return admin.adminWithdrawals(q)

  // 骑手钱包域（阶段 ②）
  if (method === 'GET' && pathname === '/api/rider/wallet') return wallet.getWallet(q.riderId)
  if (method === 'GET' && pathname === '/api/rider/income') return wallet.getIncome(q.riderId)
  if (method === 'GET' && pathname === '/api/rider/withdrawals') return wallet.listMyWithdrawals(q.riderId)
  if (method === 'POST' && pathname === '/api/rider/withdrawals') return wallet.applyWithdrawal(body.riderId, body)

  // 用户域（阶段 ③）：地址簿 CRUD + 订单评价
  if (method === 'GET' && pathname === '/api/user/addresses') return user.listAddresses(q.userId)
  if (method === 'POST' && pathname === '/api/user/addresses') return user.createAddress(body.userId, body)
  if (method === 'GET' && pathname === '/api/user/evaluations') return user.listMyEvaluations(q.userId)
  if (method === 'GET' && pathname === '/api/rider/evaluations') return user.listRiderEvaluations(q.riderId)
  // 反馈工单（用户售后 / 骑手异常）
  if (method === 'POST' && pathname === '/api/feedbacks') return feedback.submitFeedback(body)
  if (method === 'GET' && pathname === '/api/feedbacks') return feedback.listFeedbacks(q)
  if (method === 'GET' && pathname === '/api/admin/feedbacks') return feedback.listAllFeedbacks(q.status)

  let m
  if (method === 'POST' && (m = pathname.match(/^\/api\/admin\/feedbacks\/([^/]+)\/status$/))) {
    return feedback.updateFeedbackStatus(decodeURIComponent(m[1]), body)
  }
  if (method === 'GET' && (m = pathname.match(/^\/api\/user\/addresses\/([^/]+)$/))) {
    return user.getAddress(decodeURIComponent(m[1]), q.userId)
  }
  if (method === 'PUT' && (m = pathname.match(/^\/api\/user\/addresses\/([^/]+)$/))) {
    return user.updateAddress(decodeURIComponent(m[1]), body.userId, body)
  }
  if (method === 'DELETE' && (m = pathname.match(/^\/api\/user\/addresses\/([^/]+)$/))) {
    return user.deleteAddress(decodeURIComponent(m[1]), q.userId || body.userId)
  }
  if (method === 'POST' && (m = pathname.match(/^\/api\/orders\/([^/]+)\/evaluation$/))) {
    return user.submitEvaluation(decodeURIComponent(m[1]), body)
  }
  if (method === 'GET' && (m = pathname.match(/^\/api\/orders\/([^/]+)\/evaluation$/))) {
    return user.getEvaluation(decodeURIComponent(m[1]))
  }

  if (method === 'GET' && (m = pathname.match(/^\/api\/orders\/([^/]+)$/))) {
    return svc.getOrder(decodeURIComponent(m[1]))
  }
  // 骑手实时位置：配送体验增强，不参与状态机 / 金额 / 分账
  if (method === 'POST' && (m = pathname.match(/^\/api\/orders\/([^/]+)\/location$/))) {
    return location.reportLocation(decodeURIComponent(m[1]), body)
  }
  if (method === 'GET' && (m = pathname.match(/^\/api\/orders\/([^/]+)\/location$/))) {
    return location.getLocation(decodeURIComponent(m[1]))
  }
  if (method === 'POST' && (m = pathname.match(/^\/api\/orders\/([^/]+)\/transition$/))) {
    return svc.transition(decodeURIComponent(m[1]), body)
  }
  if (method === 'POST' && (m = pathname.match(/^\/api\/orders\/([^/]+)\/grab$/))) {
    // 骑手自主抢单需已实名（演示账号 demo-rider 视为已实名，保护既有验收流程）
    auth.assertRiderVerified(body.riderId)
    return svc.grab(decodeURIComponent(m[1]), body.riderId)
  }
  if (method === 'POST' && (m = pathname.match(/^\/api\/orders\/([^/]+)\/cancel$/))) {
    return svc.cancelOrder(decodeURIComponent(m[1]), body)
  }
  if (method === 'POST' && (m = pathname.match(/^\/api\/orders\/([^/]+)\/confirm$/))) {
    return svc.confirmOrder(decodeURIComponent(m[1]), body)
  }
  if (method === 'POST' && (m = pathname.match(/^\/api\/admin\/orders\/([^/]+)\/assign$/))) {
    return svc.adminAssign(decodeURIComponent(m[1]), body.riderId)
  }
  if (method === 'POST' && (m = pathname.match(/^\/api\/admin\/withdrawals\/([^/]+)\/audit$/))) {
    return admin.auditWithdrawal(decodeURIComponent(m[1]), body.action, ADMIN_OPERATOR, body.remark || '')
  }

  throw svc.httpError(404, `接口不存在：${method} ${pathname}`)
}

const server = http.createServer(async (req, res) => {
  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET,POST,PUT,DELETE,OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type,X-Token'
    })
    return res.end()
  }

  try {
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`)
    if (req.method === 'GET' && serveAdmin(res, url.pathname)) return
    const body = req.method === 'GET' ? {} : await readBody(req)
    const data = await route(req.method, url.pathname, url.searchParams, body, req.headers)
    sendJson(res, 200, { ok: true, data })
  } catch (e) {
    const status = e.status || 400
    if (status >= 500) console.error('[server]', e)
    sendJson(res, status, { ok: false, error: e.message })
  }
})

function lanAddresses () {
  const out = []
  for (const [name, list] of Object.entries(os.networkInterfaces())) {
    for (const n of list || []) {
      if ((n.family === 'IPv4' || n.family === 4) && !n.internal) {
        out.push(`http://${n.address}:${PORT}  (${name})`)
      }
    }
  }
  return out
}

server.listen(PORT, '0.0.0.0', () => {
  console.log(`[跑腿后端] 已启动：http://localhost:${PORT}`)
  console.log(`[跑腿后端] 数据文件：${dbPath}`)
  const lans = lanAddresses()
  if (lans.length) {
    console.log('[跑腿后端] 真机可用地址（填进小程序「我的 → 联调设置」，手机需同一 WiFi）：')
    lans.forEach(a => console.log('  ' + a))
  } else {
    console.log('[跑腿后端] 未检测到局域网 IPv4；真机联调请手动填写电脑 IP')
  }
  console.log('[跑腿后端] 接口：')
  console.log('  GET  /api/health                     健康检查')
  console.log('  POST /api/pricing/quote              计价 + 分账预览')
  console.log('  POST /api/orders                     下单（服务端固化金额快照）')
  console.log('  GET  /api/orders                     订单列表')
  console.log('  GET  /api/orders/:orderNo            订单详情')
  console.log('  POST /api/orders/:orderNo/transition  统一状态迁移')
  console.log('  POST /api/orders/:orderNo/grab        抢单（条件兜底）')
  console.log('  POST /api/orders/:orderNo/cancel      取消')
  console.log('  POST /api/orders/:orderNo/confirm     确认完成')
  console.log('  POST /api/admin/orders/:orderNo/assign 后台派单/改派')
  console.log('  GET  /api/rider/pool                 抢单大厅')
  console.log('  GET  /api/rider/tasks?riderId=        骑手任务')
  console.log('  POST /api/demo/reset                 清空演示数据')
  console.log('  --- 管理域 / 钱包域（B 路线） ---')
  console.log('  GET  /admin/                         管理后台（需先在 admin/ 构建）')
  console.log('  GET  /api/admin/dashboard            看板统计')
  console.log('  GET  /api/admin/orders               订单筛选')
  console.log('  GET  /api/admin/ledgers              分账流水')
  console.log('  GET  /api/admin/riders               骑手列表')
  console.log('  GET  /api/admin/pricing-rules        计价规则只读')
  console.log('  GET  /api/admin/withdrawals          提现申请列表')
  console.log('  POST /api/admin/withdrawals/:id/audit 提现审核')
  console.log('  GET  /api/rider/wallet?riderId=      骑手钱包（从分账派生）')
  console.log('  GET  /api/rider/income?riderId=      按单分账流水')
  console.log('  GET  /api/rider/withdrawals?riderId= 我的提现申请')
  console.log('  POST /api/rider/withdrawals          发起提现申请')
  console.log('  --- 用户域（阶段 ③） ---')
  console.log('  GET  /api/user/addresses?userId=     地址簿列表')
  console.log('  POST /api/user/addresses             新增地址')
  console.log('  PUT  /api/user/addresses/:id         编辑地址')
  console.log('  DELETE /api/user/addresses/:id       删除地址')
  console.log('  GET  /api/user/evaluations?userId=   我的评价')
  console.log('  GET  /api/orders/:no/evaluation      查看订单评价')
  console.log('  POST /api/orders/:no/evaluation      提交评价（仅已完成单、一单一评）')
  console.log('  --- 账号与实名域（阶段 ④） ---')
  console.log('  POST /api/user/login                 用户登录建档（模拟 openid）')
  console.log('  POST /api/rider/login                骑手登录建档')
  console.log('  GET  /api/auth/me                    恢复登录态（token via X-Token/query）')
  console.log('  POST /api/rider/verify               骑手提交实名')
  console.log('  GET  /api/rider/verify?riderId=      骑手实名状态')
  console.log('  GET  /api/admin/verifications        后台实名审核列表')
  console.log('  POST /api/admin/verifications/:id/audit 实名审核（通过/驳回）')
})
