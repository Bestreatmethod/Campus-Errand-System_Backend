<script setup>
import { ref, onMounted } from 'vue'
import { ElMessage } from 'element-plus'
import { api } from '../api.js'

const rows = ref([])
const loading = ref(false)
async function load () {
  loading.value = true
  try { rows.value = await api('/admin/riders') } catch (e) { ElMessage.error(e.message) } finally { loading.value = false }
}
onMounted(load)
</script>

<template>
  <div>
    <el-table :data="rows" v-loading="loading" border stripe>
      <el-table-column prop="riderId" label="骑手 ID" width="180" />
      <el-table-column prop="orderCount" label="接单数" width="110" />
      <el-table-column prop="completedCount" label="完成数" width="110" />
      <el-table-column label="可分账收益" width="140">
        <template #default="{ row }"><span class="money">¥{{ Number(row.income).toFixed(2) }}</span></template>
      </el-table-column>
      <el-table-column label="已提现" width="130">
        <template #default="{ row }">¥{{ Number(row.withdrawn).toFixed(2) }}</template>
      </el-table-column>
      <el-table-column prop="lastOrderAt" label="最近接单" min-width="180" />
    </el-table>
    <p class="tip">
      骑手列表由订单 riderId 去重派生（首期无独立骑手档案）。收益 = 已完成订单的 RIDER 分账；
      未做强制排班与在线时长考核，后台仅做统计展示，不做惩戒性管理。
    </p>
  </div>
</template>

<style scoped>
.money { color: #16a34a; font-weight: 600; }
</style>
