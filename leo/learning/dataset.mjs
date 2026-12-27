// SPDX-License-Identifier: AGPL-3.0-only
// Emit deterministic single-precision samples, one record per possible action.
import { frame, period, presets } from '../orbit.js'
import { hopLevels, features, potential } from './features.js'

let seed = 8137
const rand = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296
const cap = (x) => Math.max(0, Math.min(1, x))
let offset = 0
for (let k = 0; k < 108; k++) {
  const config = presets[k % presets.length]
  const { sats, links } = frame(config, rand() * period(config))
  const adj = sats.map(() => [])
  const meanLoad = 0.1 + rand() * 0.78,
    hotspot = Math.floor(rand() * config.planes)
  const dst = Math.floor(rand() * sats.length)
  for (const e of links) {
    if (rand() < rand() * 0.13) continue
    const life = rand() * 120,
      previous = rand() < 0.14
    const risk = cap(rand() * 0.085 + (life < 18 ? 0.18 : 0.0) + (rand() < 0.05 ? 0.23 : 0))
    for (const [from, to] of [
      [e.a, e.b],
      [e.b, e.a],
    ]) {
      const util = cap(meanLoad + rand() * 0.76 - 0.4 + (sats[from].plane === hotspot ? 0.2 : 0))
      const trend = util - cap(util + (rand() - 0.58) * 0.5)
      const queue = Math.min(80, ((0.16 + rand()) * 4 * util) / Math.max(0.05, 1 - util) + rand() * 3)
      adj[from].push({
        from,
        to,
        life,
        risk,
        util,
        trend,
        capacity: 100,
        free: 100 * (1 - util),
        queue,
        ms: e.ms,
        previous,
      })
    }
  }
  const level = hopLevels(adj, dst)
  const make = features(
    { sats, adj, dst, priority: rand() < 0.4, deadline: 30 + rand() * 150, rate: 3 + rand() * 34 },
    level,
    potential(adj, level),
  )
  const records = []
  for (let u = 0; u < sats.length; u++) {
    if (level[u] <= 0) continue
    for (const e of adj[u]) {
      if (level[e.to] < 0 || level[e.to] > level[u]) continue
      const { x, neighbors } = make(e, true)
      x[11] = +e.previous
      const row = [u + offset, e.to + offset, meanLoad, e.queue, ...x, Math.min(6, neighbors.length)]
      for (let j = 0; j < 6; j++) row.push(...(neighbors[j] ?? [0, 0, 0, 0, 0, 0]))
      records.push(...row)
    }
  }
  process.stdout.write(Buffer.from(Float32Array.from(records).buffer))
  offset += sats.length
}
