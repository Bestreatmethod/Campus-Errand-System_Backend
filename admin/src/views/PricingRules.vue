<script setup>
import { ref, onMounted } from 'vue'
import { ElMessage } from 'element-plus'
import { api } from '../api.js'

const rules = ref(null)
onMounted(async () => {
  try { rules.value = await api('/admin/pricing-rules') } catch (e) { ElMessage.error(e.message) }
})
</script>

<template>
  <div v-if="rules">
    <el-card>
      <template #header>
        <span>计价规则 · {{ rules.pricing.ruleVersion }}</span>
        <el-tag type="info" size="small" style="float:right">只读</el-tag>
      </template>
      <el-descriptions :column="3" border size="small">
        <el-descriptions-item label="基础配送费">¥{{ rules.pricing.baseFee.toFixed(2) }}（含 {{ rules.pricing.baseDistanceKm }}km）</el-descriptions-item>
        <el-descriptions-item label="夜间加价">¥{{ rules.pricing.nightFee.toFixed(2) }}（{{ rules.pricing.nightFromHour }}:00–{{ rules.pricing.nightToHour }}:00）</el-descriptions-item>
        <el-descriptions-item label="重量上限">{{ rules.pricing.maxWeightKg }} kg</el-descriptions-item>
        <el-descriptions-item label="距离取整">{{ rules.pricing.distanceRoundToKm }} km（向上取整）</el-descriptions-item>
        <el-descriptions-item label="超 5kg 单价">¥{{ rules.pricing.over5kgPerKgFee.toFixed(2) }} / kg</el-descriptions-item>
        <el-descriptions-item label="规则版本">{{ rules.pricing.ruleVersion }}</el-descriptions-item>
      </el-descriptions>

      <h4 style="margin:20px 0 10px">距离分段</h4>
      <el-table :data="rules.pricing.distanceTiers" border size="small">
        <el-table-column prop="fromKm" label="起始 (km)" />
        <el-table-column prop="toKmLabel" label="上限" />
        <el-table-column label="单价">
          <template #default="{ row }">¥{{ row.perKmFee.toFixed(2) }} / km</template>
        </el-table-column>
      </el-table>

      <h4 style="margin:20px 0 10px">重量档位</h4>
      <el-table :data="rules.pricing.goodsFeeTiers" border size="small">
        <el-table-column prop="maxKg" label="不超过 (kg)" />
        <el-table-column label="附加费">
          <template #default="{ row }">¥{{ row.fee.toFixed(2) }}</template>
        </el-table-column>
      </el-table>
    </el-card>

    <el-card style="margin-top:16px">
      <template #header><span>分成规则 · {{ rules.split.ruleVersion }}</span></template>
      <el-descriptions :column="2" border size="small">
        <el-descriptions-item label="骑手分成">{{ (rules.split.riderSplitRate * 100).toFixed(0) }}%</el-descriptions-item>
        <el-descriptions-item label="平台分成">{{ (rules.split.platformSplitRate * 100).toFixed(0) }}%（配平项）</el-descriptions-item>
        <el-descriptions-item label="分账基数口径">{{ rules.split.splitBasisType }}</el-descriptions-item>
        <el-descriptions-item label="小费归属">{{ rules.split.tipToRider ? '100% 归骑手' : '参与分成' }}</el-descriptions-item>
        <el-descriptions-item label="最低提现额">¥{{ rules.split.minWithdraw.toFixed(2) }}</el-descriptions-item>
        <el-descriptions-item label="真实资金链路">{{ rules.split.realMoney ? '已接入' : '未接入（模拟支付）' }}</el-descriptions-item>
      </el-descriptions>
      <p class="tip">{{ rules.note }}</p>
    </el-card>
  </div>
</template>
