# 校园跑腿小程序 · 后端

校园跑腿平台的服务端 + 管理后台。业务为纯自营「帮取送 / 帮送」（文件、物品），支持发布、抢单、取件、送达、确认完成与取消，含分账账本、骑手钱包与提现审核、地址簿、评价、反馈工单等能力。

- 前端（双小程序）仓库：https://github.com/Bestreatmethod/Campus-Errand-System_Frontend

## 技术栈

- **运行环境**：Node.js >= 18
- **HTTP 服务**：Node 原生 `http` 模块，零第三方依赖（`server/index.js`）
- **持久化**：JSON 文件 `server/data/db.json`（`server/src/store.js`，首次启动自动创建；接口边界见 `docs/schema.sql` / `docs/schema-mvp.sql`，可替换为 MySQL）
- **共享领域层**：`shared/domain/`（状态机 / 计价 / 分账 / 支付适配），由 `server` 直接引用，保证与前端口径一致
- **管理后台**：Vue 3 + Element Plus + Vite（`admin/`），由 server 同源托管在 `/admin/`

## 目录结构

```
.
├─ server/                  零依赖 HTTP 后端
│  ├─ index.js              入口与路由
│  └─ src/
│     ├─ order-service.js   订单创建、抢单、状态流转、计价/分账
│     ├─ auth-service.js    账号登录与骑手实名（本地模拟）
│     ├─ user-service.js    地址簿、评价
│     ├─ wallet-service.js  骑手钱包（由分账派生）与提现
│     ├─ admin-service.js   管理后台统计与派单改派
│     ├─ location-service.js 骑手位置上报/读取
│     ├─ feedback-service.js 用户售后 / 骑手异常反馈
│     └─ store.js           JSON 持久化（可替换）
├─ shared/domain/           订单状态机、计价、支付适配（前后端共用）
├─ admin/                   管理后台前端源码（Vue 3）
├─ scripts/
│  └─ verify-features.js    接口 / 流程回归验证脚本
└─ docs/
   ├─ P0-设计说明.md         需求、状态机、接口设计
   ├─ schema.sql             MySQL 完整表结构（25 表）
   └─ schema-mvp.sql         MySQL 首期精简表结构（12 表）
```

## 启动

```bash
cd server
npm start          # 默认 http://localhost:3000（监听 0.0.0.0）
```

- 首次启动自动创建空数据文件 `server/data/db.json`（`db.json` 不入库，请勿提交真实业务数据）
- 环境变量：
  - `PORT`：监听端口（默认 `3000`）
  - `ERRAND_DB_FILE`：指定数据文件路径（用于隔离测试，避免误清真实数据）

### 管理后台（可选）

```bash
cd admin && npm install && npm run build
# 随后访问 http://localhost:3000/admin/
```

后台当前无登录，固定操作员 `admin`；后端将 `admin/dist` 同源托管在 `/admin/`。

## 主要接口

统一响应：`{ ok, data, message }`（失败时 HTTP 状态码 + 错误信息）；受保护接口通过 `Authorization` 携带 token。

**健康检查**

- `GET /api/health`

**账号与实名**

- `POST /api/user/login`、`POST /api/rider/login`
- `GET /api/auth/me`
- `POST /api/rider/verify`、`GET /api/rider/verify`
- `GET /api/admin/verifications`、`POST /api/admin/verifications/:id/audit`

**订单**

- `POST /api/pricing/quote`（计价预览）
- `POST /api/orders`（下单）、`GET /api/orders`（列表/详情查询）
- `GET /api/orders/:orderNo`
- `POST /api/orders/:orderNo/grab`（骑手抢单）
- `POST /api/orders/:orderNo/transition`（通用状态流转）
- `POST /api/orders/:orderNo/cancel`、`POST /api/orders/:orderNo/confirm`
- `POST /api/orders/:orderNo/location`、`GET /api/orders/:orderNo/location`
- `POST /api/orders/:orderNo/evaluation`、`GET /api/orders/:orderNo/evaluation`

**骑手**

- `GET /api/rider/pool`（抢单池）、`GET /api/rider/tasks`
- `GET /api/rider/wallet`、`GET /api/rider/income`
- `GET /api/rider/withdrawals`、`POST /api/rider/withdrawals`
- `GET /api/rider/evaluations`

**用户**

- `GET/POST /api/user/addresses`、`PUT/DELETE /api/user/addresses/:id`
- `GET /api/user/evaluations`
- `POST/GET /api/feedbacks`

**管理后台**

- `GET /api/admin/dashboard`、`/api/admin/orders`、`/api/admin/ledgers`、`/api/admin/riders`
- `GET /api/admin/pricing-rules`、`/api/admin/withdrawals`、`/api/admin/feedbacks`
- `POST /api/admin/orders/:orderNo/assign`（派单/改派）
- `POST /api/admin/withdrawals/:id/audit`
- `POST /api/admin/feedbacks/:id/status`

**演示数据**

- `POST /api/demo/reset`（清空当前数据文件，仅用于测试）

## 状态机

状态定义与合法流转在 `shared/domain/order-status.js` 集中维护：

```
PENDING 待接单 → ACCEPTED 已接单 → PICKED 配送中 → DELIVERED 已送达 → COMPLETED 已完成
PENDING → CANCELLED 已取消（未接单）；ACCEPTED → CANCELLED（已接单，部分退款）
```

每次状态变更写入 `order_status_log`，非法流转会被 `assertTransition` 拒绝；金额快照与分账账本在下单时一次生成，退款用负数冲账。

## 验证脚本

```bash
# 建议用隔离数据文件与独立端口，避免影响真实数据
cd server
ERRAND_DB_FILE="$(pwd)/data/verify.json" PORT=3100 npm start

# 另开终端
VERIFY_BASE=http://localhost:3100 node scripts/verify-features.js
```

> ⚠️ 脚本末尾会调用 `/api/demo/reset` 清空数据，**请勿对真实数据文件或正在使用的服务运行**。务必通过 `ERRAND_DB_FILE` 指向隔离文件。

## 说明与限制

- **认证为本地演示级**：稳定 `deviceId` → 模拟 openid 自动建档，HMAC 签名 token；真实微信登录（`code2session`）的替换点在 `server/src/auth-service.js` 的 `codeToOpenid()`。
- **支付为模拟**：`shared/domain/payment.js` 的 `MockPaymentProvider`，未接真实微信支付。
- **存储为本地 JSON**：未接 MySQL / Redis / 消息队列；`docs/schema.sql` 为切 MySQL 提供的 DDL。
- **地图/位置**：骑手位置内嵌在订单中（`riderLocation`），仅当前接单骑手在配送中可写。
