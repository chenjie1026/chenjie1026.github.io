// SPDX-License-Identifier: AGPL-3.0-only
// 浏览器端改写，源自 https://gitee.com/zd_g/leo
// 提交 ac6a9909eb10d28f123af4e6e8a99bb073403417
// backend/src/main/java/com/leo/satellite/service/impl/SimulationServiceImpl.java
// 上游的合成圆轨道分支使用惯性经度，没有扣除地球自转。这里保留这一近似。
// 新增地球遮挡判断，排除重合星位。无随机故障、排队或处理时延，非实星星历。

const R = 6371 // km
const MU = 398600.4418 // km³/s²
const J2 = 1.08262668e-3
const C = 299.792458 // km/ms
const ISL_LIMIT = 4500 // km
const RAD = Math.PI / 180
const TAU = 2 * Math.PI

export const presets = [
  { name: '标准低轨', planes: 8, perPlane: 10, altitude: 550, inclination: 55 },
  { name: '近极轨道', planes: 6, perPlane: 12, altitude: 780, inclination: 86.4 },
  { name: '密集组网', planes: 12, perPlane: 12, altitude: 530, inclination: 53 },
]

/** 圆轨道周期，单位秒。 */
export function period(config) {
  return TAU * Math.sqrt((R + config.altitude) ** 3 / MU)
}

/** 平近点角匀速递增，J₂ 项只作用于升交点赤经。 */
function orbitAt(config, t) {
  const r = R + config.altitude
  const i = config.inclination * RAD
  const n = TAU / period(config)
  const drift = -1.5 * J2 * (R / r) ** 2 * n * Math.cos(i)
  const sinI = Math.sin(i)
  const cosI = Math.cos(i)
  return (plane, slot) => {
    const node = (TAU * plane) / config.planes + drift * t
    const phase = (TAU * slot) / config.perPlane + n * t
    const x0 = r * Math.cos(phase)
    const y0 = r * Math.sin(phase)
    const x = x0 * Math.cos(node) - y0 * Math.sin(node) * cosI
    const y = x0 * Math.sin(node) + y0 * Math.cos(node) * cosI
    const z = y0 * sinI
    const lat = Math.atan2(z, Math.hypot(x, y)) / RAD
    const lon = ((Math.atan2(y, x) / RAD + 540) % 360) - 180
    return { x, y, z, lat, lon }
  }
}

/** 轨道面与面内编号从 0 开始，t 为模拟秒数，返回纬度和经度（度）。 */
export function position(config, plane, slot, t) {
  const { lat, lon } = orbitAt(config, t)(plane, slot)
  return { lat, lon }
}

const number = (i) => String(i + 1).padStart(2, '0')

/** 按轨道面和面内编号输出卫星。每对无向星间链路只记录一次。 */
export function frame(config, t) {
  const locate = orbitAt(config, t)
  const coords = []
  const sats = []
  for (let plane = 0; plane < config.planes; plane++) {
    for (let slot = 0; slot < config.perPlane; slot++) {
      const point = locate(plane, slot)
      coords.push(point)
      sats.push({
        id: 'LEO-' + number(plane) + '-' + number(slot),
        plane,
        slot,
        lat: point.lat,
        lon: point.lon,
        altitude: config.altitude,
      })
    }
  }

  const links = []
  // 同一球壳上的弦在中点最靠近地心，最小地心距的平方为 r²−d²/4。
  // 严格排除接触地球的弦，也排除相距不到 1 毫米的数值重合点。
  const maxD2 = Math.min(ISL_LIMIT ** 2, 4 * ((R + config.altitude) ** 2 - R ** 2))
  for (let a = 0; a < coords.length; a++) {
    const p = coords[a]
    for (let b = a + 1; b < coords.length; b++) {
      const q = coords[b]
      const d2 = (p.x - q.x) ** 2 + (p.y - q.y) ** 2 + (p.z - q.z) ** 2
      if (d2 < 1e-12 || d2 >= maxD2) continue
      const km = Math.sqrt(d2)
      links.push({ a, b, km, ms: km / C })
    }
  }
  return { sats, links }
}

/** 以三维距离为权重的 Dijkstra。路径包含两端索引，空数组表示不可达。 */
export function route({ sats, links }, start, end) {
  const n = sats.length
  const empty = { path: [], km: 0, ms: 0 }
  if (![start, end].every((i) => Number.isInteger(i) && i >= 0 && i < n)) return empty
  if (start === end) return { path: [start], km: 0, ms: 0 }
  const adj = Array.from({ length: n }, () => [])
  for (const { a, b, km } of links) {
    adj[a].push([b, km])
    adj[b].push([a, km])
  }
  const dist = new Float64Array(n).fill(Infinity)
  const previous = new Int32Array(n).fill(-1)
  const visited = new Uint8Array(n)
  dist[start] = 0
  for (;;) {
    let u = -1
    let min = Infinity
    for (let i = 0; i < n; i++) {
      if (!visited[i] && dist[i] < min) {
        u = i
        min = dist[i]
      }
    }
    if (u < 0) return empty
    if (u === end) break
    visited[u] = 1
    for (const [v, km] of adj[u]) {
      const candidate = min + km
      if (!visited[v] && candidate < dist[v]) {
        dist[v] = candidate
        previous[v] = u
      }
    }
  }
  const path = []
  for (let v = end; v !== -1; v = previous[v]) path.push(v)
  return { path: path.reverse(), km: dist[end], ms: dist[end] / C }
}
