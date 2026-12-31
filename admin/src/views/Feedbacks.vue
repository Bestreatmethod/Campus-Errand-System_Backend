<script setup>
import { ref, onMounted } from 'vue'
import { ElMessage } from 'element-plus'
import { api } from '../api.js'

const rows = ref([])
const loading = ref(false)
const status = ref('')
const statusLabel = { OPEN: '待处理', PROCESSING: '处理中', RESOLVED: '已解决' }
const statusTag = { OPEN: 'warning', PROCESSING: 'primary', RESOLVED: 'success' }
const roleLabel = { USER: '用户售后', RIDER: '骑手异常' }

async function load () {
  loading.value = true
  try {
    rows.value = await api(`/admin/feedbacks${status.value ? '?status=' + status.value : ''}`)
  } catch (e) { ElMessage.error(e.message) } finally { loading.value = false }
}

async function setStatus (row, next) {
  try {
    await api(`/admin/feedbacks/${row.id}/status`, {
      method: 'POST', data: { status: next }
    })
    ElMessage.success('状态已更新')
    await load()
  } catch (e) { ElMessage.error(e.message) }
}
onMounted(load)
</script>

<template>
  <div>
    <div class="toolbar">
      <el-select v-model="status" placeholder="全部状态" clearable style="width: 160px" @change="load">
        <el-option label="待处理" value="OPEN" />
        <el-option label="处理中" value="PROCESSING" />
        <el-option label="已解决" value="RESOLVED" />
      </el-select>
      <el-button @click="load">刷新</el-button>
    </div>
    <el-table :data="rows" v-loading="loading" border style="width: 100%">
      <el-table-column prop="id" label="工单号" width="110" />
      <el-table-column prop="role" label="来源" width="100">
        <template #default="{ row }">{{ roleLabel[row.role] || row.role }}</template>
      </el-table-column>
      <el-table-column prop="actorId" label="提交人" width="120" />
      <el-table-column prop="orderNo" label="订单号" width="180" />
      <el-table-column prop="type" label="类型" width="120" />
      <el-table-column prop="content" label="内容" min-width="220" show-overflow-tooltip />
      <el-table-column prop="status" label="状态" width="100">
        <template #default="{ row }"><el-tag :type="statusTag[row.status] || 'info'" size="small">{{ statusLabel[row.status] || row.status }}</el-tag></template>
      </el-table-column>
      <el-table-column prop="createdAt" label="提交时间" width="170">
        <template #default="{ row }">{{ (row.createdAt || '').slice(0, 19).replace('T', ' ') }}</template>
      </el-table-column>
      <el-table-column label="操作" width="180" fixed="right">
        <template #default="{ row }">
          <el-button v-if="row.status !== 'PROCESSING' && row.status !== 'RESOLVED'" size="small" @click="setStatus(row, 'PROCESSING')">标记处理中</el-button>
          <el-button v-if="row.status !== 'RESOLVED'" size="small" type="success" @click="setStatus(row, 'RESOLVED')">解决</el-button>
        </template>
      </el-table-column>
    </el-table>
    <div v-if="!rows.length && !loading" class="empty">暂无反馈工单</div>
  </div>
</template>

<style scoped>
.toolbar { display: flex; gap: 12px; margin-bottom: 16px; }
.empty { text-align: center; color: #909399; padding: 60px 0; }
</style>
