<script setup>
import { ref, onMounted } from 'vue'
import { api } from '../api.js'

const data = ref(null)
const error = ref('')
const statusLabel = {
  PENDING: '待接单', ACCEPTED: '已接单', PICKED: '已取件', DELIVERED: '已送达',
  COMPLETED: '已完成', CANCELLED: '已取消', CLOSED: '已关闭'
}
async function load () {
  try { data.value = await api('/admin/dashboard'); error.value = '' } catch (e) { error.value = e.message }
}
onMounted(load)
</script>

<template>
  <div v-loading="!data && !error">
    <el-alert v-if="error" type="error" :title="error" show-icon style="margin-bottom:16px" />
    <template v-if="data">
      <el-row :gutter="16">
        <el-col :span="6"><el-card class="stat-card"><div class="stat-label">订单总数</div><div class="stat-value">{{ data.orderTotal }}</div></el-card></el-col>
        <el-col :span="6"><el-card class="stat-card"><div class="stat-label">今日新增</div><div class="stat-value">{{ data.todayNew }}</div></el-card></el-col>
        <el-col :span="6"><el-card class="stat-card"><div class="stat-label">总实付</div><div class="stat-value money">¥{{ data.totalPay.toFixed(2) }}</div></el-card></el-col>
        <el-col :span="6"><el-card class="stat-card"><div class="stat-label">骑手数（有单）</div><div class="stat-value">{{ data.riderCount }}</div></el-card></el-col>
      </el-row>

      <el-row :gutter="16" style="margin-top:16px">
        <el-col :span="6"><el-card class="stat-card"><div class="stat-label">骑手分账合计</div><div class="stat-value money">¥{{ data.riderIncome.toFixed(2) }}</div></el-card></el-col>
        <el-col :span="6"><el-card class="stat-card"><div class="stat-label">平台分账合计</div><div class="stat-value money">¥{{ data.platformIncome.toFixed(2) }}</div></el-card></el-col>
        <el-col :span="12"><el-card class="stat-card">
          <div class="stat-label">待审提现</div>
          <div class="stat-value">{{ data.pendingWithdrawalCount }} 笔 · <span class="money">¥{{ data.pendingWithdrawalAmount.toFixed(2) }}</span></div>
          <el-button type="primary" link @click="$router.push('/withdrawals')">前往审核 →</el-button>
        </el-card></el-col>
      </el-row>

      <el-card style="margin-top:16px">
        <template #header><span>订单状态分布</span></template>
        <div class="status-grid">
          <div v-for="(count, key) in data.statusCounts" :key="key" class="status-item">
            <el-tag :type="key === 'COMPLETED' ? 'success' : key === 'CANCELLED' ? 'info' : 'primary'" effect="plain">
              {{ statusLabel[key] || key }}
            </el-tag>
            <strong>{{ count }}</strong>
          </div>
        </div>
      </el-card>

      <p class="tip">口径：金额来自订单金额快照与分账账本（Σledger = 用户实付）；退款以负数冲账记录体现。首期模拟支付，所有统计均为内部记账，不代表真实资金到账。</p>
    </template>
  </div>
</template>

<style scoped>
.status-grid { display: flex; flex-wrap: wrap; gap: 14px 28px; }
.status-item { display: flex; align-items: center; gap: 10px; font-size: 15px; }
</style>
