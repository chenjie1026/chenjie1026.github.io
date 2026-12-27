// SPDX-License-Identifier: AGPL-3.0-only
// Shared by offline training and the browser. The topology mask is independent
// of load, prices, link risks, and the demands carried by individual edges.
export function hopLevels(adj, dst) {
  const reverse = adj.map(() => [])
  for (let u = 0; u < adj.length; u++) for (const e of adj[u]) reverse[e.to].push(u)
  const level = new Int16Array(adj.length).fill(-1)
  level[dst] = 0
  const stack = [dst]
  for (let i = 0; i < stack.length; i++) {
    const v = stack[i]
    for (const u of reverse[v])
      if (level[u] < 0) {
        level[u] = level[v] + 1
        stack.push(u)
      }
  }
  return level
}

const rad = Math.PI / 180
function centralDistance(a, b) {
  const latA = a.lat * rad,
    latB = b.lat * rad
  const dot =
    Math.cos((a.lon - b.lon) * rad) * Math.cos(latA) * Math.cos(latB) + Math.sin(latA) * Math.sin(latB)
  return Math.acos(Math.max(-1, Math.min(1, dot)))
}
const pos = (x) => Math.max(0, Math.min(1, x))
// CA-MQR's discounted downstream field along strictly descending BFS edges.
// The topology may have >8 levels. A sweep in level order solves the same
// recursion exactly rather than truncating at a fixed iteration count.
export function potential(adj, level) {
  const field = new Float64Array(adj.length)
  const rows = []
  for (let i = 0; i < level.length; i++) {
    if (level[i] > 0) (rows[level[i]] ??= []).push(i)
  }
  let scale = 1e-6
  for (const row of rows) {
    if (!row) continue
    for (const u of row) {
      let minimum = Infinity
      for (const e of adj[u]) {
        if (level[e.to] >= 0 && level[e.to] < level[u])
          minimum = Math.min(minimum, e.util + 0.6 * field[e.to])
      }
      field[u] = minimum
      scale = Math.max(scale, minimum)
    }
  }
  for (let i = 0; i < field.length; i++) field[i] /= scale
  return field
}
export function features(ctx, level, field) {
  const { sats, dst, deadline = 90, priority, previous = [], rate = 15, adj } = ctx
  const d = new Float64Array(sats.length).fill(-1)
  function distance(u) {
    if (d[u] < 0) d[u] = centralDistance(sats[u], sats[dst])
    return d[u]
  }
  return (e, downstream) => {
    const u = e.from,
      v = e.to
    const neighbors = []
    if (downstream && v !== dst) {
      for (const edge of adj[v]) {
        const w = edge.to
        if (w === u || level[w] < 0 || level[w] > level[v]) continue
        neighbors.push([
          edge.ms / 16,
          edge.util,
          edge.risk,
          (distance(v) - distance(w)) * 1.5,
          level[v] - level[w],
          pos(edge.queue / 45),
        ])
      }
    }
    // Local features, current and preceding utilization, traffic class, and
    // downstream aggregate. No direct numeric node ID or seed is an input.
    const x = [
      distance(v) / Math.PI,
      (distance(u) - distance(v)) * 1.5,
      e.ms / 16,
      pos(e.queue / 45),
      e.util,
      +(v === dst),
      e.risk,
      1 - pos(e.life / 120),
      e.trend,
      +!!priority,
      pos(60 / deadline),
      +(previous.includes(u) && previous[previous.indexOf(u) + 1] === v),
      pos(rate / 45),
      pos((rate - e.free) / Math.max(1, rate)),
      field?.[v] ?? 0,
      level[u] - level[v],
      level[v] / 7,
    ]
    return { x, neighbors }
  }
}
