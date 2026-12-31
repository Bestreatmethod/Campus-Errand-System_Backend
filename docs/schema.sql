-- ============================================================
-- 跑腿小程序 · P0 数据库 DDL (MySQL 8.0 / utf8mb4)
-- 依据：docs/P0-设计说明.md + PROGRESS.md §8.2 最终决策
-- 关键口径：订单分账建模（用户 2026-11-10 拍板）、金额快照不重算、
--          状态迁移必写日志、改派新增 rider_task 不覆盖历史
-- 说明：首期不接真实资金通道；分账账本为内部记账，不是真实资金分账
-- ============================================================

SET NAMES utf8mb4;
SET FOREIGN_KEY_CHECKS = 0;

-- ------------------------------------------------------------
-- 1. 用户与地址
-- ------------------------------------------------------------
CREATE TABLE `app_user` (
  `id`          BIGINT       NOT NULL AUTO_INCREMENT COMMENT '用户ID',
  `openid`      VARCHAR(64)  NOT NULL                COMMENT '微信 openid',
  `unionid`     VARCHAR(64)  DEFAULT NULL            COMMENT '微信 unionid',
  `mobile`      VARCHAR(20)  DEFAULT NULL            COMMENT '手机号',
  `nickname`    VARCHAR(64)  DEFAULT NULL,
  `avatar`      VARCHAR(255) DEFAULT NULL,
  `balance`     DECIMAL(10,2) NOT NULL DEFAULT 0.00 COMMENT '余额（如有）',
  `status`      TINYINT      NOT NULL DEFAULT 1      COMMENT '1正常 0禁用',
  `created_at`  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at`  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_openid` (`openid`),
  KEY `idx_mobile` (`mobile`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='用户表';

CREATE TABLE `user_address` (
  `id`            BIGINT       NOT NULL AUTO_INCREMENT,
  `user_id`       BIGINT       NOT NULL,
  `contact_name`  VARCHAR(32)  NOT NULL COMMENT '联系人',
  `contact_phone` VARCHAR(20)  NOT NULL,
  `address`       VARCHAR(255) NOT NULL COMMENT '详细地址',
  `door_no`       VARCHAR(64)  DEFAULT NULL COMMENT '门牌号补充',
  `lng`           DECIMAL(10,6) NOT NULL COMMENT 'gcj02 经度',
  `lat`           DECIMAL(10,6) NOT NULL COMMENT 'gcj02 纬度',
  `is_default`    TINYINT      NOT NULL DEFAULT 0,
  `created_at`    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_user` (`user_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='用户地址簿';

-- ------------------------------------------------------------
-- 2. 骑手（不做强制排班：无排班/在线时长/固定区域字段）
-- ------------------------------------------------------------
CREATE TABLE `rider` (
  `id`            BIGINT       NOT NULL AUTO_INCREMENT,
  `openid`        VARCHAR(64)  DEFAULT NULL COMMENT '骑手端微信 openid',
  `mobile`        VARCHAR(20)  NOT NULL,
  `real_name`     VARCHAR(32)  DEFAULT NULL,
  `id_card_no`    VARCHAR(128) DEFAULT NULL COMMENT '证件号，加密存储',
  `verify_status` TINYINT      NOT NULL DEFAULT 0 COMMENT '0待审 1通过 2驳回',
  `work_status`   TINYINT      NOT NULL DEFAULT 0 COMMENT '0离线 1空闲 2配送中（自主上下线）',
  `balance`       DECIMAL(10,2) NOT NULL DEFAULT 0.00 COMMENT '可提现余额',
  `deposit`       DECIMAL(10,2) NOT NULL DEFAULT 0.00 COMMENT '保证金（如启用）',
  `rating`        DECIMAL(3,2) NOT NULL DEFAULT 5.00,
  `last_lng`      DECIMAL(10,6) DEFAULT NULL COMMENT '最近上报经度（可选增强）',
  `last_lat`      DECIMAL(10,6) DEFAULT NULL COMMENT '最近上报纬度（可选增强）',
  `last_location_at` DATETIME  DEFAULT NULL COMMENT '最近上报时间，供降级展示',
  `status`        TINYINT      NOT NULL DEFAULT 1 COMMENT '1正常 0封禁',
  `created_at`    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at`    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_mobile` (`mobile`),
  KEY `idx_work_status` (`work_status`,`verify_status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='骑手表（无排班字段）';

CREATE TABLE `rider_verify_record` (
  `id`          BIGINT      NOT NULL AUTO_INCREMENT,
  `rider_id`    BIGINT      NOT NULL,
  `id_card_front` VARCHAR(255) DEFAULT NULL COMMENT '对象存储 URL',
  `id_card_back`  VARCHAR(255) DEFAULT NULL,
  `verify_status` TINYINT   NOT NULL DEFAULT 0,
  `remark`      VARCHAR(255) DEFAULT NULL,
  `operator_id` BIGINT      DEFAULT NULL,
  `created_at`  DATETIME    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_rider` (`rider_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='骑手实名认证记录';

-- ------------------------------------------------------------
-- 3. 规则版本（计价规则与分账规则均版本化，随订单固化快照）
-- ------------------------------------------------------------
CREATE TABLE `pricing_rule` (
  `id`          BIGINT      NOT NULL AUTO_INCREMENT,
  `rule_version` VARCHAR(32) NOT NULL COMMENT '规则版本号',
  `rule_json`   JSON        NOT NULL COMMENT '基础费/距离分段/时段加价/物品附加费/重量上限',
  `effective_at` DATETIME   NOT NULL COMMENT '生效时间',
  `status`      TINYINT     NOT NULL DEFAULT 1 COMMENT '1启用 0停用',
  `operator_id` BIGINT      DEFAULT NULL,
  `created_at`  DATETIME    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_version` (`rule_version`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='计价规则版本表';

CREATE TABLE `split_rule` (
  `id`             BIGINT      NOT NULL AUTO_INCREMENT,
  `rule_version`   VARCHAR(32) NOT NULL COMMENT '分账规则版本号',
  `rider_split_rate`  DECIMAL(5,4) NOT NULL COMMENT '骑手分成比例，如 0.8000',
  `platform_split_rate` DECIMAL(5,4) NOT NULL COMMENT '平台比例，如 0.2000',
  `split_basis_type` VARCHAR(32) NOT NULL DEFAULT 'DELIVERY_FEE_MINUS_COUPON' COMMENT '分账基数口径',
  `tip_to_rider`   TINYINT     NOT NULL DEFAULT 1 COMMENT '小费是否 100% 归骑手',
  `rule_json`      JSON        DEFAULT NULL,
  `effective_at`   DATETIME    NOT NULL,
  `status`         TINYINT     NOT NULL DEFAULT 1,
  `operator_id`    BIGINT      DEFAULT NULL,
  `created_at`     DATETIME    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_version` (`rule_version`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='订单分账规则版本表';

-- ------------------------------------------------------------
-- 4. 优惠券
-- ------------------------------------------------------------
CREATE TABLE `coupon` (
  `id`          BIGINT      NOT NULL AUTO_INCREMENT,
  `name`        VARCHAR(64) NOT NULL,
  `amount`      DECIMAL(10,2) NOT NULL COMMENT '固定抵扣金额',
  `min_order_amount` DECIMAL(10,2) NOT NULL DEFAULT 0.00,
  `total_count` INT         NOT NULL DEFAULT 0,
  `used_count`  INT         NOT NULL DEFAULT 0,
  `start_at`    DATETIME    NOT NULL,
  `end_at`      DATETIME    NOT NULL,
  `status`      TINYINT     NOT NULL DEFAULT 1,
  `created_at`  DATETIME    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='优惠券定义';

CREATE TABLE `user_coupon` (
  `id`          BIGINT      NOT NULL AUTO_INCREMENT,
  `user_id`     BIGINT      NOT NULL,
  `coupon_id`   BIGINT      NOT NULL,
  `status`      TINYINT     NOT NULL DEFAULT 0 COMMENT '0未用 1已用 2已过期 3已退回',
  `order_no`    VARCHAR(32) DEFAULT NULL,
  `used_at`     DATETIME    DEFAULT NULL,
  `created_at`  DATETIME    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_user_status` (`user_id`,`status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='用户优惠券';

-- ------------------------------------------------------------
-- 5. 订单主表（金额快照一次生成，全链路不重算；无 appointment_at）
-- ------------------------------------------------------------
CREATE TABLE `errand_order` (
  `order_no`        VARCHAR(32) NOT NULL COMMENT '业务单号',
  `user_id`         BIGINT      NOT NULL,
  `rider_id`        BIGINT      DEFAULT NULL COMMENT '当前骑手（可为空）',
  `task_type`       VARCHAR(16) NOT NULL COMMENT 'send 帮送 / pick 帮取送',
  `status`          VARCHAR(16) NOT NULL COMMENT 'PENDING/ACCEPTED/PICKED/DELIVERED/COMPLETED/CANCELLED/CLOSED',
  `pickup_address`  VARCHAR(255) NOT NULL,
  `pickup_lng`      DECIMAL(10,6) NOT NULL,
  `pickup_lat`      DECIMAL(10,6) NOT NULL,
  `delivery_address` VARCHAR(255) NOT NULL,
  `delivery_lng`    DECIMAL(10,6) NOT NULL,
  `delivery_lat`    DECIMAL(10,6) NOT NULL,
  `distance_km`     DECIMAL(8,2) NOT NULL DEFAULT 0.00 COMMENT '下单时固化的距离',
  `goods_type`      VARCHAR(32) NOT NULL COMMENT '文件/物品等',
  `weight`          DECIMAL(6,2) NOT NULL DEFAULT 0.00 COMMENT 'kg',
  `remark`          VARCHAR(255) DEFAULT NULL,
  -- 金额快照
  `gross_amount`    DECIMAL(10,2) NOT NULL COMMENT '费用合计 + 小费（未扣券）',
  `coupon_amount`   DECIMAL(10,2) NOT NULL DEFAULT 0.00,
  `pay_amount`      DECIMAL(10,2) NOT NULL COMMENT '用户实付（金额快照，全链路引用）',
  `delivery_fee`    DECIMAL(10,2) NOT NULL COMMENT '配送费合计快照',
  `platform_fee`    DECIMAL(10,2) NOT NULL COMMENT '平台分账快照（配平项）',
  `rider_income`    DECIMAL(10,2) NOT NULL COMMENT '骑手分账快照',
  `tip_amount`      DECIMAL(10,2) NOT NULL DEFAULT 0.00,
  `split_basis`     DECIMAL(10,2) NOT NULL COMMENT '分账基数快照',
  `pricing_rule_version` VARCHAR(32) NOT NULL,
  `split_rule_version`   VARCHAR(32) NOT NULL,
  -- 关键节点
  `paid_at`         DATETIME    DEFAULT NULL,
  `accepted_at`     DATETIME    DEFAULT NULL,
  `picked_at`       DATETIME    DEFAULT NULL,
  `delivered_at`    DATETIME    DEFAULT NULL,
  `completed_at`    DATETIME    DEFAULT NULL,
  `cancelled_at`    DATETIME    DEFAULT NULL,
  `created_at`      DATETIME    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at`      DATETIME    NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`order_no`),
  KEY `idx_user` (`user_id`,`created_at`),
  KEY `idx_rider` (`rider_id`,`status`),
  KEY `idx_status_created` (`status`,`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='订单主表（金额快照 + 分账快照）';

-- ------------------------------------------------------------
-- 6. 金额明细与订单分账账本（用户拍板：订单分账建模）
-- ------------------------------------------------------------
CREATE TABLE `order_amount_detail` (
  `id`          BIGINT      NOT NULL AUTO_INCREMENT,
  `order_no`    VARCHAR(32) NOT NULL,
  `item_code`   VARCHAR(32) NOT NULL COMMENT 'BASE_FEE/DISTANCE_FEE/NIGHT_FEE/GOODS_FEE/TIP/COUPON',
  `item_name`   VARCHAR(64) NOT NULL,
  `direction`   TINYINT     NOT NULL COMMENT '1 加项 / -1 减项',
  `amount`      DECIMAL(10,2) NOT NULL COMMENT '该明细金额（正数）',
  `sort_no`     INT         NOT NULL DEFAULT 0,
  `created_at`  DATETIME    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_order_item` (`order_no`,`item_code`),
  KEY `idx_order` (`order_no`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='订单费用明细快照';

CREATE TABLE `order_split_rule_snapshot` (
  `id`          BIGINT      NOT NULL AUTO_INCREMENT,
  `order_no`    VARCHAR(32) NOT NULL,
  `rule_id`     BIGINT      NOT NULL,
  `rule_version` VARCHAR(32) NOT NULL,
  `rider_split_rate`    DECIMAL(5,4) NOT NULL,
  `platform_split_rate` DECIMAL(5,4) NOT NULL,
  `split_basis_type`    VARCHAR(32) NOT NULL,
  `tip_to_rider` TINYINT    NOT NULL DEFAULT 1,
  `snapshot_json` JSON      NOT NULL COMMENT '完整规则快照',
  `created_at`  DATETIME    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_order` (`order_no`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='订单分账规则快照（下单时固化）';

CREATE TABLE `order_split_ledger` (
  `id`          BIGINT      NOT NULL AUTO_INCREMENT,
  `order_no`    VARCHAR(32) NOT NULL COMMENT '按订单维度分账',
  `party_type`  VARCHAR(24) NOT NULL COMMENT 'PLATFORM / RIDER',
  `party_id`    BIGINT      DEFAULT NULL COMMENT '骑手ID（平台方可空）',
  `split_basis` DECIMAL(10,2) NOT NULL COMMENT '分账基数快照',
  `split_rate`  DECIMAL(5,4) DEFAULT NULL COMMENT '平台配平项可为 NULL',
  `amount`      DECIMAL(10,2) NOT NULL COMMENT '应分金额，可为负（冲账记 direction=-1）',
  `direction`   TINYINT     NOT NULL DEFAULT 1 COMMENT '1 正常 / -1 冲账',
  `settlement_status` VARCHAR(16) NOT NULL DEFAULT 'PENDING' COMMENT 'PENDING/SETTLABLE/SETTLED/REVERSED',
  `settlement_id` BIGINT    DEFAULT NULL,
  `refund_of_ledger_id` BIGINT DEFAULT NULL COMMENT '冲账记录指向原分账记录',
  `remark`      VARCHAR(255) DEFAULT NULL,
  `created_at`  DATETIME    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_order` (`order_no`),
  KEY `idx_party` (`party_type`,`party_id`,`settlement_status`),
  KEY `idx_settlement` (`settlement_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='订单分账明细（内部账本，非真实资金分账）';

-- 账平约束：SUM(order_split_ledger.amount) = errand_order.pay_amount
-- 应用层在下单时校验，不平则拒单；退款以 direction=-1 追加冲账记录，不删改原记录。

-- ------------------------------------------------------------
-- 7. 状态日志与骑手任务（改派新增记录，不覆盖历史）
-- ------------------------------------------------------------
CREATE TABLE `order_status_log` (
  `id`          BIGINT      NOT NULL AUTO_INCREMENT,
  `order_no`    VARCHAR(32) NOT NULL,
  `from_status` VARCHAR(16) DEFAULT NULL COMMENT 'NULL 表示创建',
  `to_status`   VARCHAR(16) NOT NULL,
  `operator_type` VARCHAR(16) NOT NULL COMMENT 'USER/RIDER/SYSTEM/ADMIN',
  `operator_id` BIGINT      DEFAULT NULL,
  `remark`      VARCHAR(255) DEFAULT NULL COMMENT '改派/取消/超时等原因',
  `created_at`  DATETIME    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_order_time` (`order_no`,`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='订单状态日志（每次迁移必写）';

CREATE TABLE `rider_task` (
  `id`          BIGINT      NOT NULL AUTO_INCREMENT,
  `order_no`    VARCHAR(32) NOT NULL,
  `rider_id`    BIGINT      NOT NULL,
  `assign_type` VARCHAR(16) NOT NULL COMMENT 'GRAB 抢单 / AUTO 自动派单 / ADMIN 后台指派',
  `status`      VARCHAR(16) NOT NULL DEFAULT 'ACTIVE' COMMENT 'ACTIVE/RELEASED/REASSIGNED/COMPLETED',
  `reason`      VARCHAR(255) DEFAULT NULL COMMENT '改派/释放原因',
  `assigned_at` DATETIME    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `released_at` DATETIME    DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_order` (`order_no`),
  KEY `idx_rider` (`rider_id`,`status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='订单与骑手绑定历史（改派新增，不覆盖）';

-- ------------------------------------------------------------
-- 8. 钱包、结算、提现（人工审核 + 手动打款）
-- ------------------------------------------------------------
CREATE TABLE `wallet_account` (
  `id`          BIGINT      NOT NULL AUTO_INCREMENT,
  `owner_type`  VARCHAR(16) NOT NULL COMMENT 'RIDER/USER/PLATFORM',
  `owner_id`    BIGINT      NOT NULL,
  `balance`     DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  `frozen_amount` DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  `created_at`  DATETIME    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at`  DATETIME    NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_owner` (`owner_type`,`owner_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='钱包账户';

CREATE TABLE `wallet_flow` (
  `id`          BIGINT      NOT NULL AUTO_INCREMENT,
  `wallet_id`   BIGINT      NOT NULL,
  `order_no`    VARCHAR(32) DEFAULT NULL,
  `ledger_id`   BIGINT      DEFAULT NULL COMMENT '来源分账明细，便于对账',
  `flow_type`   VARCHAR(24) NOT NULL COMMENT 'SPLIT_IN/REFUND_OUT/WITHDRAW/ADJUST',
  `direction`   TINYINT     NOT NULL COMMENT '1 入账 / -1 出账',
  `amount`      DECIMAL(10,2) NOT NULL,
  `balance_after` DECIMAL(12,2) NOT NULL,
  `remark`      VARCHAR(255) DEFAULT NULL,
  `created_at`  DATETIME    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_wallet` (`wallet_id`,`created_at`),
  KEY `idx_order` (`order_no`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='钱包流水';

CREATE TABLE `settlement` (
  `id`          BIGINT      NOT NULL AUTO_INCREMENT,
  `settlement_no` VARCHAR(32) NOT NULL,
  `owner_type`  VARCHAR(16) NOT NULL DEFAULT 'RIDER',
  `owner_id`    BIGINT      NOT NULL,
  `period_start` DATETIME   NOT NULL,
  `period_end`  DATETIME    NOT NULL,
  `order_count` INT         NOT NULL DEFAULT 0,
  `total_amount` DECIMAL(12,2) NOT NULL DEFAULT 0.00 COMMENT '汇总自订单分账明细',
  `status`      VARCHAR(16) NOT NULL DEFAULT 'DRAFT' COMMENT 'DRAFT/CONFIRMED/PAID',
  `paid_at`     DATETIME    DEFAULT NULL,
  `operator_id` BIGINT      DEFAULT NULL,
  `created_at`  DATETIME    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_settlement_no` (`settlement_no`),
  KEY `idx_owner_period` (`owner_type`,`owner_id`,`period_start`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='结算单（按订单分账明细汇总）';

CREATE TABLE `settlement_item` (
  `id`          BIGINT      NOT NULL AUTO_INCREMENT,
  `settlement_id` BIGINT    NOT NULL,
  `order_no`    VARCHAR(32) NOT NULL,
  `ledger_id`   BIGINT      NOT NULL,
  `amount`      DECIMAL(10,2) NOT NULL,
  `created_at`  DATETIME    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_settlement` (`settlement_id`),
  UNIQUE KEY `uk_ledger` (`ledger_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='结算单明细（勾稽到分账账本）';

CREATE TABLE `withdrawal_apply` (
  `id`          BIGINT      NOT NULL AUTO_INCREMENT,
  `rider_id`    BIGINT      NOT NULL,
  `amount`      DECIMAL(10,2) NOT NULL,
  `status`      VARCHAR(16) NOT NULL DEFAULT 'PENDING' COMMENT 'PENDING/APPROVED/REJECTED/PAID',
  `pay_channel` VARCHAR(32) DEFAULT NULL COMMENT '人工打款渠道备注',
  `audit_remark` VARCHAR(255) DEFAULT NULL,
  `operator_id` BIGINT      DEFAULT NULL,
  `audited_at`  DATETIME    DEFAULT NULL,
  `paid_at`     DATETIME    DEFAULT NULL,
  `created_at`  DATETIME    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_rider_status` (`rider_id`,`status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='提现申请（人工审核 + 手动打款）';

-- ------------------------------------------------------------
-- 9. 评价、凭证、站内消息
-- ------------------------------------------------------------
CREATE TABLE `evaluation` (
  `id`          BIGINT      NOT NULL AUTO_INCREMENT,
  `order_no`    VARCHAR(32) NOT NULL,
  `user_id`     BIGINT      NOT NULL,
  `rider_id`    BIGINT      DEFAULT NULL,
  `score`       TINYINT     NOT NULL,
  `content`     VARCHAR(500) DEFAULT NULL,
  `created_at`  DATETIME    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_order` (`order_no`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='评价';

CREATE TABLE `order_attachment` (
  `id`          BIGINT      NOT NULL AUTO_INCREMENT,
  `order_no`    VARCHAR(32) NOT NULL,
  `attach_type` VARCHAR(24) NOT NULL COMMENT 'PICKUP_PHOTO/DELIVERY_PROOF/EXCEPTION',
  `file_url`    VARCHAR(255) NOT NULL COMMENT '对象存储 URL',
  `uploader_id` BIGINT      DEFAULT NULL,
  `created_at`  DATETIME    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_order` (`order_no`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='取送凭证';

CREATE TABLE `notification` (
  `id`          BIGINT      NOT NULL AUTO_INCREMENT,
  `receiver_type` VARCHAR(16) NOT NULL COMMENT 'USER/RIDER/ADMIN',
  `receiver_id` BIGINT      NOT NULL,
  `order_no`    VARCHAR(32) DEFAULT NULL,
  `title`       VARCHAR(64) NOT NULL,
  `content`     VARCHAR(500) DEFAULT NULL,
  `is_read`     TINYINT     NOT NULL DEFAULT 0,
  `created_at`  DATETIME    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_receiver` (`receiver_type`,`receiver_id`,`is_read`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='站内消息（兜底通知）';

-- ------------------------------------------------------------
-- 10. 后台 RBAC（简版，首期可只用超管）
-- ------------------------------------------------------------
CREATE TABLE `admin_user` (
  `id`          BIGINT      NOT NULL AUTO_INCREMENT,
  `username`    VARCHAR(64) NOT NULL,
  `password_hash` VARCHAR(128) NOT NULL,
  `real_name`   VARCHAR(32) DEFAULT NULL,
  `status`      TINYINT     NOT NULL DEFAULT 1,
  `created_at`  DATETIME    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_username` (`username`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='后台管理员';

CREATE TABLE `admin_role` (
  `id`          BIGINT      NOT NULL AUTO_INCREMENT,
  `role_code`   VARCHAR(32) NOT NULL COMMENT 'SUPER_ADMIN/REGION_MANAGER/FINANCE/SERVICE',
  `role_name`   VARCHAR(64) NOT NULL,
  `scope_json`  JSON        DEFAULT NULL COMMENT '数据范围（区域等）',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_role_code` (`role_code`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='后台角色';

CREATE TABLE `admin_user_role` (
  `admin_id`    BIGINT      NOT NULL,
  `role_id`     BIGINT      NOT NULL,
  PRIMARY KEY (`admin_id`,`role_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='管理员角色关联';

-- ------------------------------------------------------------
-- 11. 默认规则种子数据（建议值，待用户确认后正式启用）
-- ------------------------------------------------------------
INSERT INTO `pricing_rule` (`rule_version`,`rule_json`,`effective_at`,`status`) VALUES
('PRICING_V1', JSON_OBJECT(
  'baseFee', 5.00, 'baseDistanceKm', 3,
  'distanceTiers', JSON_ARRAY(
    JSON_OBJECT('fromKm',3,'toKm',5,'perKm',1.50),
    JSON_OBJECT('fromKm',5,'toKm',10,'perKm',2.00),
    JSON_OBJECT('fromKm',10,'toKm',NULL,'perKm',2.50)),
  'nightFee', 3.00, 'nightFrom', '22:00', 'nightTo', '06:00',
  'goodsFeeTiers', JSON_ARRAY(
    JSON_OBJECT('maxKg',1,'fee',0.00),
    JSON_OBJECT('maxKg',3,'fee',2.00),
    JSON_OBJECT('maxKg',5,'fee',5.00)),
  'over5kgPerKg', 2.00, 'maxWeightKg', 20,
  'distanceRoundToKm', 0.1,
  'note', '用户 2026-11-10 确认采用的默认计价规则'),
 NOW(), 1);

INSERT INTO `split_rule` (`rule_version`,`rider_split_rate`,`platform_split_rate`,`split_basis_type`,`tip_to_rider`,`rule_json`,`effective_at`,`status`) VALUES
('SPLIT_V1', 0.8000, 0.2000, 'DELIVERY_FEE_MINUS_COUPON', 1,
 JSON_OBJECT('formula','rider = (deliveryFee - coupon) * riderRate + tip; platform = payAmount - rider',
             'note','订单分账建模（用户拍板）；平台分账为配平项，保证 SUM(ledger)=payAmount'),
 NOW(), 1);

SET FOREIGN_KEY_CHECKS = 1;
-- ============================ DDL 结束 ============================
