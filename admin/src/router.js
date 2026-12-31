import { createRouter, createWebHashHistory } from 'vue-router'
import Dashboard from './views/Dashboard.vue'
import Orders from './views/Orders.vue'
import Ledgers from './views/Ledgers.vue'
import Riders from './views/Riders.vue'
import Withdrawals from './views/Withdrawals.vue'
import PricingRules from './views/PricingRules.vue'
import Verifications from './views/Verifications.vue'
import Feedbacks from './views/Feedbacks.vue'

export default createRouter({
  // hash 模式：静态托管无需服务端路由，刷新不会 404
  history: createWebHashHistory('/admin/'),
  routes: [
    { path: '/', name: 'dashboard', component: Dashboard, meta: { title: '数据看板' } },
    { path: '/orders', name: 'orders', component: Orders, meta: { title: '订单与派单' } },
    { path: '/ledgers', name: 'ledgers', component: Ledgers, meta: { title: '分账流水' } },
    { path: '/riders', name: 'riders', component: Riders, meta: { title: '骑手列表' } },
    { path: '/withdrawals', name: 'withdrawals', component: Withdrawals, meta: { title: '提现审核' } },
    { path: '/pricing', name: 'pricing', component: PricingRules, meta: { title: '计价规则' } },
    { path: '/verifications', name: 'verifications', component: Verifications, meta: { title: '实名审核' } },
    { path: '/feedbacks', name: 'feedbacks', component: Feedbacks, meta: { title: '反馈工单' } }
  ]
})
