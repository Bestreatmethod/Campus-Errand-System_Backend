<script setup>
import { ref, onMounted } from 'vue'
import { ElMessage } from 'element-plus'
import { api } from '../api.js'

const rows = ref([])
const loading = ref(false)
const status = ref('')
const dialog = ref(false)
const action = ref('')
const current = ref(null)
const remark = ref('')
const statusLabel = { PENDING: '待审核', APPROVED: '已通过·待打款', REJECTED: '已驳回', PAID: '已打款' }
const statusTag = { PENDING: 'warning', APPROVED: 'primary', REJECTED: 'danger', PAID: 'success' }
const actionLabel = { APPROVE: '通过审核', REJECT: '驳回申请', MARK_PAID: '标记已线下打款' }

async function load () {
  loading.value = true
  try {
    rows.value = await api(`/admin/withdrawals${status.value ? '?status=' + status.value : ''}`)
  } catch (e) { ElMessage.error(e.message) } finally { loading.value = false }
}
function open (row, act) {
  current.value = row
  action.value = act
  remark.value = ''
  dialog.value = true
}
async function submit () {
  try {
    await api(`/admin/withdrawals/${current.value.id}/audit`, {
      method: 'POST', data: { action: action.value, remark: remark.value }
    })
    ElMessage.success(`${actionLabel[action.value]}成功`)
    dialog.value = false
    await load()
  } catch (e) { ElMessage.error(e.message) }
}
onMounted(load)
</script>

<template>
  <div>
    <div class="toolbar">
      <el-select v-model="status" placeholder="全部状态" clearable style="width:180px" @change="load">
        <el-option v-for="(label, value) in statusLabel" :key="value" :label="label" :value="value" />
      </el-select>
      <el-button @click="load">刷新</el-button>
    </div>

    <el-table :data="rows" v-loading="loading" border stripe>
      <el-table-column prop="id" label="申请单号" width="130" />
      <el-table-column prop="riderId" label="骑手" width="140" />
      <el-table-column label="金额" width="110">
        <template #default="{ row }"><span class="money">¥{{ Number(row.amount).toFixed(2) }}</span></template>
      </el-table-column>
      <el-table-column label="状态" width="150">
        <template #default="{ row }"><el-tag :type="statusTag[row.status] || 'info'" size="small">{{ statusLabel[row.status] || row.status }}</el-tag></template>
      </el-table-column>
      <el-table-column prop="createdAt" label="申请时间" width="180" />
      <el-table-column prop="auditedAt" label="审核时间" width="180" />
      <el-table-column prop="paidAt" label="打款标记时间" width="180" />
      <el-table-column prop="auditRemark" label="备注" min-width="200" />
      <el-table-column label="操作" width="240" fixed="right">
        <template #default="{ row }">
          <template v-if="row.status === 'PENDING'">
            <el-button link type="primary" @click="open(row, 'APPROVE')">通过</el-button>
            <el-button link type="danger" @click="open(row, 'REJECT')">驳回</el-button>
          </template>
          <el-button v-else-if="row.status === 'APPROVED'" link type="success" @click="open(row, 'MARK_PAID')">标记已打款</el-button>
          <span v-else>—</span>
        </template>
      </el-table-column>
    </el-table>

    <el-alert
      type="warning"
      show-icon
      style="margin-top:16px"
      title="合规红线：后台只有「标记已线下打款」，不调用任何支付或转账接口，系统内不产生真实资金流动。"
    />

    <el-dialog v-model="dialog" :title="actionLabel[action]" width="460px">
      <el-descriptions :column="1" border size="small" style="margin-bottom:16px">
        <el-descriptions-item label="申请单号">{{ current?.id }}</el-descriptions-item>
        <el-descriptions-item label="骑手">{{ current?.riderId }}</el-descriptions-item>
        <el-descriptions-item label="金额">¥{{ Number(current?.amount || 0).toFixed(2) }}</el-descriptions-item>
      </el-descriptions>
      <el-input v-model="remark" type="textarea" :rows="3" placeholder="审核备注（可选）" />
      <template #footer>
        <el-button @click="dialog = false">取消</el-button>
        <el-button type="primary" @click="submit">确定</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<style scoped>
.money { color: #16a34a; font-weight: 600; }
</style>
