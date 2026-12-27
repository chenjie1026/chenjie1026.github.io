// SPDX-License-Identifier: AGPL-3.0-only
// Independent implementations of the policies described in README.md.
import { shortest, reverseHops, edgesOf, distanceTo } from './paths.js'

function torus(sats, dst) {
  let P = 0,
    S = 0
  for (const s of sats) {
    P = Math.max(P, s.plane + 1)
    S = Math.max(S, s.slot + 1)
  }
  const delta = (a, b, size) => Math.min(Math.abs(a - b), size - Math.abs(a - b))
  const target = sats[dst]
  return (i) => delta(sats[i].plane, target.plane, P) + delta(sats[i].slot, target.slot, S)
}

// 03. Geographic progress, permanently switching to logical grid at a local minimum.
// 18. Pure torus forwarding; (distance, satellite ID) must decrease monotonically.
export function local(ctx, distributed) {
  const { sats, adj, src, dst } = ctx
  const grid = torus(sats, dst),
    distance = distanceTo(sats, dst)
  const path = [src],
    seen = new Set(path)
  let geometric = distributed
  while (path.at(-1) !== dst) {
    const u = path.at(-1)
    const cost = geometric
      ? distance
      : distributed
        ? (i) => grid(i) + distance(i) * 0.025
        : (i) => grid(i) + i / (1 + sats.length)
    let min = cost(u),
      candidate = -1
    for (const { to } of adj[u]) {
      if (to === dst) {
        candidate = dst
        break
      }
      const score = cost(to)
      if (!seen.has(to) && score < min) {
        min = score
        candidate = to
      }
    }
    if (candidate === -1) {
      if (!geometric) return []
      geometric = false
      continue
    }
    path.push(candidate)
    seen.add(candidate)
  }
  return path
}

// 06. Yen's loopless k shortest paths. Keep the spur candidate set between successive ranks.
export function candidates(adj, src, dst, k = 4) {
  const first = shortest(adj, src, dst)
  if (!first.length) return []
  const accepted = [first],
    heap = [],
    added = new Set([first.join(',')])
  while (accepted.length < k) {
    const p = accepted.at(-1),
      blocked = new Uint8Array(adj.length)
    let sharing = accepted
    for (let j = 0; j < p.length - 1; j++) {
      const u = p[j],
        skip = new Set(sharing.map((r) => r[j + 1]))
      const spur = shortest(
        adj,
        u,
        dst,
        (e) => (e.from === u && skip.has(e.to) ? Infinity : e.ms),
        blocked,
      )
      if (spur.length) {
        const route = p.slice(0, j).concat(spur)
        const key = route.join(',')
        if (!added.has(key)) {
          added.add(key)
          heap.push({ route, ms: edgesOf(adj, route).reduce((sum, e) => sum + e.ms, 0) })
        }
      }
      sharing = sharing.filter((r) => r[j + 1] === p[j + 1])
      blocked[u] = 1
    }
    if (!heap.length) break
    heap.sort((a, b) => a.ms - b.ms)
    accepted.push(heap.shift().route)
  }
  return accepted
}
export function craft({ adj, src, dst, rate }) {
  let winner = [],
    amount = -1
  for (const route of candidates(adj, src, dst)) {
    let cap = rate
    for (const e of edgesOf(adj, route)) cap = Math.min(cap, e.free)
    if (cap > amount) {
      amount = cap
      winner = route
    }
    if (cap >= rate) return route
  }
  return winner
}

// 07. The engine admits priority flows first. Find maximal unsplit throughput, then fewest edges.
export function emergency({ adj, src, dst, rate }) {
  const seen = new Uint8Array(adj.length),
    free = new Float64Array(adj.length)
  free[src] = rate
  for (;;) {
    let u = -1,
      best = 0
    for (let i = 0; i < adj.length; i++)
      if (!seen[i] && free[i] > best) {
        u = i
        best = free[i]
      }
    if (u < 0) return []
    if (u === dst) break
    seen[u] = 1
    for (const e of adj[u]) free[e.to] = Math.max(free[e.to], Math.min(e.free, best))
  }
  return shortest(adj, src, dst, (e) => (e.free >= free[dst] ? 1 : Infinity))
}

const key = (e, n) => e.from * n + e.to
// 13. Placed traffic is already in e.util. Add the previous demand of flows yet to be placed.
export function stable({ adj, src, dst, memory, previous, flowId, rate, step }) {
  const n = adj.length
  if (!memory.L || memory.L.step !== step) {
    const old = memory.L?.placed ?? new Map()
    const pending = new Float64Array(n * n)
    for (const { keys, amount } of old.values()) for (const i of keys) pending[i] += amount
    memory.L = { step, old, pending, placed: new Map() }
  }
  const { pending, old, placed } = memory.L
  const prev = old.get(flowId)
  if (prev) for (const i of prev.keys) pending[i] -= prev.amount
  function cost(e) {
    const rho = e.util + Math.max(0, pending[key(e, n)]) / e.capacity
    return e.ms + (rho <= 1 ? 10 * rho ** 4 : 10 + 50 * (rho - 1)) + 5 * Math.max(0, 1 - e.life / 120)
  }
  let path = shortest(adj, src, dst, cost)
  if (!path.length) return []
  let edges = edgesOf(adj, path)
  const before = edgesOf(adj, previous)
  if (before) {
    const lifetime = Math.min(40, ...edges.map((e) => e.life))
    const sum = (row) => row.reduce((s, e) => s + cost(e), 0)
    if ((sum(before) - sum(edges)) * lifetime <= 40) {
      path = previous.slice()
      edges = before
    }
  }
  placed.set(flowId, {
    keys: edges.map((e) => key(e, n)),
    amount: Math.min(rate, ...edges.map((e) => e.free)),
  })
  return path
}

// 15. Plan once per step, using the last accepted source route if still present.
// Track cumulative deadlines, switching to visited-aware geographic fallback at a deviation.
export function chrono({ sats, adj, src, dst, previous, deadline }) {
  const plan = previous.length ? previous : shortest(adj, src, dst)
  if (!plan.length) return []
  const path = [src],
    seen = new Set(path),
    distance = distanceTo(sats, dst)
  let elapsed = 0,
    repair = false
  for (let j = 1; path.at(-1) !== dst; j++) {
    const u = path.at(-1)
    let next = repair ? null : adj[u].find((e) => e.to === plan[j])
    if (!next || elapsed > (deadline * (j - 1)) / (plan.length - 1)) {
      repair = true
      next = null
      let d = Infinity
      for (const e of adj[u]) {
        if (seen.has(e.to)) continue
        if (e.to === dst) {
          next = e
          break
        }
        const candidate = distance(e.to)
        if (candidate < d) {
          next = e
          d = candidate
        }
      }
    }
    if (!next) return []
    path.push(next.to)
    seen.add(next.to)
    elapsed += next.queue + next.ms
  }
  return path
}

// 16. Quantize a proactive table commit to the last update before the predicted boundary.
// If no standby exists retain a currently usable path, accepting the risk of interruption.
export function predictive({ adj, src, dst, previous }) {
  const current = edgesOf(adj, previous)
  if (current?.every((e) => e.life - 0.5 > 10)) return previous.slice()
  const refreshed = shortest(adj, src, dst, (e) => (e.life - 0.5 <= 10 ? Infinity : e.ms))
  if (refreshed.length) return refreshed
  return current ? previous.slice() : shortest(adj, src, dst)
}

// 17. Split disconnected subdivisions before finding the minimum-hop sequence of regions.
function regions(adj, sats) {
  const region = sats.map((s) =>
    s.lat >= 55
      ? 0
      : s.lat <= -55
        ? 1
        : 2 + 8 * Number(s.lat < 0) + Math.floor(((s.lon + 180) % 360) / 45),
  )
  const group = new Int32Array(sats.length).fill(-1)
  const macro = []
  for (let i = 0; i < sats.length; i++) {
    if (group[i] !== -1) continue
    const q = [i]
    group[i] = macro.length
    for (const u of q)
      for (const { to: v } of adj[u])
        if (group[v] === -1 && region[v] === region[i]) {
          group[v] = group[i]
          q.push(v)
        }
    macro.push([])
  }
  for (const row of adj)
    for (const e of row) {
      const a = group[e.from],
        b = group[e.to]
      if (a === b) continue
      let edge = macro[a].find((e) => e.to === b)
      if (!edge) {
        edge = { to: b, options: [] }
        macro[a].push(edge)
      }
      edge.options.push(e)
    }
  return { group, macro }
}
export function hierarchical({ adj, sats, src, dst, seed, step, flowId, memory }) {
  if (!memory.areas || memory.areas.step !== step) memory.areas = { step, ...regions(adj, sats) }
  const { group, macro } = memory.areas
  const hops = shortest(macro, group[src], group[dst], () => 1)
  if (!hops.length) return []
  const path = [src]
  function append(target) {
    const segment = shortest(adj, path.at(-1), target, (e) =>
      group[e.from] === group[e.to] ? e.ms : Infinity,
    )
    path.push(...segment.slice(1))
    return segment.length > 0
  }
  let rnd = (seed ^ Math.imul(step + 1, 187083907) ^ Math.imul(flowId + 1, 133129)) >>> 0
  for (let i = 1; i < hops.length; i++) {
    const pool = macro[hops[i - 1]].find((e) => e.to === hops[i]).options
    const top = Math.max(...pool.map((e) => e.capacity))
    const weights = pool.map((e) => (0.6 * e.capacity) / top + 0.4 * (1 - e.util))
    rnd = (Math.imul(rnd, 1664525) + 1013904223) >>> 0
    let needle = (rnd / 4294967296) * weights.reduce((a, b) => a + b, 0)
    let entry = 0
    while (entry < pool.length - 1 && needle >= weights[entry]) needle -= weights[entry++]
    const e = pool[entry]
    if (!append(e.from)) return []
    path.push(e.to)
  }
  return append(dst) ? path : []
}

// 19. Destination-conditioned UCB1. The destination constraint replaces downlink to any station.
// A decreasing hop potential bounds exploration, while state is retained between time slots.
export function ucb({ adj, src, dst, memory, rate }) {
  const hops = reverseHops(adj, dst)
  if (hops[src] >= adj.length) return []
  const tables = (memory.tables ??= new Map())
  const path = [src],
    chosen = []
  while (path.at(-1) !== dst) {
    const u = path.at(-1),
      id = u * adj.length + dst
    if (!tables.has(id)) tables.set(id, { n: 0, arms: new Map() })
    const state = tables.get(id)
    let arm,
      edge,
      best = Infinity
    for (const e of adj[u]) {
      if (hops[e.to] >= hops[u]) continue
      if (!state.arms.has(e.to)) state.arms.set(e.to, { mean: 0, n: 0 })
      const a = state.arms.get(e.to)
      const score = a.n ? a.mean - Math.sqrt((2 * Math.log(state.n)) / a.n) : -Infinity
      if (score < best) {
        arm = a
        edge = e
        best = score
      }
    }
    path.push(edge.to)
    chosen.push({ edge, arm, state })
  }
  let suffix = 0,
    free = rate
  for (let i = chosen.length - 1; i >= 0; i--) {
    const { arm, edge, state } = chosen[i]
    suffix += edge.ms + edge.queue
    free = Math.min(free, edge.free)
    const fraction = free / rate
    const sample = (fraction * suffix + (1 - fraction) * 200) / 1000
    state.n++
    arm.mean += (sample - arm.mean) / ++arm.n
  }
  return path
}
