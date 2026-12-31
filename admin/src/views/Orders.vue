<script setup>
import { ref, onMounted } from 'vue'
import { ElMessage } from 'element-plus'
import { api } from '../api.js'

const rows = ref([])
const loading = ref(false)
const filters = ref({ status: '', keyword: '' })
const dialog = ref(false)
const current = ref(null)
const riderId = ref('')
const detail = ref(false)
const detailRow = ref(null)
const statusLabel = {
  PENDING: '待接单', ACCEPTED: '已接单', PICKED: '已取件', DELIVERED: '已送达',
  COMPLETED: '已完成', CANCELLED: '已取消', CLOSED: '已关闭'
}
const statusOptions = Object.keys(statusLabel).map(value => ({ value, label: statusLabel[value] }))

async function load () {
  loading.value = true
  try {
    const q = new URLSearchParams()
    if (filters.value.status) q.set('status', filters.value.status)
    if (filters.value.keyword) q.set('keyword', filters.value.keyword)
    rows.value = await api(`/admin/orders?${q.toString()}`)
  } catch (e) { ElMessage.error(e.message) } finally { loading.value = false }
}
function openAssign (row) {
  current.value = row
  riderId.value = row.riderId || 'demo-rider'
  dialog.value = true
}
async function submitAssign () {
  if (!riderId.value.trim()) return ElMessage.warning('请填写骑手 ID')
  try {
    await api(`/admin/orders/${current.value.orderNo}/assign`, { method: 'POST', data: { riderId: riderId.value.trim() } })
    ElMessage.success(current.value.status === 'PENDING' ? '派单成功' : '改派成功')
    dialog.value = false
    await load()
  } catch (e) { ElMessage.error(e.message) }
}
function openDetail (row) { detailRow.value = row; detail.value = true }
onMounted(load)
</script>

<template>
  <div>
    <div class="toolbar">
      <el-select v-model="filters.status" placeholder="全部状态" clearable style="width:150px">
        <el-option v-for="s in statusOptions" :key="s.value" :label="s.label" :value="s.value" />
      </el-select>
      <el-input v-model="filters.keyword" placeholder="订单号 / 地址 / 骑手" clearable style="width:240px" @keyup.enter="load" />
      <el-button type="primary" @click="load">查询</el-button>
      <el-button @click="filters = { status: '', keyword: '' }; load()">重置</el-button>
    </div>

    <el-table :data="rows" v-loading="loading" border stripe>
      <el-table-column prop="orderNo" label="订单号" width="210" />
      <el-table-column label="状态" width="100">
        <template #default="{ row }"><el-tag size="small" effect="plain">{{ statusLabel[row.status] || row.status }}</el-tag></template>
      </el-table-column>
      <el-table-column label="取件 → 送达" min-width="280">
        <template #default="{ row }">{{ row.pickup?.address }} → {{ row.delivery?.address }}</template>
      </el-table-column>
      <el-table-column prop="riderId" label="骑手" width="130" />
      <el-table-column label="实付" width="100">
        <template #default="{ row }">¥{{ row.snapshot?.payAmount?.toFixed(2) }}</template>
      </el-table-column>
      <el-table-column prop="createdAt" label="创建时间" width="180" />
      <el-table-column label="操作" width="200" fixed="right">
        <template #default="{ row }">
          <el-button link type="primary" @click="openDetail(row)">详情</el-button>
          <el-button v-if="row.status === 'PENDING' || row.status === 'ACCEPTED'" link type="warning" @click="openAssign(row)">
            {{ row.status === 'PENDING' ? '派单' : '改派' }}
          </el-button>
        </template>
      </el-table-column>
    </el-table>
    <p class="tip">改派会新增 rider_task 记录，不覆盖历史归属，也不修改订单状态与已有金额快照。</p>

    <el-dialog v-model="dialog" title="手动派单 / 改派" width="420px">
      <el-form label-width="90px">
        <el-form-item label="订单号">{{ current?.orderNo }}</el-form-item>
        <el-form-item label="骑手 ID"><el-input v-model="riderId" placeholder="如 demo-rider" /></el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="dialog = false">取消</el-button>
        <el-button type="primary" @click="submitAssign">确定</el-button>
      </template>
    </el-dialog>

    <el-dialog v-model="detail" title="订单详情" width="640px">
      <template v-if="detailRow">
        <el-descriptions :column="2" border size="small">
          <el-descriptions-item label="订单号">{{ detailRow.orderNo }}</el-descriptions-item>
          <el-descriptions-item label="状态">{{ statusLabel[detailRow.status] || detailRow.status }}</el-descriptions-item>
          <el-descriptions-item label="用户">{{ detailRow.userId }}</el-descriptions-item>
          <el-descriptions-item label="骑手">{{ detailRow.riderId || '—' }}</el-descriptions-item>
          <el-descriptions-item label="实付">¥{{ detailRow.snapshot?.payAmount?.toFixed(2) }}</el-descriptions-item>
          <el-descriptions-item label="骑手分账">¥{{ detailRow.snapshot?.riderAmount?.toFixed(2) }}</el-descriptions-item>
          <el-descriptions-item label="平台分账">¥{{ detailRow.snapshot?.platformAmount?.toFixed(2) }}</el-descriptions-item>
          <el-descriptions-item label="重量">{{ detailRow.weightKg }} kg</el-descriptions-item>
        </el-descriptions>
        <h4 style="margin:18px 0 10px">状态轨迹</h4>
        <el-timeline>
          <el-timeline-item v-for="(log, i) in detailRow.statusLogs" :key="i" :timestamp="log.createdAt" placement="top">
            {{ log.fromStatus || '∅' }} → {{ log.toStatus }} · {{ log.operatorType }} · {{ log.operatorId || '系统' }} · {{ log.remark }}
          </el-timeline-item>
        </el-timeline>
      </template>
    </el-dialog>
  </div>
</template>
