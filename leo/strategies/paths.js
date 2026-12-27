// SPDX-License-Identifier: AGPL-3.0-only
// The graph is small (72–144 satellites). Flat arrays avoid per-relaxation heap objects.
export const flight = (e) => e.ms
export function shortest(adj, src, dst, cost = flight, excluded = null) {
  const n = adj.length,
    seen = new Uint8Array(n),
    d = new Float64Array(n).fill(Infinity)
  const prev = new Int32Array(n).fill(-1)
  d[src] = 0
  for (;;) {
    let u = -1,
      min = Infinity
    for (let j = 0; j < n; j++)
      if (!seen[j] && d[j] < min) {
        u = j
        min = d[j]
      }
    if (u < 0) return []
    if (u === dst) break
    seen[u] = 1
    for (const e of adj[u]) {
      if (seen[e.to] || excluded?.[e.to]) continue
      const score = min + cost(e)
      if (score < d[e.to]) {
        prev[e.to] = u
        d[e.to] = score
      }
    }
  }
  const path = []
  for (let i = dst; i >= 0; i = prev[i]) path.push(i)
  return path.reverse()
}
export function reverseHops(adj, dst) {
  const back = adj.map(() => [])
  for (const row of adj) for (const e of row) back[e.to].push(e.from)
  const d = new Int32Array(adj.length).fill(1e6)
  d[dst] = 0
  const open = [dst]
  for (const v of open)
    for (const u of back[v])
      if (d[u] > d[v] + 1) {
        d[u] = d[v] + 1
        open.push(u)
      }
  return d
}
export function edgesOf(adj, path) {
  if (!path?.length) return null
  const edges = []
  for (let i = 1; i < path.length; i++) {
    const e = adj[path[i - 1]].find((e) => e.to === path[i])
    if (!e) return null
    edges.push(e)
  }
  return edges
}
export function xyz(s) {
  const lat = (s.lat * Math.PI) / 180,
    lon = (s.lon * Math.PI) / 180
  return [Math.cos(lat) * Math.cos(lon), Math.cos(lat) * Math.sin(lon), Math.sin(lat)]
}
// Chord distance in a single shell, in units of orbital radius.
export function distanceTo(sats, dst) {
  const target = xyz(sats[dst])
  return (i) => {
    const p = xyz(sats[i])
    return +Math.hypot(p[0] - target[0], p[1] - target[1], p[2] - target[2]).toFixed(10)
  }
}
