-- ============================================================
-- 跑腿小程序 · MVP 数据库 DDL（业务必需表 · 与后端对齐版）
-- 生成：2026-11-25 · 依据用户 2026-11-25 拍板「只实现业务必需表，保持派生设计」
-- 配套：docs/上线部署方案.md §4 / PROGRESS.md §27
--
-- 与原 schema.sql 的关系：
--   原文件是 P0 完整设计基线（25 张表），保留不动；
--   本文件是「实际要落地的最小集」，按后端 store.js 的 10 个集合 + 订单内嵌结构对齐。
--   关键对齐：ID 用 VARCHAR（后端是 U000001/R000001/E... 字符串，不是自增数字）、
--             坐标可空（后端地址手填、经纬度为 null）、评价字段 rating+tags。
-- ============================================================

SET NAMES utf8mb4;
SET FOREIGN_KEY_CHECKS = 0;

-- ------------------------------------------------------------
-- 表清单（12 张必需表 = 后端 7 集合 + 订单拆出的 5 张子表）
--
-- 保留：app_user / user_address / rider / rider_verify_record /
--       errand_order / order_amount_detail / order_split_rule_snapshot /
--       order_split_ledger / order_status_log / rider_task /
--       withdrawal_apply / evaluation
--
-- 删除（原 25 表中的 13 张，理由见 docs/上线部署方案.md §4）：
--   coupon, user_coupon        —— 首期无优惠券/促销
--   wallet_account, wallet_flow —— 钱包从 splitLedger 派生，不落表（保留派生口径）
--   settlement, settlement_item —— 人工审核手动打款，无结算单流程
--   order_attachment           —— 取送凭证/对象存储，未实现
--   notification               —— 站内消息/订阅消息，未实现
--   admin_user, admin_role, admin_user_role —— 后台首期无登录（固定 admin）
--   pricing_rule, split_rule   —— 规则当前固化在 shared/domain/pricing.js，快照随订单存储，不单独建表
-- ------------------------------------------------------------

-- 1. 用户  ← 后端集合 users
CREATE TABLE `app_user` (
  `id`          VARCHAR(20)  NOT NULL COMMENT '业务ID，如 U000001（应用层序列生成）',
  `openid`      VARCHAR(64)  NOT NULL COMMENT '微信 openid / 本地模拟 openid',
  `unionid`     VARCHAR(64)  DEFAULT NULL,
  `mobile`      VARCHAR(20)  DEFAULT NULL,
  `nickname`    VARCHAR(64)  DEFAULT NULL,
  `avatar`      VARCHAR(255) DEFAULT NULL,
  `balance`     DECIMAL(10,2) NOT NULL DEFAULT 0.00,
  `status`      TINYINT      NOT NULL DEFAULT 1 COMMENT '1正常 0禁用',
  `created_at`  DATETIME     NOT NULL,
  `updated_at`  DATETIME     NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_openid` (`openid`),
  KEY `idx_mobile` (`mobile`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='用户';

-- 2. 用户地址簿  ← 后端集合 addresses
CREATE TABLE `user_address` (
  `id`            VARCHAR(20)  NOT NULL COMMENT '如 AD000001',
  `user_id`       VARCHAR(20)  NOT NULL,
  `label`         VARCHAR(32)  DEFAULT NULL COMMENT '标签：家/学校/公司',
  `contact`       VARCHAR(32)  NOT NULL COMMENT '联系人',
  `phone`         VARCHAR(20)  NOT NULL,
  `address`       VARCHAR(255) NOT NULL,
  `detail`        VARCHAR(128) DEFAULT NULL COMMENT '门牌号补充',
  `lng`           DECIMAL(10,6) DEFAULT NULL COMMENT 'gcj02 经度，手填地址时可为 NULL',
  `lat`           DECIMAL(10,6) DEFAULT NULL COMMENT 'gcj02 纬度，手填地址时可为 NULL',
  `is_default`    TINYINT      NOT NULL DEFAULT 0,
  `created_at`    DATETIME     NOT NULL,
  `updated_at`    DATETIME     NOT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_user` (`user_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='用户地址簿（默认唯一，应用层保证）';

-- 3. 骑手  ← 后端集合 riders
CREATE TABLE `rider` (
  `id`            VARCHAR(20)  NOT NULL COMMENT '如 R000001 / demo-rider',
  `openid`        VARCHAR(64)  DEFAULT NULL,
  `mobile`        VARCHAR(20)  DEFAULT NULL,
  `real_name`     VARCHAR(32)  DEFAULT NULL,
  `id_card_no`    VARCHAR(128) DEFAULT NULL COMMENT '证件号，加密存储',
  `verify_status` TINYINT      NOT NULL DEFAULT 0 COMMENT '0待审 1通过 2驳回',
  `work_status`   TINYINT      NOT NULL DEFAULT 0 COMMENT '0离线 1空闲 2配送中',
  `balance`       DECIMAL(10,2) NOT NULL DEFAULT 0.00 COMMENT '展示用，权威值从分账账本派生',
  `deposit`       DECIMAL(10,2) NOT NULL DEFAULT 0.00,
  `rating`        DECIMAL(3,2) NOT NULL DEFAULT 5.00,
  `status`        TINYINT      NOT NULL DEFAULT 1,
  `created_at`    DATETIME     NOT NULL,
  `updated_at`    DATETIME     NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_mobile` (`mobile`),
  KEY `idx_work_status` (`work_status`,`verify_status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='骑手（无排班字段）';

-- 4. 骑手实名记录  ← 后端集合 verifyRecords
CREATE TABLE `rider_verify_record` (
  `id`            VARCHAR(20)  NOT NULL COMMENT '如 VR000001',
  `rider_id`      VARCHAR(20)  NOT NULL,
  `real_name`     VARCHAR(32)  DEFAULT NULL,
  `id_card_no`    VARCHAR(128) DEFAULT NULL COMMENT '加密存储',
  `id_card_front` VARCHAR(255) DEFAULT NULL COMMENT '对象存储 URL（当前手填，上线前补真实上传）',
  `id_card_back`  VARCHAR(255) DEFAULT NULL,
  `verify_status` TINYINT      NOT NULL DEFAULT 0,
  `remark`        VARCHAR(255) DEFAULT NULL,
  `operator_id`   VARCHAR(20)  DEFAULT NULL,
  `created_at`    DATETIME     NOT NULL,
  `audited_at`    DATETIME     DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_rider` (`rider_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='骑手实名认证记录';

-- 5. 订单主表  ← 后端集合 orders（金额快照一次生成，全链路不重算）
CREATE TABLE `errand_order` (
  `order_no`        VARCHAR(32)  NOT NULL COMMENT '业务单号，如 E202611241702220006',
  `user_id`         VARCHAR(20)  NOT NULL,
  `rider_id`        VARCHAR(20)  DEFAULT NULL COMMENT '当前骑手，可为空',
  `task_type`       VARCHAR(16)  NOT NULL COMMENT 'send 帮送 / pick 帮取送',
  `status`          VARCHAR(16)  NOT NULL COMMENT 'PENDING/ACCEPTED/PICKED/DELIVERED/COMPLETED/CANCELLED',
  `pickup_address`  VARCHAR(255) NOT NULL,
  `pickup_lng`      DECIMAL(10,6) DEFAULT NULL COMMENT '手填地址时可为 NULL',
  `pickup_lat`      DECIMAL(10,6) DEFAULT NULL,
  `delivery_address` VARCHAR(255) NOT NULL,
  `delivery_lng`    DECIMAL(10,6) DEFAULT NULL,
  `delivery_lat`    DECIMAL(10,6) DEFAULT NULL,
  `distance_km`     DECIMAL(8,2)  NOT NULL DEFAULT 0.00,
  `goods_type`      VARCHAR(32)  NOT NULL,
  `weight_kg`       DECIMAL(6,2)  NOT NULL DEFAULT 0.00 COMMENT '后端字段 weightKg',
  `remark`          VARCHAR(255) DEFAULT NULL,
  -- 金额快照（来自 orders[].snapshot）
  `gross_amount`    DECIMAL(10,2) NOT NULL,
  `coupon_amount`   DECIMAL(10,2) NOT NULL DEFAULT 0.00,
  `pay_amount`      DECIMAL(10,2) NOT NULL COMMENT '用户实付，全链路引用',
  `delivery_fee`    DECIMAL(10,2) NOT NULL,
  `distance_fee`    DECIMAL(10,2) NOT NULL DEFAULT 0.00,
  `night_fee`       DECIMAL(10,2) NOT NULL DEFAULT 0.00,
  `goods_fee`       DECIMAL(10,2) NOT NULL DEFAULT 0.00,
  `tip_amount`      DECIMAL(10,2) NOT NULL DEFAULT 0.00,
  `split_basis`     DECIMAL(10,2) NOT NULL,
  `rider_income`    DECIMAL(10,2) NOT NULL,
  `platform_amount` DECIMAL(10,2) NOT NULL COMMENT '平台配平项',
  `pricing_rule_version` VARCHAR(32) NOT NULL,
  `split_rule_version`   VARCHAR(32) NOT NULL,
  -- 支付结果快照（来自 orders[].payment，首期 MOCK）
  `pay_channel`     VARCHAR(24)  DEFAULT NULL COMMENT 'MOCK / WECHAT_PAY',
  `transaction_id`  VARCHAR(64)  DEFAULT NULL,
  `is_real_money`   TINYINT      NOT NULL DEFAULT 0,
  -- 关键节点
  `paid_at`         DATETIME     DEFAULT NULL,
  `accepted_at`     DATETIME     DEFAULT NULL,
  `picked_at`       DATETIME     DEFAULT NULL,
  `delivered_at`    DATETIME     DEFAULT NULL,
  `completed_at`    DATETIME     DEFAULT NULL,
  `cancelled_at`    DATETIME     DEFAULT NULL,
  `created_at`      DATETIME     NOT NULL,
  PRIMARY KEY (`order_no`),
  KEY `idx_user` (`user_id`,`created_at`),
  KEY `idx_rider` (`rider_id`,`status`),
  KEY `idx_status_created` (`status`,`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='订单主表（快照字段与后端 orders[].snapshot 一一对应）';

-- 6. 订单费用明细  ← 后端 orders[].snapshot.items[]（拆表）
CREATE TABLE `order_amount_detail` (
  `id`          BIGINT       NOT NULL AUTO_INCREMENT,
  `order_no`    VARCHAR(32)  NOT NULL,
  `item_code`   VARCHAR(32)  NOT NULL COMMENT 'BASE_FEE/DISTANCE_FEE/NIGHT_FEE/GOODS_FEE/TIP/COUPON',
  `item_name`   VARCHAR(64)  NOT NULL,
  `direction`   TINYINT      NOT NULL COMMENT '1 加项 / -1 减项',
  `amount`      DECIMAL(10,2) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_order_item` (`order_no`,`item_code`),
  KEY `idx_order` (`order_no`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='订单费用明细快照';

-- 7. 订单分账规则快照  ← 后端 orders[].splitRuleSnapshot（拆表，随订单固化）
CREATE TABLE `order_split_rule_snapshot` (
  `id`                  BIGINT      NOT NULL AUTO_INCREMENT,
  `order_no`            VARCHAR(32) NOT NULL,
  `rule_version`        VARCHAR(32) NOT NULL COMMENT '如 SPLIT_V1',
  `rider_split_rate`    DECIMAL(5,4) NOT NULL COMMENT '如 0.8000',
  `platform_split_rate` DECIMAL(5,4) NOT NULL,
  `split_basis_type`    VARCHAR(32) NOT NULL,
  `tip_to_rider`        TINYINT     NOT NULL DEFAULT 1,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_order` (`order_no`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='订单分账规则快照（下单时固化，不单独建规则表）';

-- 8. 订单分账账本  ← 后端 orders[].splitLedger[]（拆表，核心：订单分账建模）
CREATE TABLE `order_split_ledger` (
  `id`                  BIGINT      NOT NULL AUTO_INCREMENT,
  `order_no`            VARCHAR(32) NOT NULL,
  `party_type`          VARCHAR(24) NOT NULL COMMENT 'PLATFORM / RIDER',
  `party_id`            VARCHAR(20) DEFAULT NULL COMMENT '骑手ID（平台方可空）',
  `split_basis`         DECIMAL(10,2) NOT NULL,
  `split_rate`          DECIMAL(5,4) DEFAULT NULL COMMENT '平台配平项可为 NULL',
  `amount`              DECIMAL(10,2) NOT NULL COMMENT '可为负（退款冲账 direction=-1）',
  `direction`           TINYINT     NOT NULL DEFAULT 1,
  `settlement_status`   VARCHAR(16) NOT NULL DEFAULT 'PENDING' COMMENT 'PENDING/SETTLABLE/SETTLED/REVERSED',
  `settlement_id`       BIGINT      DEFAULT NULL,
  `refund_of_ledger_id` BIGINT      DEFAULT NULL COMMENT '冲账指向原记录',
  `remark`              VARCHAR(255) DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_order` (`order_no`),
  KEY `idx_party` (`party_type`,`party_id`,`settlement_status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='订单分账账本（钱包由此派生，不建 wallet 表）';

-- 账平约束（应用层校验）：SUM(amount where direction=1) = pay_amount
-- 退款以 direction=-1 追加冲账记录，不删改原记录。

-- 9. 订单状态日志  ← 后端 orders[].statusLogs[]（拆表，每次迁移必写）
CREATE TABLE `order_status_log` (
  `id`            BIGINT      NOT NULL AUTO_INCREMENT,
  `order_no`      VARCHAR(32) NOT NULL,
  `from_status`   VARCHAR(16) DEFAULT NULL COMMENT 'NULL 表示创建',
  `to_status`     VARCHAR(16) NOT NULL,
  `operator_type` VARCHAR(16) NOT NULL COMMENT 'USER/RIDER/SYSTEM/ADMIN',
  `operator_id`   VARCHAR(20) DEFAULT NULL,
  `remark`        VARCHAR(255) DEFAULT NULL,
  `created_at`    DATETIME    NOT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_order_time` (`order_no`,`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='订单状态日志';

-- 10. 骑手任务  ← 后端 orders[].riderTasks[]（拆表，改派新增不覆盖）
CREATE TABLE `rider_task` (
  `id`          BIGINT      NOT NULL AUTO_INCREMENT,
  `order_no`    VARCHAR(32) NOT NULL,
  `rider_id`    VARCHAR(20) NOT NULL,
  `assign_type` VARCHAR(16) NOT NULL COMMENT 'GRAB 抢单 / AUTO 自动派单 / ADMIN 后台指派',
  `status`      VARCHAR(16) NOT NULL DEFAULT 'ACTIVE' COMMENT 'ACTIVE/RELEASED/REASSIGNED/COMPLETED',
  `reason`      VARCHAR(255) DEFAULT NULL COMMENT '改派/释放原因',
  `assigned_at` DATETIME    NOT NULL,
  `released_at` DATETIME    DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_order` (`order_no`),
  KEY `idx_rider` (`rider_id`,`status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='订单骑手绑定历史（改派新增，不覆盖）';

-- 11. 提现申请  ← 后端集合 withdrawals（人工审核 + 手动打款）
CREATE TABLE `withdrawal_apply` (
  `id`          VARCHAR(20)  NOT NULL COMMENT '如 WD000001',
  `rider_id`    VARCHAR(20)  NOT NULL,
  `amount`      DECIMAL(10,2) NOT NULL,
  `status`      VARCHAR(16)  NOT NULL DEFAULT 'PENDING' COMMENT 'PENDING/APPROVED/REJECTED/PAID',
  `pay_channel` VARCHAR(32)  DEFAULT NULL COMMENT '当前 OFFLINE，人工打款',
  `audit_remark` VARCHAR(255) DEFAULT NULL,
  `operator_id` VARCHAR(20)  DEFAULT NULL,
  `audited_at`  DATETIME     DEFAULT NULL,
  `paid_at`     DATETIME     DEFAULT NULL,
  `created_at`  DATETIME     NOT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_rider_status` (`rider_id`,`status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='提现申请（不碰真实资金）';

-- 12. 评价  ← 后端集合 evaluations（字段对齐 rating + tags）
CREATE TABLE `evaluation` (
  `id`          VARCHAR(20)  NOT NULL COMMENT '如 EV000001',
  `order_no`    VARCHAR(32)  NOT NULL,
  `user_id`     VARCHAR(20)  NOT NULL,
  `rider_id`    VARCHAR(20)  DEFAULT NULL,
  `rating`      TINYINT      NOT NULL COMMENT '后端字段 rating（原 DDL 名为 score）',
  `content`     VARCHAR(500) DEFAULT NULL,
  `tags`        VARCHAR(255) DEFAULT NULL COMMENT '标签，JSON 数组字符串',
  `created_at`  DATETIME     NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_order` (`order_no`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='订单评价（仅已完成、一单一评，应用层保证）';

-- ------------------------------------------------------------
-- 字段映射速查（后端 JSON → 本 DDL）
--   orders.orderNo        → errand_order.order_no
--   orders.userId/riderId → errand_order.user_id/rider_id
--   orders.snapshot.*     → errand_order 金额快照列 + order_amount_detail.items
--   orders.splitRuleSnapshot → order_split_rule_snapshot
--   orders.splitLedger[]  → order_split_ledger（钱包从此处派生）
--   orders.statusLogs[]   → order_status_log
--   orders.riderTasks[]   → rider_task
--   orders.payment.*      → errand_order.pay_channel/transaction_id/is_real_money
--   users/riders/verifyRecords/addresses/withdrawals/evaluations → 同名表
-- ------------------------------------------------------------

SET FOREIGN_KEY_CHECKS = 1;
