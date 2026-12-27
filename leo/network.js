// SPDX-License-Identifier: AGPL-3.0-only
// Shared, deterministic workload. Only policy state and its reserved bandwidth vary between runs.
import { frame, position, presets, route } from './orbit.js'
import { learned, descriptions as models } from './learning/index.js'
import { solve, descriptions as solvers } from './strategies/index.js'

export const descriptions = {
  '00': 'Dijkstra 在本时隙的可用链路上选择总传播距离最短的路径，忽略排队和剩余带宽。',
  ...models,
  ...solvers,
}
export const defaults = {
  preset: 0,
  start: 0,
  src: 21,
  dst: 2,
  load: 120,
  failure: 8,
  seed: 42,
  steps: 24,
  count: 24,
  deadline: 80,
}
export const dt = 10
const clamp = (x, a, b) => Math.max(a, Math.min(b, x))
// Deterministic variates keyed by field, object and time. No mutable random stream shared across policies.
function sample(seed, field, index, time = 0) {
  let a =
    seed ^
    Math.imul(field + 1, 0x9e3779b9) ^
    Math.imul(index + 1, 0x71a53ad5) ^
    Math.imul(time + 1, 0x2c1b3c6d)
  a = Math.imul(a ^ (a >>> 16), 0x7feb352d)
  a = Math.imul(a ^ (a >>> 15), 0x846ca68b)
  return ((a ^ (a >>> 16)) >>> 0) / 4294967296
}
export function validate(p) {
  const config = presets[p.preset]
  const n = config?.planes * config?.perPlane
  const range = (v, a, b) => Number.isInteger(v) && v >= a && v <= b
  if (!config || !range(p.src, 0, n - 1) || !range(p.dst, 0, n - 1) || p.src === p.dst)
    throw Error('请选两个不同的卫星作为起点和终点')
  if (
    !range(p.seed, 0, 999999) ||
    !range(p.steps, 1, 48) ||
    !range(p.count, 1, 36) ||
    !range(p.deadline, 10, 300) ||
    !range(p.load, 10, 250) ||
    !range(p.failure, 0, 60) ||
    !Number.isFinite(p.start) ||
    p.start < 0 ||
    p.start > 7200
  )
    throw Error('仿真参数超出范围')
}

function requests(n, p, step) {
  const { seed, src, dst } = p
  return Array.from({ length: p.count }, (_, k) => {
    // The first pair is user-selected. A quarter of other sources concentrate near the same ingress.
    const a = k === 0 || k % 4 === 0 ? src : Math.floor(n * sample(seed, 0, k))
    const b = Math.floor((n - 1) * sample(seed, 1, k))
    const rate =
      ((13 + 20 * sample(seed, 2, k)) * (0.72 + 0.56 * sample(seed, 3, k, step)) * p.load) / 100
    return { src: a, dst: k === 0 ? dst : b >= a ? b + 1 : b, rate, priority: k % 4 === 0, flowId: k }
  })
}

function forecasts(config, sats, t) {
  const d = Math.PI / 180
  return Array.from({ length: 12 }, (_, j) =>
    sats.map((s) => {
      const { lat, lon } = position(config, s.plane, s.slot, t + dt * (j + 1))
      return [
        Math.cos(lat * d) * Math.cos(lon * d),
        Math.cos(lat * d) * Math.sin(lon * d),
        Math.sin(lat * d),
      ]
    }),
  )
}
function remaining(future, a, b, limit) {
  for (let j = 0; j < future.length; j++) {
    const u = future[j][a],
      v = future[j][b]
    if (u[0] * v[0] + u[1] * v[1] + u[2] * v[2] <= limit) return (j + 1) * dt
  }
  return 120
}
const queue = (u) => Math.min(80, (1.5 * u) / Math.max(0.01, 1 - u))
// Orbital symmetries produce many ties. Millimetre link costs and canonical
// coordinates keep trigonometric round-off from choosing different next hops.
function canonical(link) {
  const km = Math.round(link.km * 1e6) / 1e6
  return { ...link, km, ms: km / 299.792458 }
}
export function scenario(p, step, raw) {
  const config = presets[p.preset],
    t = p.start + step * dt
  const { sats: points, links } = raw || frame(config, t)
  const sats = points.map((s) => ({ ...s, lat: +s.lat.toFixed(9), lon: +s.lon.toFixed(9) }))
  const future = forecasts(config, sats, t)
  const limit = 1 - (4500 / (6371 + config.altitude)) ** 2 / 2
  const edges = [],
    active = []
  const flows = requests(sats.length, p, step)
  for (const link of links) {
    const normalized = canonical(link)
    const { a, b, km, ms } = normalized
    const k = a * sats.length + b
    const life = remaining(future, a, b, limit)
    const hazard = clamp((p.failure / 100) * (0.35 + 1.3 * sample(p.seed, 9, k)), 0, 1)
    if (sample(p.seed, 10, k, step) < hazard) continue
    active.push(normalized)
    // Slowly varying asymmetric background traffic in both directions.
    for (const from of [a, b]) {
      const to = from === a ? b : a,
        key = from * sats.length + to
      const base = 0.04 + 0.65 * sample(p.seed, 4, key) ** 1.65
      const util = +clamp(
        ((base +
          0.13 * Math.sin(step * 0.56 + sample(p.seed, 5, key) * 6.28) +
          0.08 * sample(p.seed, 6, key, step)) *
          p.load) /
          100,
        0.01,
        0.98,
      ).toFixed(9)
      edges.push({
        from,
        to,
        km,
        ms,
        capacity: 100,
        free: 100 * (1 - util),
        util,
        queue: queue(util),
        risk: life <= dt ? 1 : hazard,
        life,
        key,
      })
    }
  }
  return { sats, flows, edges, active, t, step, failed: links.length - active.length }
}

function makeState() {
  return { memory: {}, paths: [], usage: new Map() }
}
function policy(id, ctx, active) {
  if (id === '00') return route({ sats: ctx.sats, links: active }, ctx.src, ctx.dst).path
  if (Object.hasOwn(models, id)) return learned(id, ctx)
  if (Object.hasOwn(solvers, id)) return solve(id, ctx)
  throw Error('没有找到算法 ' + id)
}
function checkPath(path, f, lookup, id) {
  if (!Array.isArray(path)) throw Error(id + ' 未返回路径数组')
  if (!path.length) return []
  if (path[0] !== f.src || path.at(-1) !== f.dst || new Set(path).size !== path.length)
    throw Error(id + ' 返回了无效路径 ' + path)
  return path.slice(1).map((v, i) => {
    const e = lookup[path[i]]?.get(v)
    if (!e) throw Error(id + ' 路径经过不可用链路')
    return e
  })
}
function serve(id, p, scenario, state) {
  const { sats, flows, active, edges, step } = scenario
  const adj = sats.map(() => []),
    lookup = sats.map(() => new Map())
  const usage = new Map()
  for (const edge of edges) {
    const e = { ...edge, trend: edge.util - (state.usage.get(edge.key) ?? edge.util) }
    adj[e.from].push(e)
    lookup[e.from].set(e.to, e)
    usage.set(e.key, e.util)
  }
  const order = id === '07' ? [...flows].sort((a, b) => Number(b.priority) - Number(a.priority)) : flows
  const rows = []
  for (const f of order) {
    const previous = state.paths[f.flowId] || []
    const ctx = {
      ...f,
      sats,
      adj,
      flows,
      previous,
      deadline: p.deadline,
      step,
      seed: p.seed,
      memory: state.memory,
    }
    const path = policy(id, ctx, active)
    const hops = checkPath(path, f, lookup, id)
    let amount = hops.length ? f.rate : 0,
      km = 0,
      propagation = 0
    for (const e of hops) {
      amount = Math.min(amount, e.free)
      km += e.km
      propagation += e.ms
    }
    const changed = previous.length > 0 && path.length > 0 && previous.join(',') !== path.join(',')
    state.paths[f.flowId] = path.slice()
    for (const e of hops) {
      e.free = Math.max(0, e.free - amount)
      e.util = 1 - e.free / e.capacity
      e.queue = queue(e.util)
      e.trend = e.util - (state.usage.get(e.key) ?? usage.get(e.key))
      usage.set(e.key, e.util)
    }
    const computeAt = id === '04' && path.length ? state.memory.computeAt?.[f.flowId] : undefined
    rows[f.flowId] = {
      path,
      computeAt,
      amount,
      km,
      propagation,
      changed,
      hops,
      rate: f.rate,
      priority: f.priority,
    }
  }
  state.usage = usage
  // Score after all reservations, so earlier flows do not receive a latency advantage.
  return rows.map(({ hops, ...r }) => ({
    ...r,
    delay: r.amount > 0 ? hops.reduce((s, e) => s + e.queue, r.propagation) : null,
  }))
}
function summarize(rows, deadline, frames) {
  let offered = 0,
    delivered = 0,
    delay = 0,
    hopRate = 0,
    timely = 0,
    critical = 0,
    criticalIn = 0,
    changes = 0
  const successful = []
  for (const r of rows) {
    offered += r.rate
    delivered += r.amount
    changes += Number(r.changed)
    if (r.priority) {
      criticalIn += r.rate
      critical += r.amount
    }
    if (r.amount <= 0) continue
    delay += r.amount * r.delay
    hopRate += r.amount * (r.path.length - 1)
    if (r.delay <= deadline) timely += r.amount
    successful.push(r)
  }
  successful.sort((x, y) => x.delay - y.delay)
  let cumulative = 0,
    p95 = null
  for (const r of successful) {
    cumulative += r.amount
    if (cumulative >= 0.95 * delivered) {
      p95 = r.delay
      break
    }
  }
  return {
    delivery: (delivered / offered) * 100,
    throughput: delivered / frames,
    delay: delivered ? delay / delivered : null,
    p95,
    timely: (100 * timely) / offered,
    priority: (100 * critical) / criticalIn,
    hops: delivered ? hopRate / delivered : null,
    changes,
    offered: offered / frames,
  }
}
export function run(p, ids, onProgress = () => {}) {
  validate(p)
  if (!ids.length || new Set(ids).size !== ids.length) throw Error('请选择不同的策略')
  const outputs = ids.map((id) => ({ id, state: makeState(), series: [], all: [] }))
  for (let step = 0; step < p.steps; step++) {
    const net = scenario(p, step)
    for (const out of outputs) {
      const rows = serve(out.id, p, net, out.state)
      const focus = rows[0]
      out.all.push(...rows)
      out.series.push({
        ...summarize(rows, p.deadline, 1),
        t: net.t,
        failed: net.failed,
        active: net.active.length,
        focus,
      })
    }
    onProgress(step + 1, p.steps)
  }
  return outputs.map(({ id, series, all }) => ({
    id,
    series,
    summary: summarize(all, p.deadline, p.steps),
  }))
}
// Instantaneous single-flow preview, deliberately independent of batch policy memory.
export function instant(id, preset, t, raw, src, dst) {
  if (id === '00') return route({ sats: raw.sats, links: raw.links.map(canonical) }, src, dst)
  const p = { ...defaults, start: t, src, dst, preset, count: 1, failure: 0 }
  const [r] = serve(id, p, scenario(p, 0, raw), makeState())
  return { path: r.path, km: r.km, ms: r.propagation }
}
