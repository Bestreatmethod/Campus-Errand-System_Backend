<script setup>
import { useRoute } from 'vue-router'
const route = useRoute()
</script>

<template>
  <el-container class="layout">
    <el-aside width="220px" class="aside">
      <div class="brand">
        <div class="logo">跑</div>
        <div>
          <div class="title">跑腿平台</div>
          <div class="subtitle">自营 · 管理后台</div>
        </div>
      </div>
      <el-menu
        router
        :default-active="route.path"
        background-color="#001529"
        text-color="#a8b3c2"
        active-text-color="#ffffff"
      >
        <el-menu-item index="/">数据看板</el-menu-item>
        <el-menu-item index="/orders">订单与派单</el-menu-item>
        <el-menu-item index="/ledgers">分账流水</el-menu-item>
        <el-menu-item index="/riders">骑手列表</el-menu-item>
        <el-menu-item index="/withdrawals">提现审核</el-menu-item>
        <el-menu-item index="/pricing">计价规则</el-menu-item>
        <el-menu-item index="/verifications">实名审核</el-menu-item>
        <el-menu-item index="/feedbacks">反馈工单</el-menu-item>
      </el-menu>
      <div class="aside-foot">操作人固定 admin · 首期无登录</div>
    </el-aside>

    <el-container>
      <el-header class="header">
        <span class="page-title">{{ route.meta.title }}</span>
        <el-tag type="warning" size="small" effect="plain">模拟支付 · 审核不产生真实资金</el-tag>
      </el-header>
      <el-main class="main">
        <router-view />
      </el-main>
    </el-container>
  </el-container>
</template>

<style>
html, body, #app { height: 100%; margin: 0; }
body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "Microsoft YaHei", sans-serif; background: #f5f7fa; }
.layout { height: 100%; }
.aside { background: #001529; color: #fff; display: flex; flex-direction: column; }
.brand { display: flex; align-items: center; gap: 12px; padding: 20px 18px; border-bottom: 1px solid #1c2b3d; }
.logo { width: 40px; height: 40px; border-radius: 10px; background: #16a34a; color: #fff; display: flex; align-items: center; justify-content: center; font-size: 20px; font-weight: 700; }
.title { font-size: 16px; font-weight: 600; }
.subtitle { font-size: 11px; color: #8292a6; margin-top: 3px; }
.el-menu { border-right: none !important; margin-top: 8px; }
.aside-foot { margin-top: auto; padding: 16px; font-size: 11px; color: #6f7f92; }
.header { background: #fff; border-bottom: 1px solid #e8ebf0; display: flex; align-items: center; justify-content: space-between; }
.page-title { font-size: 18px; font-weight: 600; color: #1f2937; }
.main { padding: 20px; overflow-y: auto; }
.stat-card { border-radius: 10px; }
.stat-label { color: #7b8492; font-size: 13px; }
.stat-value { font-size: 28px; font-weight: 700; margin-top: 8px; color: #1f2937; }
.money { color: #16a34a; }
.toolbar { display: flex; gap: 10px; margin-bottom: 16px; flex-wrap: wrap; align-items: center; }
.tip { font-size: 12px; color: #7b8492; line-height: 1.8; }
</style>
