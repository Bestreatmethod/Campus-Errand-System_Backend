/**
 * 管理后台 HTTP 客户端。
 * 生产由后端同源托管在 /admin/，这里直接用相对路径 /api；
 * 本地开发由 vite.config.js 的 proxy 转发到 http://localhost:3000。
 */
export async function api (path, { method = 'GET', data } = {}) {
  const res = await fetch(`/api${path}`, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: data === undefined ? undefined : JSON.stringify(data)
  })
  let payload
  try { payload = await res.json() } catch (e) { throw new Error(`HTTP ${res.status} 响应不是 JSON`) }
  if (!res.ok || payload.ok === false) throw new Error(payload.error || `HTTP ${res.status}`)
  return payload.data
}
