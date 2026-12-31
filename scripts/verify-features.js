/**
 * B 路线（① 管理后台 + ② 骑手收益与提现）端到端验证。
 *
 * 用法：
 *   cd server && PORT=3100 npm start        （单独端口，避免影响用户正在用的 3000）
 *   VERIFY_BASE=http://localhost:3100 node scripts/verify-features.js
 *
 * 覆盖：下单完成 → 钱包派生 → 提现申请 → 审核 / 标记打款 → 余额变化 →
 *       超额与低于最小额被拒 → 看板 / 骑手 / 分账流水统计 → 派单改派 → /admin/ 静态托管。
 * 全程真实 HTTP，不 mock 业务层；数据在末尾清空。
 */
const BASE = process.env.VERIFY_BASE || 'http://localhost:3000'
const rows = []
let failed = 0

function check (name, ok, extra = '') {
  rows.push({ name, ok: !!ok })
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? '  — ' + extra : ''}`)
}

async function call (method, path, body) {
  const res = await fetch(BASE + path, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body)
  })
  const json = await res.json()
  return { status: res.status, ...json }
}
const get = p => call('GET', p)
const post = (p, b) => call('POST', p, b ?? {})
const put = (p, b) => call('PUT', p, b ?? {})
const del = p => call('DELETE', p)

try {
  const health = await get('/api/health')
  check('后端健康', health.ok && health.data.status === 'ok', `${health.status}`)
  if (!health.ok) throw new Error('后端未就绪')

  await post('/api/demo/reset')
  const form = {
    pickupAddress: '图书馆南门', deliveryAddress: '教学楼 A 座 301',
    distanceKm: 2.5, weightKg: 0.5, tipYuan: 0, couponYuan: 0,
    goodsType: '文件', taskType: 'send'
  }
  const created = (await post('/api/orders', form)).data
  const no = created.orderNo
  check('下单成功并固化金额快照', created.status === 'PENDING' && created.snapshot.payAmount === 5,
    `${no} 实付 ${created.snapshot.payAmount}`)

  const before = (await get('/api/rider/wallet?riderId=demo-rider')).data
  check('未完成订单不计入收益', before.totalIncome === 0 && before.available === 0,
    `累计 ${before.totalIncome}`)

  await post(`/api/orders/${no}/grab`, { riderId: 'demo-rider' })
  await post(`/api/orders/${no}/transition`, { to: 'PICKED', action: 'PICK', operatorId: 'demo-rider' })
  await post(`/api/orders/${no}/transition`, { to: 'DELIVERED', action: 'DELIVER', operatorId: 'demo-rider' })
  const done = (await post(`/api/orders/${no}/confirm`, {})).data
  check('订单完成', done.status === 'COMPLETED' && done.statusLogs.length === 5)

  const wallet = (await get('/api/rider/wallet?riderId=demo-rider')).data
  check('钱包从分账账本派生收益', wallet.totalIncome === 4 && wallet.available === 4 && wallet.flows.length === 1,
    `累计 ${wallet.totalIncome} / 可提现 ${wallet.available} / 流水 ${wallet.flows.length}`)
  check('流水带订单上下文', wallet.flows[0]?.orderNo === no && !!wallet.flows[0]?.completedAt,
    `${wallet.flows[0]?.orderNo} / ${wallet.flows[0]?.completedAt}`)
  check('流水金额单位为元（与累计收益一致）', wallet.flows[0]?.amount === wallet.totalIncome && wallet.flows[0]?.amount === 4,
    `流水 ${wallet.flows[0]?.amount} / 累计 ${wallet.totalIncome}`)

  const tooBig = await post('/api/rider/withdrawals', { riderId: 'demo-rider', amount: 5 })
  check('超额提现被拒', tooBig.status === 400 && /余额不足/.test(tooBig.error || ''), tooBig.error)
  const tooSmall = await post('/api/rider/withdrawals', { riderId: 'demo-rider', amount: 0.5 })
  check('低于最小提现额被拒', tooSmall.status === 400 && /最低提现/.test(tooSmall.error || ''), tooSmall.error)

  const applied = (await post('/api/rider/withdrawals', { riderId: 'demo-rider', amount: 3 })).data
  check('发起提现申请 → PENDING', applied.status === 'PENDING' && applied.amount === 3, applied.id)
  const frozenWallet = (await get('/api/rider/wallet?riderId=demo-rider')).data
  check('申请后金额冻结', frozenWallet.frozen === 3 && frozenWallet.available === 1,
    `冻结 ${frozenWallet.frozen} / 可用 ${frozenWallet.available}`)
  const mine = (await get('/api/rider/withdrawals?riderId=demo-rider')).data
  check('骑手端可查到自己的申请', mine.length === 1 && mine[0].id === applied.id)

  const dash = (await get('/api/admin/dashboard')).data
  check('看板统计正确', dash.orderTotal === 1 && dash.statusCounts.COMPLETED === 1 && dash.totalPay === 5 &&
    dash.riderIncome === 4 && dash.platformIncome === 1 && dash.pendingWithdrawalCount === 1,
  `订单 ${dash.orderTotal} / 实付 ${dash.totalPay} / 骑手 ${dash.riderIncome} / 待审 ${dash.pendingWithdrawalCount}`)

  const approved = (await post(`/api/admin/withdrawals/${applied.id}/audit`, { action: 'APPROVE', operatorId: 'admin' })).data
  check('审核通过 → APPROVED', approved.status === 'APPROVED' && approved.operatorId === 'admin')
  const afterApprove = (await get('/api/rider/wallet?riderId=demo-rider')).data
  check('通过后仍冻结（未打款）', afterApprove.frozen === 3 && afterApprove.withdrawn === 0 && afterApprove.available === 1)

  const paid = (await post(`/api/admin/withdrawals/${applied.id}/audit`, { action: 'MARK_PAID' })).data
  check('标记已线下打款 → PAID', paid.status === 'PAID' && paid.payChannel === 'OFFLINE' && !!paid.paidAt)
  const afterPaid = (await get('/api/rider/wallet?riderId=demo-rider')).data
  check('打款后余额正确', afterPaid.withdrawn === 3 && afterPaid.frozen === 0 && afterPaid.available === 1,
    `已提现 ${afterPaid.withdrawn} / 可用 ${afterPaid.available}`)

  const rejectTarget = (await post('/api/rider/withdrawals', { riderId: 'demo-rider', amount: 1 })).data
  const rejected = (await post(`/api/admin/withdrawals/${rejectTarget.id}/audit`, { action: 'REJECT', remark: '测试驳回' })).data
  const afterReject = (await get('/api/rider/wallet?riderId=demo-rider')).data
  check('驳回释放冻结金额', rejected.status === 'REJECTED' && afterReject.frozen === 0 && afterReject.available === 1)

  const riders = (await get('/api/admin/riders')).data
  check('骑手列表从订单派生', riders.length === 1 && riders[0].riderId === 'demo-rider' &&
    riders[0].orderCount === 1 && riders[0].income === 4 && riders[0].withdrawn === 3,
  `${riders.length} 人 / 收益 ${riders[0]?.income}`)
  const ledgers = (await get('/api/admin/ledgers')).data
  check('分账流水摊平', ledgers.length === 2 && ledgers.some(l => l.partyType === 'RIDER') &&
    ledgers.some(l => l.partyType === 'PLATFORM'))
  const rules = (await get('/api/admin/pricing-rules')).data
  check('计价规则只读', rules.pricing.baseFee === 5 && rules.pricing.maxWeightKg === 20 && rules.split.riderSplitRate === 0.8 &&
    rules.split.realMoney === false)
  const filtered = (await get('/api/admin/orders?status=CANCELLED')).data
  const searched = (await get(`/api/admin/orders?keyword=${encodeURIComponent(no)}`)).data
  check('订单筛选 / 关键字查询', filtered.length === 0 && searched.length === 1)

  const second = (await post('/api/orders', form)).data
  await post(`/api/admin/orders/${second.orderNo}/assign`, { riderId: 'rider-X' })
  const reassigned = (await post(`/api/admin/orders/${second.orderNo}/assign`, { riderId: 'rider-Y' })).data
  check('后台派单 + 改派新增 rider_task',
    reassigned.status === 'ACCEPTED' && reassigned.riderId === 'rider-Y' &&
    reassigned.riderTasks.length === 2 && reassigned.statusLogs.length === 3,
  `状态 ${reassigned.status} / 任务 ${reassigned.riderTasks.length} 条`)

  const htmlRes = await fetch(BASE + '/admin/')
  const html = await htmlRes.text()
  check('管理后台静态托管 /admin/', htmlRes.status === 200 && /<div id="app">/.test(html), `${htmlRes.status}`)
  const asset = html.match(/\/admin\/assets\/[^"']+\.js/)
  if (asset) {
    const assetRes = await fetch(BASE + asset[0])
    check('后台 JS 资产可访问', assetRes.status === 200 && /javascript/.test(assetRes.headers.get('content-type') || ''),
      `${assetRes.status} ${assetRes.headers.get('content-type')}`)
  } else {
    check('后台 JS 资产可访问', false, 'index.html 未找到 assets/*.js（是否执行 npm run build？）')
  }
  // fetch 会先规范化 URL 路径，这里用编码后的点段请求，确认不会落到后台源码
  const traversal = await fetch(BASE + '/admin/%2e%2e/%2e%2e/server/index.js')
  const traversalBody = await traversal.text()
  check('静态路径穿越被拦截', !/import http/.test(traversalBody), `HTTP ${traversal.status}`)

  // ============ 阶段 ③：用户地址簿 CRUD ============
  const addr1 = (await post('/api/user/addresses', {
    userId: 'demo-user', label: '家', contact: '张三', phone: '13800138000',
    address: '宿舍 3 栋', detail: '201', isDefault: true
  })).data
  check('新增地址（首个自动默认）', addr1.id === 'AD000001' && addr1.isDefault === true, `${addr1.id}`)
  const addr2 = (await post('/api/user/addresses', {
    userId: 'demo-user', label: '学校', contact: '张三', phone: '13800138000',
    address: '教学楼 A 座', isDefault: true
  })).data
  const addrList = (await get('/api/user/addresses?userId=demo-user')).data
  check('默认地址全账户唯一', addr2.isDefault === true && addrList.filter(a => a.isDefault).length === 1 &&
    addrList.find(a => a.id === addr1.id).isDefault === false, `默认 ${addrList.filter(a => a.isDefault).length} 条`)
  const addrGot = (await get(`/api/user/addresses/${addr1.id}?userId=demo-user`)).data
  check('查询单条地址', addrGot.id === addr1.id && addrGot.contact === '张三')
  const addrUpdated = (await put(`/api/user/addresses/${addr1.id}`, {
    userId: 'demo-user', contact: '李四', isDefault: true
  })).data
  const listAfterPut = (await get('/api/user/addresses?userId=demo-user')).data
  check('编辑地址并切换默认', addrUpdated.contact === '李四' && addrUpdated.isDefault === true &&
    listAfterPut.filter(a => a.isDefault).length === 1, `默认 ${listAfterPut.filter(a => a.isDefault).length} 条`)
  const badPhone = await post('/api/user/addresses', {
    userId: 'demo-user', contact: 'x', phone: '123', address: 'y'
  })
  check('非法手机号被拒', badPhone.status === 400, `HTTP ${badPhone.status}`)
  await del(`/api/user/addresses/${addrUpdated.id}?userId=demo-user`)
  const listAfterDel = (await get('/api/user/addresses?userId=demo-user')).data
  check('删除默认地址后自动补默认', listAfterDel.length === 1 && listAfterDel[0].isDefault === true,
    `剩 ${listAfterDel.length} 条`)

  // ============ 阶段 ③：订单评价 ============
  // no = 已完成单（可评价）；second.orderNo = 派单后 ACCEPTED（未完成，不可评价）
  const pendingEval = await post(`/api/orders/${second.orderNo}/evaluation`, { rating: 5, content: '很好' })
  check('未完成订单不可评价', pendingEval.status === 400, `HTTP ${pendingEval.status}`)
  const badRating = await post(`/api/orders/${no}/evaluation`, { rating: 9 })
  check('非法评分被拒', badRating.status === 400, `HTTP ${badRating.status}`)
  const eval1 = (await post(`/api/orders/${no}/evaluation`, {
    rating: 5, content: '准时送达', tags: ['准时送达']
  })).data
  check('已完成订单可评价', eval1.id === 'EV000001' && eval1.rating === 5 && eval1.riderId === 'demo-rider', `${eval1.id}`)
  const evalDup = await post(`/api/orders/${no}/evaluation`, { rating: 3, content: '再评' })
  check('一单一评（重复被拒）', evalDup.status === 409, `HTTP ${evalDup.status}`)
  const evalGot = (await get(`/api/orders/${no}/evaluation`)).data
  const myEvals = (await get('/api/user/evaluations?userId=demo-user')).data
  check('评价可查看且进我的列表', evalGot.orderNo === no && myEvals.length === 1 && myEvals[0].orderNo === no)
  const doneSnapshot = (await get(`/api/orders/${no}`)).data
  check('评价不改动订单状态与金额', doneSnapshot.status === 'COMPLETED' &&
    doneSnapshot.snapshot.payAmount === 5 && doneSnapshot.statusLogs.length === 5)

  // ============ 阶段 ④：账号登录建档 + 骑手实名 ============
  const uA = (await post('/api/user/login', { code: 'device-A', nickname: '用户甲', mobile: '13800138001' })).data
  check('用户登录自动建档', /^U\d{6}$/.test(uA.user.userId) && uA.user.nickname === '用户甲' && !!uA.token, uA.user.userId)
  const uA2 = (await post('/api/user/login', { code: 'device-A' })).data
  check('同设备重复登录身份不变（幂等）', uA2.user.userId === uA.user.userId, `${uA.user.userId} / ${uA2.user.userId}`)
  const uB = (await post('/api/user/login', { code: 'device-B', nickname: '用户乙' })).data
  check('不同设备生成不同身份', uB.user.userId !== uA.user.userId, `${uA.user.userId} vs ${uB.user.userId}`)
  const meA = (await get('/api/auth/me?token=' + encodeURIComponent(uA.token))).data
  check('token 可恢复登录态', meA.type === 'user' && meA.profile.userId === uA.user.userId)
  const badToken = await get('/api/auth/me?token=garbage')
  check('非法 token 被拒', badToken.status === 401, `HTTP ${badToken.status}`)

  // 身份隔离：用户甲的地址不出现在用户乙的列表
  await post('/api/user/addresses', { userId: uA.user.userId, contact: '甲', phone: '13800138001', address: '甲的家' })
  const addrOfB = (await get(`/api/user/addresses?userId=${uB.user.userId}`)).data
  const addrOfA = (await get(`/api/user/addresses?userId=${uA.user.userId}`)).data
  check('地址簿按身份隔离', addrOfA.length === 1 && addrOfB.length === 0, `甲 ${addrOfA.length} / 乙 ${addrOfB.length}`)

  const rA = (await post('/api/rider/login', { code: 'rider-device-A', mobile: '13900139001' })).data
  check('骑手登录自动建档（默认待审）', /^R\d{6}$/.test(rA.rider.riderId) && rA.rider.verifyStatus === 0,
    `${rA.rider.riderId} 实名状态 ${rA.rider.verifyStatus}`)

  // 未实名骑手抢单被拒：造一张新 PENDING 单
  const freshOrder = (await post('/api/orders', form)).data
  const grabUnverified = await post(`/api/orders/${freshOrder.orderNo}/grab`, { riderId: rA.rider.riderId })
  check('未实名骑手抢单被拒', grabUnverified.status === 403 && /实名/.test(grabUnverified.error || ''), grabUnverified.error)

  const vRec = (await post('/api/rider/verify', {
    riderId: rA.rider.riderId, realName: '骑手甲', idCardNo: '110101199001011234', idCardFront: 'url-front'
  })).data
  check('骑手提交实名 → 待审记录', /^VR\d{6}$/.test(vRec.id) && vRec.verifyStatus === 0, vRec.id)
  const verifyList = (await get('/api/admin/verifications?status=0')).data
  check('后台实名审核列表可见', verifyList.some(v => v.id === vRec.id && v.riderId === rA.rider.riderId))
  const verified = (await post(`/api/admin/verifications/${vRec.id}/audit`, { action: 'APPROVE' })).data
  check('后台通过实名 → APPROVED', verified.verifyStatus === 1 && verified.operatorId === 'admin')
  const myVerify = (await get(`/api/rider/verify?riderId=${rA.rider.riderId}`)).data
  check('骑手可查自己的实名状态', myVerify.verifyStatus === 1 && myVerify.records.length === 1)
  const grabOk = await post(`/api/orders/${freshOrder.orderNo}/grab`, { riderId: rA.rider.riderId })
  check('实名通过后可以抢单', grabOk.status === 200 && grabOk.data.riderId === rA.rider.riderId)

  // demo 骑手兼容：仍可抢单（保护既有验收流程）
  const demoOrder = (await post('/api/orders', form)).data
  const demoGrab = await post(`/api/orders/${demoOrder.orderNo}/grab`, { riderId: 'demo-rider' })
  check('演示骑手 demo-rider 仍可抢单（兼容）', demoGrab.status === 200)

  // 实名驳回 → 可重新提交
  const rB = (await post('/api/rider/login', { code: 'rider-device-B' })).data
  await post('/api/rider/verify', { riderId: rB.rider.riderId, realName: '骑手乙', idCardNo: 'X001' })
  const recB = (await get(`/api/rider/verify?riderId=${rB.rider.riderId}`)).data.records[0]
  await post(`/api/admin/verifications/${recB.id}/audit`, { action: 'REJECT', remark: '证件模糊' })
  const resubmit = await post('/api/rider/verify', { riderId: rB.rider.riderId, realName: '骑手乙', idCardNo: 'X002' })
  check('实名驳回后可重新提交', resubmit.status === 200 && resubmit.data.verifyStatus === 0, resubmit.data?.id)

  // 距离自动计算 + 阶梯计价：坐标齐全时服务端重算距离，不盲信前端传值
  const coordForm = {
    ...form,
    pickupLng: 116.397, pickupLat: 39.908,   // 北京天安门附近
    deliveryLng: 116.508, deliveryLat: 39.908, // 向东约 9.6km
    distanceKm: 0.1 // 前端故意传极小值，服务端应据坐标重算覆盖
  }
  const coordOrder = (await post('/api/orders', coordForm)).data
  check('坐标齐全时服务端重算距离（不盲信前端）', coordOrder.distanceKm > 8 && coordOrder.distanceKm < 11,
    `落库距离 ${coordOrder.distanceKm}km`)
  check('阶梯加价随重算距离生效', coordOrder.snapshot.payAmount > 5,
    `实付 ¥${coordOrder.snapshot.payAmount}（基础¥5 + 距离费）`)
  check('距离费进入金额明细', coordOrder.snapshot.items.some(i => i.itemCode === 'DISTANCE_FEE'))

  await post('/api/demo/reset')
  console.log('\n演示数据已清空')
} catch (e) {
  check('脚本执行异常', false, e.stack || e.message)
}

console.log(`\n汇总：${rows.length - failed}/${rows.length} 通过`)
if (failed) process.exit(1)
