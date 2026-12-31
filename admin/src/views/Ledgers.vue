<script setup>
import { ref, onMounted, computed } from 'vue'
import { ElMessage } from 'element-plus'
import { api } from '../api.js'

const rows = ref([])
const loading = ref(false)
const filters = ref({ partyType: '', settlementStatus: '', keyword: '' })
const partyLabel = { RIDER: '骑手', PLATFORM: '平台' }
const settleLabel = { PENDING: '待结算', SETTLABLE: '可结算', SETTLED: '已结算', REVERSED: '已冲销' }
const total = computed(() => rows.value.reduce((s, l) => s + Number(l.amount || 0), 0))

async function load () {
  loading.value = true
  try {
    const q = new URLSearchParams()
    Object.entries(filters.value).forEach(([k, v]) => { if (v) q.set(k, v) })
    rows.value = await api(`/admin/ledgers?${q.toString()}`)
  } catch (e) { ElMessage.error(e.message) } finally { loading.value = false }
}
onMounted(load)
</script>

<template>
  <div>
    <div class="toolbar">
      <el-select v-model="filters.partyType" placeholder="全部分账方" clearable style="width:150px">
        <el-option label="骑手" value="RIDER" />
        <el-option label="平台" value="PLATFORM" />
      </el-select>
      <el-select v-model="filters.settlementStatus" placeholder="全部结算状态" clearable style="width:160px">
        <el-option v-for="(label, value) in settleLabel" :key="value" :label="label" :value="value" />
      </el-select>
      <el-input v-model="filters.keyword" placeholder="订单号 / 骑手 ID" clearable style="width:220px" @keyup.enter="load" />
      <el-button type="primary" @click="load">查询</el-button>
    </div>

    <el-table :data="rows" v-loading="loading" border stripe>
      <el-table-column prop="orderNo" label="订单号" width="210" />
      <el-table-column label="分账方" width="100">
        <template #default="{ row }">{{ partyLabel[row.partyType] || row.partyType }}</template>
      </el-table-column>
      <el-table-column prop="partyId" label="骑手 ID" width="130" />
      <el-table-column label="方向" width="80">
        <template #default="{ row }">
          <el-tag :type="row.direction === 1 ? 'success' : 'danger'" size="small" effect="plain">
            {{ row.direction === 1 ? '入账' : '冲销' }}
          </el-tag>
        </template>
      </el-table-column>
      <el-table-column label="分账基数" width="110">
        <template #default="{ row }">¥{{ Number(row.splitBasis || 0).toFixed(2) }}</template>
      </el-table-column>
      <el-table-column label="比例" width="90">
        <template #default="{ row }">{{ row.splitRate == null ? '—' : (row.splitRate * 100).toFixed(0) + '%' }}</template>
      </el-table-column>
      <el-table-column label="金额" width="110">
        <template #default="{ row }">¥{{ Number(row.amount).toFixed(2) }}</template>
      </el-table-column>
      <el-table-column label="结算状态" width="110">
        <template #default="{ row }">{{ settleLabel[row.settlementStatus] || row.settlementStatus }}</template>
      </el-table-column>
      <el-table-column prop="orderCreatedAt" label="下单时间" width="180" />
      <el-table-column prop="remark" label="说明" min-width="220" />
    </el-table>
    <p class="tip">当前筛选结果 {{ rows.length }} 条，金额合计 ¥{{ total.toFixed(2) }}。账平约束：Σ(ledger.amount) = 用户实付；退款以负数冲账记录体现，原记录保留。</p>
  </div>
</template>
