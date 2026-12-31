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
const statusLabel = { 0: '待审核', 1: '已通过', 2: '已驳回' }
const statusTag = { 0: 'warning', 1: 'success', 2: 'danger' }
const actionLabel = { APPROVE: '通过实名', REJECT: '驳回实名' }

async function load () {
  loading.value = true
  try {
    rows.value = await api(`/admin/verifications${status.value !== '' ? '?status=' + status.value : ''}`)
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
    await api(`/admin/verifications/${current.value.id}/audit`, {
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
        <el-option label="待审核" value="0" />
        <el-option label="已通过" value="1" />
        <el-option label="已驳回" value="2" />
      </el-select>
      <el-button @click="load">刷新</el-button>
    </div>

    <el-table :data="rows" v-loading="loading" border stripe>
      <el-table-column prop="id" label="记录号" width="120" />
      <el-table-column prop="riderId" label="骑手" width="130" />
      <el-table-column prop="riderMobile" label="手机号" width="140" />
      <el-table-column prop="realName" label="真实姓名" width="120" />
      <el-table-column prop="idCardNo" label="证件号" min-width="180" />
      <el-table-column label="状态" width="110">
        <template #default="{ row }"><el-tag :type="statusTag[row.verifyStatus] || 'info'" size="small">{{ statusLabel[row.verifyStatus] || row.verifyStatus }}</el-tag></template>
      </el-table-column>
      <el-table-column prop="createdAt" label="提交时间" width="180" />
      <el-table-column prop="auditedAt" label="审核时间" width="180" />
      <el-table-column prop="remark" label="备注" min-width="160" />
      <el-table-column label="操作" width="150" fixed="right">
        <template #default="{ row }">
          <template v-if="row.verifyStatus === 0">
            <el-button link type="primary" @click="open(row, 'APPROVE')">通过</el-button>
            <el-button link type="danger" @click="open(row, 'REJECT')">驳回</el-button>
          </template>
          <span v-else>—</span>
        </template>
      </el-table-column>
    </el-table>

    <el-alert
      type="info"
      show-icon
      style="margin-top:16px"
      title="骑手新账号实名默认「待审核」，未通过不可抢单；演示账号 demo-rider 视为已实名，不在此列表。驳回后可重新提交。"
    />

    <el-dialog v-model="dialog" :title="actionLabel[action]" width="460px">
      <el-descriptions :column="1" border size="small" style="margin-bottom:16px">
        <el-descriptions-item label="记录号">{{ current?.id }}</el-descriptions-item>
        <el-descriptions-item label="骑手">{{ current?.riderId }}（{{ current?.riderMobile }}）</el-descriptions-item>
        <el-descriptions-item label="真实姓名">{{ current?.realName }}</el-descriptions-item>
        <el-descriptions-item label="证件号">{{ current?.idCardNo }}</el-descriptions-item>
      </el-descriptions>
      <el-input v-model="remark" type="textarea" :rows="3" placeholder="审核备注（可选，驳回时建议填写原因）" />
      <template #footer>
        <el-button @click="dialog = false">取消</el-button>
        <el-button :type="action === 'APPROVE' ? 'primary' : 'danger'" @click="submit">确定</el-button>
      </template>
    </el-dialog>
  </div>
</template>
